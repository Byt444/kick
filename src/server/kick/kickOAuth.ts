import type Database from 'better-sqlite3';
import type { AppConfig } from '../config/env.ts';
import { decryptSecret, encryptSecret, generatePkcePair, randomToken } from '../utils/crypto.ts';
import type { AuditService } from '../services/auditService.ts';
import type { AuthUser } from '../auth/authService.ts';

export const KICK_OAUTH_BASE = 'https://id.kick.com';
export const KICK_API_BASE = 'https://api.kick.com';

export const OFFICIAL_KICK_SCOPES = [
  'user:read',
  'channel:read',
  'channel:write',
  'chat:write',
  'moderation:ban',
  'moderation:chat_message:manage',
  'events:subscribe',
] as const;

export type KickScope = (typeof OFFICIAL_KICK_SCOPES)[number];

export interface OAuthAccountRecord {
  id: number;
  provider: string;
  kick_user_id: string;
  kick_username: string;
  kick_email: string | null;
  profile_picture: string | null;
  access_token_encrypted: string;
  refresh_token_encrypted: string | null;
  token_type: string;
  scopes: string;
  expires_at: string | null;
  connected_by: number | null;
  connected_at: string;
  updated_at: string;
}

export interface KickConnectionStatus {
  oauthConfigured: boolean;
  connected: boolean;
  redirectUri: string;
  encryptionKeyConfigured: boolean;
  account: {
    kickUserId: string;
    kickUsername: string;
    kickEmail: string | null;
    profilePicture: string | null;
    scopes: string[];
    missingRecommendedScopes: string[];
    expiresAt: string | null;
    isExpired: boolean;
    hasRefreshToken: boolean;
    connectedAt: string;
    updatedAt: string;
  } | null;
}

export class KickOAuthError extends Error {
  constructor(
    message: string,
    public readonly statusCode = 502,
    public readonly code = 'KICK_OAUTH_ERROR',
    public readonly details?: unknown
  ) {
    super(message);
    this.name = 'KickOAuthError';
  }
}

export type FetchLike = typeof fetch;

export class KickOAuthService {
  private cachedAppToken: { accessToken: string; expiresAtMs: number } | null = null;
  private refreshInFlight: Promise<{ accessToken: string; scopes: string[]; expiresAt: string }> | null = null;

  constructor(
    private readonly db: Database.Database,
    private readonly config: AppConfig,
    private readonly audit: AuditService,
    private readonly fetchImpl: FetchLike = fetch
  ) {}

  getResolvedRedirectUri(requestOrigin?: string): string {
    if (this.config.kickRedirectUri) {
      return this.config.kickRedirectUri;
    }
    if (this.config.appUrl) {
      return `${this.config.appUrl}/auth/kick/callback`;
    }
    if (requestOrigin) {
      return `${requestOrigin.replace(/\/+$/, '')}/auth/kick/callback`;
    }
    return `http://localhost:${this.config.port}/auth/kick/callback`;
  }

  getConnectionStatus(requestOrigin?: string): KickConnectionStatus {
    const row = this.db
      .prepare("SELECT * FROM oauth_accounts WHERE provider = 'kick' LIMIT 1")
      .get() as OAuthAccountRecord | undefined;

    const redirectUri = this.getResolvedRedirectUri(requestOrigin);

    if (!row) {
      return {
        oauthConfigured: this.config.kickOAuthConfigured,
        connected: false,
        redirectUri,
        encryptionKeyConfigured: this.config.encryptionKeyConfigured,
        account: null,
      };
    }

    const grantedScopes = row.scopes
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const missingRecommendedScopes = OFFICIAL_KICK_SCOPES.filter((s) => !grantedScopes.includes(s));
    const isExpired = row.expires_at ? new Date(row.expires_at).getTime() <= Date.now() : false;

    return {
      oauthConfigured: this.config.kickOAuthConfigured,
      connected: true,
      redirectUri,
      encryptionKeyConfigured: this.config.encryptionKeyConfigured,
      account: {
        kickUserId: row.kick_user_id,
        kickUsername: row.kick_username,
        kickEmail: row.kick_email,
        profilePicture: row.profile_picture,
        scopes: grantedScopes,
        missingRecommendedScopes,
        expiresAt: row.expires_at,
        isExpired,
        hasRefreshToken: Boolean(row.refresh_token_encrypted),
        connectedAt: row.connected_at,
        updatedAt: row.updated_at,
      },
    };
  }

