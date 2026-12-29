import { KICK_API_BASE, type FetchLike, type KickOAuthService, type KickScope } from './kickOAuth.ts';
import { toOptionalCanonicalUtcIso } from '../utils/time.ts';

export class KickApiError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly code: string,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = 'KickApiError';
  }
}

export interface KickChannelInfo {
  broadcasterUserId: string;
  slug: string;
  channelName: string;
  streamTitle: string | null;
  categoryId: string | null;
  categoryName: string | null;
  isLive: boolean;
  viewerCount: number | null;
  streamStartedAt: string | null;
  bannerPicture: string | null;
}

export interface KickLivestreamInfo {
  broadcasterUserId: string;
  slug: string | null;
  streamTitle: string | null;
  categoryId: string | null;
  categoryName: string | null;
  isLive: boolean;
  viewerCount: number;
  startedAt: string | null;
}

export interface KickCategoryInfo {
  categoryId: string;
  name: string;
  thumbnailUrl: string | null;
  tags: string[];
  viewerCount: number | null;
}

export interface KickCapabilityStatus {
  feature: 'pin_messages' | 'polls' | 'predictions';
  supportedByOfficialApi: false;
  docsUrl: string;
  reasonEn: string;
  reasonAr: string;
}

export const OFFICIAL_KICK_UNSUPPORTED_CAPABILITIES: Record<'pin_messages' | 'polls' | 'predictions', KickCapabilityStatus> = {
  pin_messages: {
    feature: 'pin_messages',
    supportedByOfficialApi: false,
    docsUrl: 'https://docs.kick.com/apis/chat',
    reasonEn:
      'Kick Public API (v1/v2) currently exposes sending (POST /public/v1/chat) and deleting (DELETE /public/v1/chat/{message_id}) messages, but does not provide official REST endpoints to pin or unpin chat messages.',
    reasonAr:
      'واجهة Kick البرمجية الرسمية (v1/v2) تدعم حالياً إرسال الرسائل وحذفها فقط، ولا توفر نقاط نهاية رسمية لتثبيت الرسائل أو إلغاء تثبيتها في الدردشة.',
  },
  polls: {
    feature: 'polls',
    supportedByOfficialApi: false,
    docsUrl: 'https://docs.kick.com/',
    reasonEn:
      'Kick Public API does not currently expose official REST endpoints or webhook events for creating, voting on, or ending native channel polls. Manage native polls directly from the Kick Creator Dashboard.',
    reasonAr:
      'واجهة Kick البرمجية الرسمية لا توفر حالياً نقاط نهاية أو Webhooks لإنشاء الاستطلاعات الأصلية أو إدارتها أو إنهائها. يرجى إدارة الاستطلاعات مباشرة عبر لوحة تحكم Kick.',
  },
  predictions: {
    feature: 'predictions',
    supportedByOfficialApi: false,
    docsUrl: 'https://docs.kick.com/',
    reasonEn:
      'Kick Public API does not currently expose official REST endpoints or webhook events for creating, locking, or resolving channel predictions.',
    reasonAr:
      'واجهة Kick البرمجية الرسمية لا توفر حالياً نقاط نهاية أو Webhooks لإنشاء التوقعات أو قفلها أو حسم نتائجها.',
  },
};

export class KickApiClient {
  private cachedPublicKey: { pem: string; fetchedAt: number } | null = null;

  constructor(
    private readonly oauth: KickOAuthService,
    private readonly fetchImpl: FetchLike = fetch
  ) {}

