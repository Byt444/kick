import crypto from 'crypto';
import http from 'http';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/server/config/env.ts';
import { createApp } from '../src/server/api/createApp.ts';
import { decryptSecret, encryptSecret } from '../src/server/utils/crypto.ts';
import { computeModeratorStatus } from '../src/server/services/moderatorService.ts';
import type { FetchLike } from '../src/server/kick/kickOAuth.ts';

interface TestHarness {
  baseUrl: string;
  server: http.Server;
  services: Awaited<ReturnType<typeof createApp>>['services'];
  close: () => Promise<void>;
}

const openHarnesses: TestHarness[] = [];

afterEach(async () => {
  while (openHarnesses.length > 0) {
    const h = openHarnesses.pop()!;
    await h.close();
  }
});

async function startHarness(options?: {
  envOverrides?: Record<string, string>;
  fetchImpl?: FetchLike;
}): Promise<TestHarness> {
  const config = loadConfig({
    NODE_ENV: 'test',
    PORT: '3000',
    DATA_DIR: ':memory:',
    OWNER_USERNAME: 'owner_admin',
    OWNER_PASSWORD: 'OwnerStrongPassword123!',
    KICK_CLIENT_ID: 'test-kick-client-id',
    KICK_CLIENT_SECRET: 'test-kick-client-secret',
    KICK_REDIRECT_URI: 'https://example.test/auth/kick/callback',
    ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    ...(options?.envOverrides ?? {}),
  });

  const built = await createApp(config, { fetchImpl: options?.fetchImpl });
  const server = http.createServer(built.app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  const harness: TestHarness = {
    baseUrl,
    server,
    services: built.services,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      built.services.db.close();
    },
  };
  openHarnesses.push(harness);
  return harness;
}

async function loginAs(baseUrl: string, username: string, password: string) {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const setCookie = res.headers.get('set-cookie') ?? '';
  const cookie = setCookie.split(';')[0];
  const json = (await res.json()) as { user?: { id: number; role: string }; csrfToken?: string; code?: string };
  return { status: res.status, cookie, csrfToken: json.csrfToken ?? '', user: json.user, json };
}