  createAuthorizationUrl(params: {
    actor: AuthUser;
    requestedScopes?: string[];
    requestOrigin?: string;
    ipAddress?: string;
  }): { url: string; state: string; redirectUri: string; scopes: string[] } {
    if (!this.config.kickClientId || !this.config.kickClientSecret) {
      throw new KickOAuthError(
        'Kick OAuth is not configured. Set KICK_CLIENT_ID and KICK_CLIENT_SECRET in your environment.',
        400,
        'KICK_OAUTH_NOT_CONFIGURED'
      );
    }

    const scopes =
      params.requestedScopes && params.requestedScopes.length > 0
        ? params.requestedScopes.filter((s) => (OFFICIAL_KICK_SCOPES as readonly string[]).includes(s))
        : [...OFFICIAL_KICK_SCOPES];

    if (scopes.length === 0) {
      throw new KickOAuthError('At least one valid official Kick OAuth scope must be requested.', 400, 'INVALID_SCOPES');
    }

    this.db
      .prepare("DELETE FROM oauth_states WHERE replace(expires_at, ' ', 'T') <= ?")
      .run(new Date().toISOString());

    const state = randomToken(32);
    const pkce = generatePkcePair();
    const redirectUri = this.getResolvedRedirectUri(params.requestOrigin);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    this.db
      .prepare(
        `INSERT INTO oauth_states (state, code_verifier, redirect_uri, initiated_by, expires_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(state, pkce.codeVerifier, redirectUri, params.actor.id, expiresAt);

    const query = new URLSearchParams({
      response_type: 'code',
      client_id: this.config.kickClientId,
      redirect_uri: redirectUri,
      scope: scopes.join(' '),
      code_challenge: pkce.codeChallenge,
      code_challenge_method: pkce.method,
      state,
    });

    this.audit.record({
      actorUserId: params.actor.id,
      actorUsername: params.actor.username,
      actorRole: params.actor.role,
      action: 'KICK_OAUTH_INITIATED',
      resourceType: 'oauth_account',
      details: { scopes, redirectUri },
      ipAddress: params.ipAddress,
    });

    return {
      url: `${KICK_OAUTH_BASE}/oauth/authorize?${query.toString()}`,
      state,
      redirectUri,
      scopes,
    };
  }

  async handleCallback(params: {
    code: string;
    state: string;
    ipAddress?: string;
  }): Promise<KickConnectionStatus> {
    if (!params.code || !params.state) {
      throw new KickOAuthError('Missing OAuth authorization code or state parameter.', 400, 'OAUTH_PARAMS_MISSING');
    }

    const stateRow = this.db
      .prepare('SELECT state, code_verifier, redirect_uri, initiated_by, expires_at FROM oauth_states WHERE state = ?')
      .get(params.state) as
      | {
          state: string;
          code_verifier: string;
          redirect_uri: string;
          initiated_by: number;
          expires_at: string;
        }
      | undefined;

    if (!stateRow) {
      throw new KickOAuthError('Invalid or already-consumed OAuth state parameter.', 400, 'OAUTH_STATE_INVALID');
    }

    this.db.prepare('DELETE FROM oauth_states WHERE state = ?').run(params.state);

    if (new Date(stateRow.expires_at).getTime() <= Date.now()) {
      throw new KickOAuthError('OAuth state has expired. Please restart the Kick connection flow.', 400, 'OAUTH_STATE_EXPIRED');
    }

    const tokenBody = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: this.config.kickClientId,
      client_secret: this.config.kickClientSecret,
      redirect_uri: stateRow.redirect_uri,
      code_verifier: stateRow.code_verifier,
      code: params.code,
    });

    const tokenRes = await this.fetchImpl(`${KICK_OAUTH_BASE}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: tokenBody.toString(),
      signal: AbortSignal.timeout(15_000),
    });