  private async requestJson<T>(params: {
    path: string;
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    requiredScope?: KickScope;
    body?: unknown;
    allowAnonymous?: boolean;
    allowAppToken?: boolean;
  }): Promise<T> {
    let accessToken: string | undefined;
    let tokenSource: 'user' | 'app' | 'none' = 'none';

    if (!params.allowAnonymous) {
      if (params.allowAppToken) {
        const best = await this.oauth.getBestAvailableAccessToken();
        accessToken = best.accessToken;
        tokenSource = best.tokenSource;
      } else {
        const tokenData = await this.oauth.getValidAccessToken();
        if (params.requiredScope && !tokenData.scopes.includes(params.requiredScope)) {
          throw new KickApiError(
            `Missing required Kick OAuth scope: ${params.requiredScope}. Please reconnect Kick and grant this permission.`,
            403,
            'MISSING_KICK_SCOPE',
            { requiredScope: params.requiredScope, grantedScopes: tokenData.scopes }
          );
        }
        accessToken = tokenData.accessToken;
        tokenSource = 'user';
      }
    }

    const execute = async (token?: string) => {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      if (params.body !== undefined) headers['Content-Type'] = 'application/json';

      const res = await this.fetchImpl(`${KICK_API_BASE}${params.path}`, {
        method: params.method ?? 'GET',
        headers,
        body: params.body !== undefined ? JSON.stringify(params.body) : undefined,
        signal: AbortSignal.timeout(15_000),
      });

      let json: unknown = null;
      const text = await res.text();
      if (text) {
        try {
          json = JSON.parse(text);
        } catch {
          json = { raw: text };
        }
      }
      return { res, json };
    };

    const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
    let { res, json } = await execute(accessToken);

    if (res.status === 401 && !params.allowAnonymous) {
      try {
        if (tokenSource === 'user') {
          const refreshed = await this.oauth.refreshAccessToken();
          accessToken = refreshed.accessToken;
          ({ res, json } = await execute(accessToken));
        } else if (tokenSource === 'app') {
          const freshApp = await this.oauth.getAppAccessToken(true);
          accessToken = freshApp;
          ({ res, json } = await execute(accessToken));
        }
      } catch {

      }
    }

    for (let attempt = 1; res.status === 429 && attempt < 3; attempt++) {
      const retryAfter = Number(res.headers.get('retry-after'));
      const delayMs =
        Number.isFinite(retryAfter) && retryAfter > 0
          ? Math.min(retryAfter * 1000, 10_000)
          : 1000 * 2 ** (attempt - 1);
      await sleep(delayMs);
      ({ res, json } = await execute(accessToken));
    }

    if (!res.ok) {
      let detail = '';
      if (json && typeof json === 'object') {
        const obj = json as Record<string, unknown>;
        const primary =
          typeof obj.message === 'string' && obj.message.trim()
            ? obj.message.trim()
            : typeof obj.error_description === 'string' && obj.error_description.trim()
              ? obj.error_description.trim()
              : typeof obj.error === 'string' && obj.error.trim()
                ? obj.error.trim()
                : '';
        const fieldErrors =
          obj.errors && typeof obj.errors === 'object' ? JSON.stringify(obj.errors).slice(0, 220) : '';
        detail = [primary, fieldErrors].filter(Boolean).join(' — ');
      }
      const apiMsg = detail
        ? `Kick API HTTP ${res.status}: ${detail}`
        : `Kick API request failed with HTTP ${res.status}`;
      throw new KickApiError(apiMsg, res.status >= 400 && res.status < 600 ? res.status : 502, 'KICK_API_ERROR', json);
    }

    return json as T;
  }

  async searchChannels(query: { slug?: string; broadcasterUserId?: string }): Promise<KickChannelInfo[]> {
    const qs = new URLSearchParams();
    if (query.slug) qs.append('slug', query.slug.trim().toLowerCase());
    if (query.broadcasterUserId) qs.append('broadcaster_user_id', query.broadcasterUserId.trim());

    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    const json = await this.requestJson<{ data?: Array<Record<string, unknown>> }>({
      path: `/public/v1/channels${suffix}`,
      method: 'GET',
      requiredScope: 'channel:read',
      allowAppToken: true,
    });

    const list = Array.isArray(json?.data) ? json.data : [];
    return list.map(normalizeChannel);
  }