describe('MANSOURKO CONTROL — End-to-End Backend & Security Suite', () => {
  it('1. Database migrations create all 16 required tables with foreign keys and encrypted password hashes', async () => {
    const h = await startHarness();
    const tables = h.services.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((r) => (r as { name: string }).name);

    const requiredTables = [
      'users',
      'sessions',
      'oauth_accounts',
      'target_channels',
      'moderators',
      'moderator_activities',
      'moderation_events',
      'chat_messages',
      'stream_modes',
      'mode_history',
      'polls',
      'predictions',
      'settings',
      'permissions',
      'audit_logs',
      'webhook_events',
    ];
    for (const table of requiredTables) {
      expect(tables).toContain(table);
    }

    const ownerRow = h.services.db
      .prepare("SELECT username, password_hash, role FROM users WHERE username = 'owner_admin'")
      .get() as { username: string; password_hash: string; role: string };
    expect(ownerRow.role).toBe('OWNER');
    expect(ownerRow.password_hash).not.toBe('OwnerStrongPassword123!');
    expect(ownerRow.password_hash.startsWith('$2')).toBe(true);
  });

  it('2. Authentication, CSRF enforcement, rate limiting, RBAC, and privilege-escalation protection', async () => {
    const h = await startHarness();

    // Unauthenticated access rejected
    const unauth = await fetch(`${h.baseUrl}/api/overview`);
    expect(unauth.status).toBe(401);

    // Owner login succeeds
    const owner = await loginAs(h.baseUrl, 'owner_admin', 'OwnerStrongPassword123!');
    expect(owner.status).toBe(200);
    expect(owner.cookie).toContain('mc_session=');
    expect(owner.csrfToken.length).toBeGreaterThan(10);

    // Missing CSRF token on mutating route is rejected (403)
    const noCsrf = await fetch(`${h.baseUrl}/api/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
      body: JSON.stringify({
        username: 'admin_user',
        displayName: 'Admin User',
        password: 'AdminPassword123!',
        role: 'ADMIN',
      }),
    });
    expect(noCsrf.status).toBe(403);

    // Create ADMIN and VIEWER accounts with valid CSRF token
    const createAdmin = await fetch(`${h.baseUrl}/api/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: owner.cookie,
        'X-CSRF-Token': owner.csrfToken,
      },
      body: JSON.stringify({
        username: 'admin_user',
        displayName: 'Admin User',
        password: 'AdminPassword123!',
        role: 'ADMIN',
      }),
    });
    expect(createAdmin.status).toBe(201);

    const createViewer = await fetch(`${h.baseUrl}/api/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: owner.cookie,
        'X-CSRF-Token': owner.csrfToken,
      },
      body: JSON.stringify({
        username: 'viewer_user',
        displayName: 'Viewer User',
        password: 'ViewerPassword123!',
        role: 'VIEWER',
      }),
    });
    expect(createViewer.status).toBe(201);

    // Privilege escalation guard: ADMIN cannot create another OWNER or reset passwords
    const admin = await loginAs(h.baseUrl, 'admin_user', 'AdminPassword123!');
    const escCreate = await fetch(`${h.baseUrl}/api/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: admin.cookie,
        'X-CSRF-Token': admin.csrfToken,
      },
      body: JSON.stringify({
        username: 'rogue_owner',
        displayName: 'Rogue',
        password: 'RoguePassword123!',
        role: 'OWNER',
      }),
    });
    expect(escCreate.status).toBe(403);

    const adminResetPwd = await fetch(`${h.baseUrl}/api/users/${owner.user!.id}/reset-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: admin.cookie,
        'X-CSRF-Token': admin.csrfToken,
      },
      body: JSON.stringify({ newPassword: 'HackedPassword123!' }),
    });
    expect(adminResetPwd.status).toBe(403);

    // VIEWER cannot create stream modes (RBAC)
    const viewer = await loginAs(h.baseUrl, 'viewer_user', 'ViewerPassword123!');
    const viewerMutate = await fetch(`${h.baseUrl}/api/stream-modes`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: viewer.cookie,
        'X-CSRF-Token': viewer.csrfToken,
      },
      body: JSON.stringify({ name: 'Unauthorized Mode', durationMinutes: 30, autoEnd: true }),
    });
    expect(viewerMutate.status).toBe(403);

    // OWNER password reset revokes target user's active sessions
    const ownerReset = await fetch(`${h.baseUrl}/api/users/${viewer.user!.id}/reset-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: owner.cookie,
        'X-CSRF-Token': owner.csrfToken,
      },
      body: JSON.stringify({ newPassword: 'NewViewerPassword123!' }),
    });
    expect(ownerReset.status).toBe(200);

    const viewerAfterReset = await fetch(`${h.baseUrl}/api/auth/me`, {
      headers: { Cookie: viewer.cookie },
    });
    expect(viewerAfterReset.status).toBe(401);

    // Login rate limiter triggers 429 after max attempts in test window
    let rateLimited = false;
    for (let i = 0; i < 8; i++) {
      const attempt = await loginAs(h.baseUrl, 'owner_admin', 'WrongPassword!');
      if (attempt.status === 429) {
        rateLimited = true;
        break;
      }
    }
    expect(rateLimited).toBe(true);
  });

  it('3. OAuth PKCE state validation, encrypted token storage, and automatic token refresh', async () => {
    let refreshCalled = false;
    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.includes('/oauth/token')) {
        if (refreshCalled) {
          return new Response(
            JSON.stringify({
              access_token: 'refreshed-access-token-xyz',
              refresh_token: 'refreshed-refresh-token-xyz',
              token_type: 'Bearer',
              expires_in: 3600,
              scope: 'user:read channel:read channel:write chat:write moderation:ban events:subscribe',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            access_token: 'initial-access-token-abc',
            refresh_token: 'initial-refresh-token-abc',
            token_type: 'Bearer',
            expires_in: 3600,
            scope: 'user:read channel:read channel:write chat:write moderation:ban events:subscribe',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/public/v1/users')) {
        return new Response(
          JSON.stringify({
            data: [{ user_id: 778899, name: 'mansourko_mod', email: 'mod@example.test' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    };

    const h = await startHarness({ fetchImpl: mockFetch });
    const owner = await loginAs(h.baseUrl, 'owner_admin', 'OwnerStrongPassword123!');

    const authUrlRes = await fetch(`${h.baseUrl}/api/kick/auth-url`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: owner.cookie,
        'X-CSRF-Token': owner.csrfToken,
      },
      body: JSON.stringify({}),
    });
    expect(authUrlRes.status).toBe(200);
    const { url, state } = (await authUrlRes.json()) as { url: string; state: string };
    expect(url).toContain('https://id.kick.com/oauth/authorize');
    expect(url).toContain('code_challenge_method=S256');

    // Invalid state fails
    const badStateRes = await fetch(`${h.baseUrl}/auth/kick/callback?code=abc&state=forged_state`);
    expect(badStateRes.status).toBe(400);

    // Valid state succeeds and stores encrypted tokens (never plaintext!)
    const cbRes = await fetch(`${h.baseUrl}/auth/kick/callback?code=valid_code&state=${encodeURIComponent(state)}`);
    expect(cbRes.status).toBe(200);

    const dbOAuth = h.services.db
      .prepare("SELECT access_token_encrypted, refresh_token_encrypted, kick_username FROM oauth_accounts WHERE provider = 'kick'")
      .get() as { access_token_encrypted: string; refresh_token_encrypted: string; kick_username: string };
    expect(dbOAuth.kick_username).toBe('mansourko_mod');
    expect(dbOAuth.access_token_encrypted).not.toContain('initial-access-token-abc');
    expect(decryptSecret(dbOAuth.access_token_encrypted, h.services.config.encryptionKey)).toBe('initial-access-token-abc');

    // Replaying the exact same state is blocked (single-use)
    const replayRes = await fetch(`${h.baseUrl}/auth/kick/callback?code=valid_code&state=${encodeURIComponent(state)}`);
    expect(replayRes.status).toBe(400);

    // Token refresh updates encrypted tokens in SQLite
    refreshCalled = true;
    const refreshRes = await fetch(`${h.baseUrl}/api/kick/refresh`, {
      method: 'POST',
      headers: { Cookie: owner.cookie, 'X-CSRF-Token': owner.csrfToken },
    });
    expect(refreshRes.status).toBe(200);

    const dbAfterRefresh = h.services.db
      .prepare("SELECT access_token_encrypted FROM oauth_accounts WHERE provider = 'kick'")
      .get() as { access_token_encrypted: string };
    expect(decryptSecret(dbAfterRefresh.access_token_encrypted, h.services.config.encryptionKey)).toBe(
      'refreshed-access-token-xyz'
    );
  });

  it('4. Kick RSA-SHA256 webhook verification, replay protection, deduplication, and moderator activity tracking', async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const mockFetch: FetchLike = async (input) => {
      if (String(input).includes('/public/v1/public-key')) {
        return new Response(JSON.stringify({ data: { public_key: publicKey } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    };

    const h = await startHarness({ fetchImpl: mockFetch });
    const nowIso = new Date().toISOString();
    const msgId = 'kick-evt-unique-001';
    const rawPayload = JSON.stringify({
      message_id: 'chat-msg-9001',
      broadcaster: { user_id: 555000, channel_slug: 'target_streamer' },
      sender: {
        user_id: 444001,
        username: 'active_mod',
        identity: { username_color: '#22C55E', badges: [{ type: 'moderator' }] },
      },
      content: 'Welcome to the stream!',
      created_at: nowIso,
    });

    const sign = (id: string, ts: string, body: string) => {
      const signer = crypto.createSign('RSA-SHA256');
      signer.update(`${id}.${ts}.${body}`, 'utf8');
      signer.end();
      return signer.sign(privateKey, 'base64');
    };

    // Tampered signature rejected (401)
    const badSig = await fetch(`${h.baseUrl}/webhooks/kick`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Kick-Event-Message-Id': msgId,
        'Kick-Event-Message-Timestamp': nowIso,
        'Kick-Event-Signature': sign(msgId, nowIso, '{"tampered":true}'),
        'Kick-Event-Type': 'chat.message.sent',
        'Kick-Event-Version': '1',
      },
      body: rawPayload,
    });
    expect(badSig.status).toBe(401);

    // Stale timestamp outside replay window rejected (401)
    const oldTs = new Date(Date.now() - 20 * 60_000).toISOString();
    const staleReq = await fetch(`${h.baseUrl}/webhooks/kick`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Kick-Event-Message-Id': 'stale-msg',
        'Kick-Event-Message-Timestamp': oldTs,
        'Kick-Event-Signature': sign('stale-msg', oldTs, rawPayload),
        'Kick-Event-Type': 'chat.message.sent',
      },
      body: rawPayload,
    });
    expect(staleReq.status).toBe(401);

    // Valid signed webhook accepted and processed
    const validSig = sign(msgId, nowIso, rawPayload);
    const okRes = await fetch(`${h.baseUrl}/webhooks/kick`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Kick-Event-Message-Id': msgId,
        'Kick-Event-Message-Timestamp': nowIso,
        'Kick-Event-Signature': validSig,
        'Kick-Event-Type': 'chat.message.sent',
      },
      body: rawPayload,
    });
    expect(okRes.status).toBe(200);
    const okJson = (await okRes.json()) as { duplicate: boolean };
    expect(okJson.duplicate).toBe(false);

    // Duplicate delivery with same Kick-Event-Message-Id is deduplicated cleanly
    const dupRes = await fetch(`${h.baseUrl}/webhooks/kick`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Kick-Event-Message-Id': msgId,
        'Kick-Event-Message-Timestamp': nowIso,
        'Kick-Event-Signature': validSig,
        'Kick-Event-Type': 'chat.message.sent',
      },
      body: rawPayload,
    });
    expect(dupRes.status).toBe(200);
    const dupJson = (await dupRes.json()) as { duplicate: boolean };
    expect(dupJson.duplicate).toBe(true);

    // Verify single chat message and single moderator chat count (no double counting)
    const modRow = h.services.db
      .prepare("SELECT chat_message_count FROM moderators WHERE kick_user_id = '444001'")
      .get() as { chat_message_count: number };
    expect(modRow.chat_message_count).toBe(1);

    // Verify 4-state moderator status calculation (5m Active / 30m Inactive)
    const now = Date.now();
    expect(computeModeratorStatus(null, 5, 30, now).status).toBe('PRESENCE_UNKNOWN');
    expect(computeModeratorStatus(new Date(now - 2 * 60_000).toISOString(), 5, 30, now).status).toBe('ACTIVE');
    expect(computeModeratorStatus(new Date(now - 12 * 60_000).toISOString(), 5, 30, now).status).toBe('INACTIVE');
    expect(computeModeratorStatus(new Date(now - 45 * 60_000).toISOString(), 5, 30, now).status).toBe('NO_RECENT_ACTIVITY');
  });

  it('5. Stream Mode activation targets broadcaster, handles API failures honestly, and auto-expires', async () => {
    const kickCalls: Array<{ url: string; method: string; body: Record<string, unknown> }> = [];
    const mockFetch: FetchLike = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      kickCalls.push({ url, method, body });

      if (url.includes('/public/v1/channels') && method === 'PATCH') {
        return new Response(null, { status: 204 });
      }
      if (url.includes('/public/v1/chat') && method === 'POST') {
        return new Response(JSON.stringify({ message: 'Channel chat slow mode rejected' }), { status: 403 });
      }
      return new Response('{}', { status: 404 });
    };

    const h = await startHarness({ fetchImpl: mockFetch });
    const owner = await loginAs(h.baseUrl, 'owner_admin', 'OwnerStrongPassword123!');

    // Seed encrypted Kick OAuth account and active target broadcaster (external streamer)
    h.services.db
      .prepare(
        `INSERT INTO oauth_accounts (
           provider, kick_user_id, kick_username, access_token_encrypted, scopes, expires_at
         ) VALUES ('kick', '1001', 'mod_account', ?, 'user:read channel:read channel:write chat:write moderation:ban', ?)`
      )
      .run(
        encryptSecret('valid-access-token', h.services.config.encryptionKey),
        new Date(Date.now() + 3600_000).toISOString()
      );

    await fetch(`${h.baseUrl}/api/target-channel/select`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: owner.cookie,
        'X-CSRF-Token': owner.csrfToken,
      },
      body: JSON.stringify({
        broadcasterUserId: '999888',
        slug: 'external_streamer',
        channelName: 'External Streamer',
        isLive: true,
      }),
    });

    // Create Stream Mode with category, chat message, and pinned message note
    const modeRes = await fetch(`${h.baseUrl}/api/stream-modes`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: owner.cookie,
        'X-CSRF-Token': owner.csrfToken,
      },
      body: JSON.stringify({
        name: 'Tournament Finals',
        categoryId: '42',
        categoryName: 'Valorant',
        durationMinutes: 15,
        autoEnd: true,
        autoChatMessage: 'Finals mode is now active!',
        pinnedMessage: 'Match bracket link',
      }),
    });
    expect(modeRes.status).toBe(201);
    const { mode } = (await modeRes.json()) as { mode: { id: number } };

    // Activate mode
    const actRes = await fetch(`${h.baseUrl}/api/stream-modes/${mode.id}/activate`, {
      method: 'POST',
      headers: { Cookie: owner.cookie, 'X-CSRF-Token': owner.csrfToken },
    });
    expect(actRes.status).toBe(200);
    const { activeMode } = (await actRes.json()) as {
      activeMode: { status: string; actionResults: Array<{ step: string; status: string }> };
    };

    // Confirm Kick API targeted external broadcaster 999888 (not moderator 1001)
    expect(kickCalls[0].body.broadcaster_user_id).toBe(999888);

    // Confirm honest per-step results: category SUCCESS, chat FAILED (upstream 403), pin UNSUPPORTED
    const byStep = Object.fromEntries(activeMode.actionResults.map((s) => [s.step, s.status]));
    expect(byStep.UPDATE_CATEGORY).toBe('SUCCESS');
    expect(byStep.SEND_CHAT_MESSAGE).toBe('FAILED');
    expect(byStep.PIN_MESSAGE).toBe('UNSUPPORTED');

    // Auto-expiration marks mode EXPIRED once scheduled_end_at passes
    const expired = h.services.streamModes.expireDueModes(Date.now() + 20 * 60_000);
    expect(expired.length).toBe(1);
    expect(expired[0].status).toBe('EXPIRED');
    expect(h.services.streamModes.getActiveMode()).toBeNull();
  });

  it('6. Kick Categories API v2 works via App Access Token (client_credentials), caches viewer_count, supports sync & ID lookup', async () => {
    const requestedUrls: string[] = [];
    let appTokenCalls = 0;

    const mockFetch: FetchLike = async (input, init) => {
      const url = String(input);
      requestedUrls.push(url);

      if (url.includes('/oauth/token')) {
        const bodyText = String(init?.body ?? '');
        if (bodyText.includes('grant_type=client_credentials')) {
          appTokenCalls += 1;
          return new Response(
            JSON.stringify({
              access_token: 'kick-app-access-token-001',
              token_type: 'Bearer',
              expires_in: 3600,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
      }

      if (url.includes('/public/v2/categories')) {
        const auth = new Headers(init?.headers).get('Authorization');
        expect(auth).toBe('Bearer kick-app-access-token-001');

        const parsed = new URL(url);
        if (parsed.searchParams.get('name') === 'Valorant') {
          return new Response(
            JSON.stringify({
              data: [
                {
                  id: 42,
                  name: 'Valorant',
                  thumbnail: 'https://cdn.kick.test/valorant.jpg',
                  tags: ['FPS', 'Tactical'],
                  viewer_count: 18450,
                },
              ],
              pagination: { next_cursor: 'cursor_page_2' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }

        if (parsed.searchParams.get('cursor') === 'sync_next') {
          return new Response(
            JSON.stringify({
              data: [
                {
                  id: 16,
                  name: 'Counter-Strike 2',
                  thumbnail: 'https://cdn.kick.test/cs2.jpg',
                  tags: ['FPS'],
                  viewer_count: 9200,
                },
              ],
              pagination: { next_cursor: null },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }

        return new Response(
          JSON.stringify({
            data: [
              {
                id: 15,
                name: 'Just Chatting',
                thumbnail: 'https://cdn.kick.test/jc.jpg',
                tags: ['IRL', 'Talk'],
                viewer_count: 42100,
              },
            ],
            pagination: { next_cursor: 'sync_next' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/public/v1/categories/99')) {
        return new Response(
          JSON.stringify({
            data: {
              id: 99,
              name: 'EA Sports FC 25',
              thumbnail: 'https://cdn.kick.test/fc25.jpg',
              tags: ['Sports', 'Football'],
              viewer_count: 6100,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    };

    const h = await startHarness({ fetchImpl: mockFetch });
    const owner = await loginAs(h.baseUrl, 'owner_admin', 'OwnerStrongPassword123!');

    // 1. Live search by name (without user OAuth connected — uses App Access Token automatically)
    const searchRes = await fetch(`${h.baseUrl}/api/categories?q=Valorant&source=live`, {
      headers: { Cookie: owner.cookie },
    });
    expect(searchRes.status).toBe(200);
    const searchJson = (await searchRes.json()) as {
      categories: Array<{ categoryId: string; name: string; viewerCount: number | null; tags: string[] }>;
      nextCursor: string | null;
      apiVersion: string;
      fromCache: boolean;
      kickApiReady: boolean;
    };
    expect(appTokenCalls).toBe(1);
    expect(searchJson.fromCache).toBe(false);
    expect(searchJson.apiVersion).toBe('v2');
    expect(searchJson.nextCursor).toBe('cursor_page_2');
    expect(searchJson.kickApiReady).toBe(true);
    expect(searchJson.categories[0]).toMatchObject({
      categoryId: '42',
      name: 'Valorant',
      viewerCount: 18450,
      tags: ['FPS', 'Tactical'],
    });

    // Confirm cached in SQLite with viewer_count
    const cachedRow = h.services.db
      .prepare("SELECT category_id, name, viewer_count FROM category_cache WHERE category_id = '42'")
      .get() as { category_id: string; name: string; viewer_count: number };
    expect(cachedRow.name).toBe('Valorant');
    expect(cachedRow.viewer_count).toBe(18450);

    // 2. Sync paginated categories into SQLite cache (reuses cached App Access Token)
    const syncRes = await fetch(`${h.baseUrl}/api/categories/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: owner.cookie,
        'X-CSRF-Token': owner.csrfToken,
      },
      body: JSON.stringify({ pages: 2 }),
    });
    expect(syncRes.status).toBe(200);
    const syncJson = (await syncRes.json()) as { syncedCount: number; categories: Array<{ categoryId: string }> };
    expect(syncJson.syncedCount).toBe(2);
    expect(appTokenCalls).toBe(1); // Reused in-memory App Access Token without extra round-trip

    // 3. Direct lookup by Kick Category ID (/public/v1/categories/{id})
    const byIdRes = await fetch(`${h.baseUrl}/api/categories/99`, {
      headers: { Cookie: owner.cookie },
    });
    expect(byIdRes.status).toBe(200);
    const byIdJson = (await byIdRes.json()) as { category: { categoryId: string; name: string; viewerCount: number } };
    expect(byIdJson.category.categoryId).toBe('99');
    expect(byIdJson.category.name).toBe('EA Sports FC 25');
    expect(byIdJson.category.viewerCount).toBe(6100);
    expect(requestedUrls.some((u) => u.includes('/public/v2/categories'))).toBe(true);
    expect(requestedUrls.some((u) => u.includes('/public/v1/categories/99'))).toBe(true);
  });

  it('7. Dashboard sends chat messages directly to target channel via Kick API and supports Enzonic SERVER_PORT', async () => {
    const sentPayloads: Array<Record<string, unknown>> = [];
    const mockFetch: FetchLike = async (input, init) => {
      const url = String(input);
      if (url.includes('/public/v1/chat') && init?.method === 'POST') {
        sentPayloads.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return new Response(
          JSON.stringify({ data: { message_id: 'kick-sent-msg-777', is_sent: true } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    };

    // Verify Enzonic/Pterodactyl SERVER_PORT is respected when PORT is omitted
    const enzonicCfg = loadConfig({ NODE_ENV: 'test', DATA_DIR: ':memory:', SERVER_PORT: '25590' });
    expect(enzonicCfg.port).toBe(25590);

    const h = await startHarness({ fetchImpl: mockFetch });
    const owner = await loginAs(h.baseUrl, 'owner_admin', 'OwnerStrongPassword123!');

    // Seed Kick OAuth account and external target broadcaster
    h.services.db
      .prepare(
        `INSERT INTO oauth_accounts (
           provider, kick_user_id, kick_username, access_token_encrypted, scopes, expires_at
         ) VALUES ('kick', '2002', 'mansourko_mod', ?, 'user:read channel:read chat:write', ?)`
      )
      .run(
        encryptSecret('chat-access-token', h.services.config.encryptionKey),
        new Date(Date.now() + 3600_000).toISOString()
      );

    await fetch(`${h.baseUrl}/api/target-channel/select`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: owner.cookie,
        'X-CSRF-Token': owner.csrfToken,
      },
      body: JSON.stringify({
        broadcasterUserId: '888777',
        slug: 'target_streamer',
        channelName: 'Target Streamer',
        isLive: true,
      }),
    });

    const sendRes = await fetch(`${h.baseUrl}/api/chat/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: owner.cookie,
        'X-CSRF-Token': owner.csrfToken,
      },
      body: JSON.stringify({
        content: 'اهلا بالجميع في البث!',
        replyToMessageId: 'orig-msg-123',
      }),
    });

    expect(sendRes.status).toBe(201);
    const sendJson = (await sendRes.json()) as { ok: boolean; message: { messageId: string; content: string } };
    expect(sendJson.ok).toBe(true);
    expect(sendJson.message.messageId).toBe('kick-sent-msg-777');
    expect(sendJson.message.content).toBe('اهلا بالجميع في البث!');

    expect(sentPayloads.length).toBe(1);
    expect(sentPayloads[0]).toMatchObject({
      broadcaster_user_id: 888777,
      content: 'اهلا بالجميع في البث!',
      type: 'user',
      reply_to_message_id: 'orig-msg-123',
    });

    const stored = h.services.db
      .prepare("SELECT content, source FROM chat_messages WHERE message_id = 'kick-sent-msg-777'")
      .get() as { content: string; source: string };
    expect(stored.content).toBe('اهلا بالجميع في البث!');
    expect(stored.source).toBe('dashboard');
  });
});