    const tokenPayload = await safeReadJson(tokenRes);
    if (!tokenRes.ok || !tokenPayload || typeof tokenPayload.access_token !== 'string') {
      throw new KickOAuthError(
        `Kick token exchange failed (HTTP ${tokenRes.status})`,
        502,
        'KICK_TOKEN_EXCHANGE_FAILED',
        tokenPayload
      );
    }

    const accessToken = tokenPayload.access_token as string;
    const refreshToken = typeof tokenPayload.refresh_token === 'string' ? tokenPayload.refresh_token : null;
    const tokenType = typeof tokenPayload.token_type === 'string' ? tokenPayload.token_type : 'Bearer';
    const scopeStr = typeof tokenPayload.scope === 'string' ? tokenPayload.scope : '';
    const expiresInSec = typeof tokenPayload.expires_in === 'number' ? tokenPayload.expires_in : 7200;
    const expiresAt = new Date(Date.now() + expiresInSec * 1000).toISOString();

    const profile = await this.fetchKickUserProfile(accessToken);

    const encryptedAccess = encryptSecret(accessToken, this.config.encryptionKey);
    const encryptedRefresh = refreshToken ? encryptSecret(refreshToken, this.config.encryptionKey) : null;

    this.db
      .prepare(
        `INSERT INTO oauth_accounts (
          provider, kick_user_id, kick_username, kick_email, profile_picture,
          access_token_encrypted, refresh_token_encrypted, token_type, scopes, expires_at,
          connected_by, connected_at, updated_at
        ) VALUES ('kick', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
        ON CONFLICT(provider) DO UPDATE SET
          kick_user_id = excluded.kick_user_id,
          kick_username = excluded.kick_username,
          kick_email = excluded.kick_email,
          profile_picture = excluded.profile_picture,
          access_token_encrypted = excluded.access_token_encrypted,
          refresh_token_encrypted = COALESCE(excluded.refresh_token_encrypted, oauth_accounts.refresh_token_encrypted),
          token_type = excluded.token_type,
          scopes = excluded.scopes,
          expires_at = excluded.expires_at,
          connected_by = excluded.connected_by,
          updated_at = datetime('now')`
      )
      .run(
        profile.userId,
        profile.username,
        profile.email,
        profile.profilePicture,
        encryptedAccess,
        encryptedRefresh,
        tokenType,
        scopeStr,
        expiresAt,
        stateRow.initiated_by
      );

    const actorRow = this.db
      .prepare('SELECT id, username, role FROM users WHERE id = ?')
      .get(stateRow.initiated_by) as { id: number; username: string; role: string } | undefined;

    this.audit.record({
      actorUserId: actorRow?.id ?? stateRow.initiated_by,
      actorUsername: actorRow?.username ?? 'unknown',
      actorRole: actorRow?.role ?? 'ADMIN',
      action: 'KICK_OAUTH_CONNECTED',
      resourceType: 'oauth_account',
      resourceId: profile.userId,
      details: { kickUsername: profile.username, scopes: scopeStr.split(/\s+/).filter(Boolean) },
      ipAddress: params.ipAddress,
    });