  async getLivestream(broadcasterUserId: string): Promise<KickLivestreamInfo | null> {
    const qs = new URLSearchParams();
    qs.append('broadcaster_user_id', broadcasterUserId.trim());

    const json = await this.requestJson<{ data?: Array<Record<string, unknown>> }>({
      path: `/public/v1/livestreams?${qs.toString()}`,
      method: 'GET',
      allowAppToken: true,
    });

    const list = Array.isArray(json?.data) ? json.data : [];
    const first = list[0];
    if (!first || typeof first !== 'object') return null;

    const category = (first.category ?? {}) as Record<string, unknown>;
    const rawStarted = first.started_at ?? first.start_time ?? first.created_at ?? null;

    return {
      broadcasterUserId: String(first.broadcaster_user_id ?? broadcasterUserId),
      slug: typeof first.slug === 'string' ? first.slug : null,
      streamTitle: typeof first.stream_title === 'string' ? first.stream_title : typeof first.title === 'string' ? first.title : null,
      categoryId: category.id != null ? String(category.id) : null,
      categoryName: typeof category.name === 'string' ? category.name : null,
      isLive: true,
      viewerCount: typeof first.viewer_count === 'number' ? first.viewer_count : 0,
      startedAt:
        typeof rawStarted === 'string' && rawStarted.trim()
          ? toOptionalCanonicalUtcIso(rawStarted.trim()) ?? rawStarted.trim()
          : null,
    };
  }

  async updateChannelMetadata(params: {
    broadcasterUserId: string;
    categoryId?: string;
    streamTitle?: string;
  }): Promise<{ ok: true; categoryId?: number; streamTitle?: string }> {
    const tokenData = await this.oauth.getValidAccessToken();
    if (!tokenData.scopes.includes('channel:write')) {
      throw new KickApiError(
        'Missing required Kick OAuth scope: channel:write. Please reconnect your Kick account and grant channel:write permission.',
        403,
        'MISSING_KICK_SCOPE',
        { requiredScope: 'channel:write', grantedScopes: tokenData.scopes }
      );
    }

    if (
      params.broadcasterUserId &&
      tokenData.kickUserId &&
      String(tokenData.kickUserId).trim() !== String(params.broadcasterUserId).trim()
    ) {
      throw new KickApiError(
        `Kick API only allows changing category/title using the Broadcaster's own Kick account. Currently connected as "@${tokenData.kickUsername}" (ID ${tokenData.kickUserId}), but target channel ID is ${params.broadcasterUserId}. Reconnect Kick using the broadcaster account to update categories.`,
        403,
        'BROADCASTER_ACCOUNT_REQUIRED',
        {
          connectedKickUserId: tokenData.kickUserId,
          connectedKickUsername: tokenData.kickUsername,
          targetBroadcasterUserId: params.broadcasterUserId,
        }
      );
    }

    const payload: Record<string, unknown> = {};
    let parsedCategoryId: number | undefined;
    if (params.categoryId !== undefined && String(params.categoryId).trim() !== '') {
      const numericCatId = Number.parseInt(String(params.categoryId).trim(), 10);
      if (!Number.isFinite(numericCatId) || numericCatId <= 0) {
        throw new KickApiError(
          `Invalid Kick category ID "${params.categoryId}". Category ID must be a positive integer.`,
          400,
          'INVALID_CATEGORY_ID'
        );
      }
      payload.category_id = numericCatId;
      parsedCategoryId = numericCatId;
    }
    if (params.streamTitle !== undefined && params.streamTitle.trim() !== '') {
      payload.stream_title = params.streamTitle.trim().slice(0, 140);
    }

    if (Object.keys(payload).length === 0) {
      throw new KickApiError('Provide a categoryId or streamTitle to update channel metadata.', 400, 'EMPTY_CHANNEL_UPDATE');
    }

    await this.requestJson({
      path: '/public/v1/channels',
      method: 'PATCH',
      requiredScope: 'channel:write',
      body: payload,
    });
    return { ok: true, categoryId: parsedCategoryId, streamTitle: payload.stream_title as string | undefined };
  }

  async resolvePublicChannelIds(slug: string): Promise<{
    chatroomId: string;
    channelId: string | null;
    isLive?: boolean;
    viewerCount?: number | null;
    streamTitle?: string | null;
    startedAt?: string | null;
  } | null> {
    const cleanSlug = slug.trim().toLowerCase();
    if (!cleanSlug) return null;

    const candidates = Array.from(
      new Set([cleanSlug, cleanSlug.replace(/_/g, '-'), cleanSlug.replace(/-/g, '_')])
    );

    const headers: Record<string, string> = {
      Accept: 'application/json',
      Origin: 'https://kick.com',
    };

    for (const candidateSlug of candidates) {
      try {
        const res = await this.fetchImpl(
          `https://kick.com/api/v2/channels/${encodeURIComponent(candidateSlug)}/chatroom`,
          { method: 'GET', headers, signal: AbortSignal.timeout(15_000) }
        );
        if (!res.ok) continue;
        const text = await res.text();
        if (!text || text.trim().startsWith('<')) continue;
        const json = JSON.parse(text) as Record<string, unknown>;
        const chatroomId =
          json.id != null
            ? String(json.id)
            : json.chatroom && typeof json.chatroom === 'object' && (json.chatroom as Record<string, unknown>).id != null
              ? String((json.chatroom as Record<string, unknown>).id)
              : null;
        if (chatroomId && /^\d+$/.test(chatroomId)) {
          const channelId = json.channel_id != null ? String(json.channel_id) : null;
          return { chatroomId, channelId };
        }
      } catch {

      }
    }

    for (const candidateSlug of candidates) {
      for (const version of ['v2', 'v1'] as const) {
        try {
          const res = await this.fetchImpl(
            `https://kick.com/api/${version}/channels/${encodeURIComponent(candidateSlug)}`,
            { method: 'GET', headers, signal: AbortSignal.timeout(15_000) }
          );
          if (!res.ok) continue;
          const text = await res.text();
          if (!text || text.trim().startsWith('<')) continue;
          const json = JSON.parse(text) as Record<string, unknown>;
          const chatroom = (json.chatroom ?? {}) as Record<string, unknown>;
          const chatroomId = chatroom.id != null ? String(chatroom.id) : null;
          if (!chatroomId) continue;

          const channelId = json.id != null ? String(json.id) : null;
          const livestream = (json.livestream ?? null) as Record<string, unknown> | null;
          return {
            chatroomId,
            channelId,
            isLive: Boolean(livestream && livestream.is_live !== false),
            viewerCount:
              livestream && typeof livestream.viewer_count === 'number' ? livestream.viewer_count : null,
            streamTitle:
              livestream && typeof livestream.session_title === 'string' ? livestream.session_title : null,
            startedAt:
              livestream && typeof livestream.created_at === 'string'
                ? livestream.created_at
                : livestream && typeof livestream.start_time === 'string'
                  ? livestream.start_time
                  : null,
          };
        } catch {

        }
      }
    }
    return null;
  }

  async negotiateRealtimeConnection(
    channelOrChatroomId: string,
    clientId: string,
    preferredProvider: 'centrifugo' | 'pusher' = 'centrifugo'
  ): Promise<
    | { provider: 'centrifugo'; wsUrl: string }
    | { provider: 'pusher'; appKey: string; cluster: string }
    | null
  > {
    const acceptedProviders =
      preferredProvider === 'pusher'
        ? [{ provider: 'pusher' }]
        : [{ provider: 'centrifugo' }, { provider: 'pusher' }];

    try {
      const res = await this.fetchImpl(
        `https://web.kick.com/api/v1/realtime/channels/${encodeURIComponent(channelOrChatroomId)}/chat/connection`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Origin: 'https://kick.com',
            Referer: 'https://kick.com/',
          },
          body: JSON.stringify({
            client: { id: clientId, type: 'web' },
            capabilities: { accepted_providers: acceptedProviders },
          }),
          signal: AbortSignal.timeout(15_000),
        }
      );
      if (!res.ok) return null;
      const json = (await res.json()) as {
        data?: {
          connections?: Array<{
            provider?: string;
            credentials?: { url?: string; app_key?: string; cluster?: string };
          }>;
        };
      };