    return this.getConnectionStatus();
  }

  async refreshAccessToken(actor?: AuthUser): Promise<{ accessToken: string; scopes: string[]; expiresAt: string }> {
    if (this.refreshInFlight) {
      return this.refreshInFlight;
    }
    const task = this.executeRefreshAccessToken(actor).finally(() => {
      if (this.refreshInFlight === task) {
        this.refreshInFlight = null;
      }
    });
    this.refreshInFlight = task;
    return task;
  }

  private async executeRefreshAccessToken(
    actor?: AuthUser
  ): Promise<{ accessToken: string; scopes: string[]; expiresAt: string }> {
    const row = this.db
      .prepare("SELECT * FROM oauth_accounts WHERE provider = 'kick' LIMIT 1")
      .get() as OAuthAccountRecord | undefined;

    if (!row) {
      throw new KickOAuthError('No Kick account connected.', 400, 'KICK_NOT_CONNECTED');
    }
    if (!row.refresh_token_encrypted) {
      throw new KickOAuthError('No refresh token available. Please reconnect your Kick account.', 400, 'NO_REFRESH_TOKEN');
    }
    if (!this.config.kickClientId || !this.config.kickClientSecret) {
      throw new KickOAuthError('Kick OAuth client credentials are missing.', 400, 'KICK_OAUTH_NOT_CONFIGURED');
    }

    const refreshToken = decryptSecret(row.refresh_token_encrypted, this.config.encryptionKey);
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: this.config.kickClientId,
      client_secret: this.config.kickClientSecret,
      refresh_token: refreshToken,
    });

    const res = await this.fetchImpl(`${KICK_OAUTH_BASE}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(15_000),
    });

    const payload = await safeReadJson(res);
    if (!res.ok || !payload || typeof payload.access_token !== 'string') {
      throw new KickOAuthError(
        `Failed to refresh Kick access token (HTTP ${res.status})`,
        502,
        'KICK_TOKEN_REFRESH_FAILED',
        payload
      );
    }

    const newAccess = payload.access_token as string;
    const newRefresh = typeof payload.refresh_token === 'string' ? payload.refresh_token : refreshToken;
    const scopeStr =
      typeof payload.scope === 'string' && payload.scope.trim().length > 0 ? payload.scope.trim() : row.scopes;
    const expiresInSec = typeof payload.expires_in === 'number' ? payload.expires_in : 7200;
    const expiresAt = new Date(Date.now() + expiresInSec * 1000).toISOString();

    this.db
      .prepare(
        `UPDATE oauth_accounts
         SET access_token_encrypted = ?,
             refresh_token_encrypted = ?,
             scopes = ?,
             expires_at = ?,
             updated_at = datetime('now')
         WHERE id = ?`
      )
      .run(
        encryptSecret(newAccess, this.config.encryptionKey),
        encryptSecret(newRefresh, this.config.encryptionKey),
        scopeStr,
        expiresAt,
        row.id
      );

    if (actor) {
      this.audit.record({
        actorUserId: actor.id,
        actorUsername: actor.username,
        actorRole: actor.role,
        action: 'KICK_TOKEN_REFRESHED',
        resourceType: 'oauth_account',
        resourceId: row.kick_user_id,
      });
    }

    return {
      accessToken: newAccess,
      scopes: scopeStr.split(/\s+/).filter(Boolean),
      expiresAt,
    };
  }

  async getValidAccessToken(): Promise<{
    accessToken: string;
    scopes: string[];
    kickUserId: string;
    kickUsername: string;
  }> {
    const row = this.db
      .prepare("SELECT * FROM oauth_accounts WHERE provider = 'kick' LIMIT 1")
      .get() as OAuthAccountRecord | undefined;

    if (!row) {
      throw new KickOAuthError('Kick account is not connected. Connect via Kick Connection first.', 400, 'KICK_NOT_CONNECTED');
    }

    const expiringSoon = row.expires_at ? new Date(row.expires_at).getTime() <= Date.now() + 60_000 : false;
    if (expiringSoon && row.refresh_token_encrypted) {
      const refreshed = await this.refreshAccessToken();
      return {
        accessToken: refreshed.accessToken,
        scopes: refreshed.scopes,
        kickUserId: row.kick_user_id,
        kickUsername: row.kick_username,
      };
    }

    return {
      accessToken: decryptSecret(row.access_token_encrypted, this.config.encryptionKey),
      scopes: row.scopes.split(/\s+/).filter(Boolean),
      kickUserId: row.kick_user_id,
      kickUsername: row.kick_username,
    };
  }

  async getAppAccessToken(forceRefresh = false): Promise<string> {
    if (!this.config.kickClientId || !this.config.kickClientSecret) {
      throw new KickOAuthError(
        'Kick API credentials are not configured. Set KICK_CLIENT_ID and KICK_CLIENT_SECRET in .env to fetch live Kick categories.',
        400,
        'KICK_OAUTH_NOT_CONFIGURED'
      );
    }

    if (!forceRefresh && this.cachedAppToken && this.cachedAppToken.expiresAtMs > Date.now() + 60_000) {
      return this.cachedAppToken.accessToken;
    }

    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: this.config.kickClientId,
      client_secret: this.config.kickClientSecret,
    });

    const res = await this.fetchImpl(`${KICK_OAUTH_BASE}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(15_000),
    });

    const payload = await safeReadJson(res);
    if (!res.ok || !payload || typeof payload.access_token !== 'string') {
      throw new KickOAuthError(
        `Failed to acquire Kick App Access Token (HTTP ${res.status})`,
        502,
        'KICK_APP_TOKEN_FAILED',
        payload
      );
    }

    const expiresInSec = typeof payload.expires_in === 'number' ? payload.expires_in : 3600;
    this.cachedAppToken = {
      accessToken: payload.access_token,
      expiresAtMs: Date.now() + expiresInSec * 1000,
    };
    return this.cachedAppToken.accessToken;
  }

  async getBestAvailableAccessToken(): Promise<{ accessToken: string; tokenSource: 'user' | 'app'; scopes: string[] }> {
    const row = this.db
      .prepare("SELECT id FROM oauth_accounts WHERE provider = 'kick' LIMIT 1")
      .get();

    if (row) {
      try {
        const userTok = await this.getValidAccessToken();
        return { accessToken: userTok.accessToken, tokenSource: 'user', scopes: userTok.scopes };
      } catch {

      }
    }

    const appToken = await this.getAppAccessToken();
    return { accessToken: appToken, tokenSource: 'app', scopes: [] };
  }

  hasScope(requiredScope: KickScope): boolean {
    const row = this.db
      .prepare("SELECT scopes FROM oauth_accounts WHERE provider = 'kick' LIMIT 1")
      .get() as { scopes: string } | undefined;
    if (!row) return false;
    const granted = row.scopes.split(/\s+/).filter(Boolean);
    return granted.includes(requiredScope);
  }

  async disconnect(actor: AuthUser, ipAddress?: string): Promise<{ revokedRemotely: boolean }> {
    const row = this.db
      .prepare("SELECT * FROM oauth_accounts WHERE provider = 'kick' LIMIT 1")
      .get() as OAuthAccountRecord | undefined;

    let revokedRemotely = false;
    if (row) {
      try {
        const accessToken = decryptSecret(row.access_token_encrypted, this.config.encryptionKey);
        const revokeRes = await this.fetchImpl(
          `${KICK_OAUTH_BASE}/oauth/revoke?token=${encodeURIComponent(accessToken)}&token_hint_type=access_token`,
          { method: 'POST', signal: AbortSignal.timeout(15_000) }
        );
        revokedRemotely = revokeRes.ok;
      } catch {
        revokedRemotely = false;
      }

      this.db.prepare("DELETE FROM oauth_accounts WHERE provider = 'kick'").run();

      this.audit.record({
        actorUserId: actor.id,
        actorUsername: actor.username,
        actorRole: actor.role,
        action: 'KICK_OAUTH_DISCONNECTED',
        resourceType: 'oauth_account',
        resourceId: row.kick_user_id,
        details: { kickUsername: row.kick_username, revokedRemotely },
        ipAddress,
      });
    }

    return { revokedRemotely };
  }

  private async fetchKickUserProfile(accessToken: string): Promise<{
    userId: string;
    username: string;
    email: string | null;
    profilePicture: string | null;
  }> {
    const res = await this.fetchImpl(`${KICK_API_BASE}/public/v1/users`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(15_000),
    });

    const json = await safeReadJson(res);
    if (!res.ok || !json) {
      throw new KickOAuthError(
        `Failed to fetch authenticated Kick user profile (HTTP ${res.status})`,
        502,
        'KICK_PROFILE_FETCH_FAILED',
        json
      );
    }

    const dataArray = Array.isArray(json.data) ? json.data : json.data ? [json.data] : [];
    const user = (dataArray[0] ?? {}) as Record<string, unknown>;
    const userId = String(user.user_id ?? user.id ?? '');
    const username = String(user.name ?? user.username ?? 'kick_user');

    if (!userId) {
      throw new KickOAuthError('Kick profile response did not contain a valid user_id.', 502, 'KICK_PROFILE_INVALID', json);
    }

    return {
      userId,
      username,
      email: typeof user.email === 'string' ? user.email : null,
      profilePicture: typeof user.profile_picture === 'string' ? user.profile_picture : null,
    };
  }
}

async function safeReadJson(res: Response): Promise<Record<string, unknown> | null> {
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}