      const conns = json?.data?.connections ?? [];
      for (const conn of conns) {
        if (conn.provider === 'centrifugo' && conn.credentials?.url) {
          return { provider: 'centrifugo', wsUrl: conn.credentials.url };
        }
        if (conn.provider === 'pusher' && conn.credentials?.app_key) {
          return {
            provider: 'pusher',
            appKey: conn.credentials.app_key,
            cluster: conn.credentials.cluster || 'us2',
          };
        }
      }
      return null;
    } catch {
      return null;
    }
  }

  async fetchCentrifugoAuthToken(clientId: string): Promise<string | null> {
    try {
      const res = await this.fetchImpl('https://web.kick.com/api/v1/realtime/auth/connection', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Origin: 'https://kick.com',
          Referer: 'https://kick.com/',
        },
        body: JSON.stringify({ client_id: clientId }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) return null;
      const json = (await res.json()) as { data?: { token?: string } };
      return typeof json?.data?.token === 'string' && json.data.token.length > 0 ? json.data.token : null;
    } catch {
      return null;
    }
  }

  async searchCategories(
    query: string,
    cursor?: string,
    limit = 30
  ): Promise<{ categories: KickCategoryInfo[]; nextCursor: string | null; apiVersion: 'v2' | 'v1' }> {
    const v2Qs = new URLSearchParams();
    if (query.trim()) v2Qs.set('name', query.trim());
    if (cursor) v2Qs.set('cursor', cursor);
    v2Qs.set('limit', String(Math.min(Math.max(limit, 1), 100)));

    type CatApiResponse = {
      data?: Array<Record<string, unknown>>;
      pagination?: { cursor?: string | null; next_cursor?: string | null };
    };

    let json: CatApiResponse;
    let apiVersion: 'v2' | 'v1' = 'v2';

    try {
      json = await this.requestJson<CatApiResponse>({
        path: `/public/v2/categories?${v2Qs.toString()}`,
        method: 'GET',
        allowAppToken: true,
      });
    } catch (err) {

      if (err instanceof KickApiError && (err.statusCode === 404 || err.statusCode === 400)) {
        const v1Qs = new URLSearchParams();
        if (query.trim()) v1Qs.set('q', query.trim());
        const suffix = v1Qs.toString() ? `?${v1Qs.toString()}` : '';
        json = await this.requestJson<CatApiResponse>({
          path: `/public/v1/categories${suffix}`,
          method: 'GET',
          allowAppToken: true,
        });
        apiVersion = 'v1';
      } else {
        throw err;
      }
    }

    const items = Array.isArray(json?.data) ? json.data : [];
    const categories = items.map(normalizeCategory).filter((c) => Boolean(c.categoryId && c.name));
    const nextCursor = json?.pagination?.next_cursor ?? json?.pagination?.cursor ?? null;

    return {
      categories,
      nextCursor: nextCursor && String(nextCursor).trim() ? String(nextCursor) : null,
      apiVersion,
    };
  }

  async getCategoryById(categoryId: string): Promise<KickCategoryInfo | null> {
    const json = await this.requestJson<{ data?: Record<string, unknown> | Array<Record<string, unknown>> }>({
      path: `/public/v1/categories/${encodeURIComponent(categoryId.trim())}`,
      method: 'GET',
      allowAppToken: true,
    });
    const raw = Array.isArray(json?.data) ? json.data[0] : json?.data;
    if (!raw || typeof raw !== 'object') return null;
    const normalized = normalizeCategory(raw);
    return normalized.categoryId && normalized.name ? normalized : null;
  }

  async sendChatMessage(params: {
    broadcasterUserId: string;
    content: string;
    replyToMessageId?: string;
  }): Promise<{ messageId: string | null; isSent: boolean }> {
    const body: Record<string, unknown> = {
      broadcaster_user_id: Number.isNaN(Number(params.broadcasterUserId))
        ? params.broadcasterUserId
        : Number(params.broadcasterUserId),
      content: params.content,
      type: 'user',
    };
    if (params.replyToMessageId) {
      body.reply_to_message_id = params.replyToMessageId;
    }

    const json = await this.requestJson<{ data?: { message_id?: string; is_sent?: boolean } }>({
      path: '/public/v1/chat',
      method: 'POST',
      requiredScope: 'chat:write',
      body,
    });

    return {
      messageId: json?.data?.message_id ?? null,
      isSent: json?.data?.is_sent ?? true,
    };
  }

  async deleteChatMessage(messageId: string): Promise<{ ok: true }> {
    await this.requestJson({
      path: `/public/v1/chat/${encodeURIComponent(messageId)}`,
      method: 'DELETE',
      requiredScope: 'moderation:chat_message:manage',
    });
    return { ok: true };
  }

  async banOrTimeoutUser(params: {
    broadcasterUserId: string;
    targetUserId: string;
    durationMinutes?: number;
    reason?: string;
  }): Promise<{ ok: true }> {
    const body: Record<string, unknown> = {
      broadcaster_user_id: Number.isNaN(Number(params.broadcasterUserId))
        ? params.broadcasterUserId
        : Number(params.broadcasterUserId),
      user_id: Number.isNaN(Number(params.targetUserId)) ? params.targetUserId : Number(params.targetUserId),
    };
    if (params.durationMinutes !== undefined && params.durationMinutes !== null) {
      body.duration = Math.max(1, Math.min(10080, Math.round(params.durationMinutes)));
    }
    if (params.reason) {
      body.reason = params.reason.slice(0, 100);
    }

    await this.requestJson({
      path: '/public/v1/moderation/bans',
      method: 'POST',
      requiredScope: 'moderation:ban',
      body,
    });
    return { ok: true };
  }

  async unbanUser(params: { broadcasterUserId: string; targetUserId: string }): Promise<{ ok: true }> {
    const body = {
      broadcaster_user_id: Number.isNaN(Number(params.broadcasterUserId))
        ? params.broadcasterUserId
        : Number(params.broadcasterUserId),
      user_id: Number.isNaN(Number(params.targetUserId)) ? params.targetUserId : Number(params.targetUserId),
    };

    await this.requestJson({
      path: '/public/v1/moderation/bans',
      method: 'DELETE',
      requiredScope: 'moderation:ban',
      body,
    });
    return { ok: true };
  }

  async listEventSubscriptions(): Promise<Array<Record<string, unknown>>> {
    const json = await this.requestJson<{ data?: Array<Record<string, unknown>> }>({
      path: '/public/v1/events/subscriptions',
      method: 'GET',
      requiredScope: 'events:subscribe',
      allowAppToken: true,
    });
    return Array.isArray(json?.data) ? json.data : [];
  }

  async createEventSubscriptions(params: {
    broadcasterUserId: string;
    events: Array<{ name: string; version: number }>;
  }): Promise<{ subscriptions: Array<Record<string, unknown>>; eventErrors: Array<{ name: string; error: string }> }> {
    const body = {
      broadcaster_user_id: Number.isNaN(Number(params.broadcasterUserId))
        ? params.broadcasterUserId
        : Number(params.broadcasterUserId),
      events: params.events,
      method: 'webhook',
    };

    let json: { data?: Array<Record<string, unknown>> };
    try {
      json = await this.requestJson<{ data?: Array<Record<string, unknown>> }>({
        path: '/public/v1/events/subscriptions',
        method: 'POST',
        requiredScope: 'events:subscribe',
        body,
      });
    } catch (err) {

      if (err instanceof KickApiError && (err.statusCode === 400 || err.statusCode === 401 || err.statusCode === 403)) {
        try {
          const appToken = await this.oauth.getAppAccessToken();
          const res = await this.fetchImpl(`${KICK_API_BASE}/public/v1/events/subscriptions`, {
            method: 'POST',
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/json',
              Authorization: `Bearer ${appToken}`,
            },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(15_000),
          });
          const text = await res.text();
          const parsed = text ? (JSON.parse(text) as { data?: Array<Record<string, unknown>>; message?: string }) : {};
          if (!res.ok) {
            throw err;
          }
          json = parsed;
        } catch {
          throw err;
        }
      } else {
        throw err;
      }
    }

    const list = Array.isArray(json?.data) ? json.data : [];
    const eventErrors: Array<{ name: string; error: string }> = [];
    for (const item of list) {
      if (typeof item.error === 'string' && item.error.trim().length > 0) {
        eventErrors.push({
          name: String(item.name ?? item.event ?? 'event'),
          error: item.error.trim(),
        });
      }
    }
    return { subscriptions: list, eventErrors };
  }

  async deleteEventSubscriptions(ids: string[]): Promise<{ ok: true }> {
    const qs = new URLSearchParams();
    for (const id of ids) qs.append('id', id);
    await this.requestJson({
      path: `/public/v1/events/subscriptions?${qs.toString()}`,
      method: 'DELETE',
      requiredScope: 'events:subscribe',
    });
    return { ok: true };
  }

  async getWebhookPublicKey(forceRefresh = false): Promise<string> {
    const now = Date.now();
    if (!forceRefresh && this.cachedPublicKey && now - this.cachedPublicKey.fetchedAt < 3600_000) {
      return this.cachedPublicKey.pem;
    }

    const json = await this.requestJson<{ data?: { public_key?: string } }>({
      path: '/public/v1/public-key',
      method: 'GET',
      allowAnonymous: true,
    });

    const pem = json?.data?.public_key;
    if (!pem || typeof pem !== 'string') {
      throw new KickApiError('Kick public-key endpoint did not return a valid PEM key.', 502, 'KICK_PUBLIC_KEY_INVALID', json);
    }

    this.cachedPublicKey = { pem, fetchedAt: now };
    return pem;
  }
}

function normalizeChannel(raw: Record<string, unknown>): KickChannelInfo {
  const category = (raw.category ?? {}) as Record<string, unknown>;
  const stream = (raw.stream ?? {}) as Record<string, unknown>;
  const isLive = Boolean(stream.is_live);
  const rawStarted = stream.start_time ?? stream.started_at ?? raw.started_at ?? null;
  const streamStartedAt =
    isLive && typeof rawStarted === 'string' && rawStarted.trim().length > 0
      ? toOptionalCanonicalUtcIso(rawStarted.trim()) ?? rawStarted.trim()
      : null;

  return {
    broadcasterUserId: String(raw.broadcaster_user_id ?? raw.id ?? ''),
    slug: String(raw.slug ?? ''),
    channelName: String(raw.slug ?? raw.channel_description ?? raw.broadcaster_user_id ?? ''),
    streamTitle: typeof raw.stream_title === 'string' ? raw.stream_title : null,
    categoryId: category.id != null ? String(category.id) : null,
    categoryName: typeof category.name === 'string' ? category.name : null,
    isLive,
    viewerCount: typeof stream.viewer_count === 'number' ? stream.viewer_count : null,
    streamStartedAt,
    bannerPicture: typeof raw.banner_picture === 'string' ? raw.banner_picture : null,
  };
}

function normalizeCategory(c: Record<string, unknown>): KickCategoryInfo {
  return {
    categoryId: String(c.id ?? ''),
    name: String(c.name ?? ''),
    thumbnailUrl: typeof c.thumbnail === 'string' ? c.thumbnail : null,
    tags: Array.isArray(c.tags) ? c.tags.map(String) : [],
    viewerCount: typeof c.viewer_count === 'number' ? c.viewer_count : null,
  };
}
