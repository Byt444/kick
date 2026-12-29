import crypto from 'crypto';
import WebSocket from 'ws';
import type Database from 'better-sqlite3';
import type { KickApiClient } from './kickApiClient.ts';
import type { KickWebhookProcessor } from '../webhooks/kickWebhook.ts';
import type { RealtimeService } from '../services/realtimeService.ts';

export type PusherConnectionState =
  | 'IDLE'
  | 'RESOLVING_CHATROOM'
  | 'CONNECTING'
  | 'CONNECTED'
  | 'WAITING_CHATROOM_ID'
  | 'ERROR';

export type RealtimeChatProvider = 'centrifugo' | 'pusher';

export interface PusherChatDiagnostics {
  state: PusherConnectionState;
  provider: RealtimeChatProvider | null;
  broadcasterUserId: string | null;
  channelSlug: string | null;
  chatroomId: string | null;
  kickChannelId: string | null;
  messagesReceived: number;
  modMessagesDetected: number;
  modEventsReceived: number;
  connectedAt: string | null;
  lastMessageAt: string | null;
  lastError: string | null;
}

const FALLBACK_PUSHER_APP_KEYS = Array.from(
  new Set(
    [process.env.KICK_PUSHER_APP_KEY, '34bf7a0ff419a2a775b9', '32cbd69e4b950bf97679'].filter(
      (k): k is string => Boolean(k && k.trim())
    )
  )
);
const FALLBACK_PUSHER_CLUSTER = process.env.KICK_PUSHER_CLUSTER || 'us2';
const FALLBACK_CENTRIFUGO_URL =
  process.env.KICK_CENTRIFUGO_URL || 'wss://realtime.us-west-2.platform.kick.com/connection/websocket';

export class KickPusherChatService {
  private ws: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private handshakeTimer: ReturnType<typeof setTimeout> | null = null;
  private tokenRefreshTimer: ReturnType<typeof setTimeout> | null = null;

  private retryAttempt = 0;
  private pusherKeyIndex = 0;
  private stopped = false;
  private preferredProvider: RealtimeChatProvider = 'centrifugo';
  private activeProvider: RealtimeChatProvider | null = null;
  private clientId = crypto.randomUUID();
  private centrifugoCmdId = 1;
  private connectWaiters: Array<() => void> = [];

  private state: PusherConnectionState = 'IDLE';
  private activeBroadcasterUserId: string | null = null;
  private activeChannelSlug: string | null = null;
  private activeChatroomId: string | null = null;
  private activeKickChannelId: string | null = null;
  private messagesReceived = 0;
  private modMessagesDetected = 0;
  private modEventsReceived = 0;
  private connectedAt: string | null = null;
  private lastMessageAt: string | null = null;
  private lastError: string | null = null;

  constructor(
    private readonly db: Database.Database,
    private readonly kickApi: KickApiClient,
    private readonly ingestion: KickWebhookProcessor,
    private readonly realtime: RealtimeService
  ) {}

  getDiagnostics(): PusherChatDiagnostics {
    return {
      state: this.state,
      provider: this.activeProvider,
      broadcasterUserId: this.activeBroadcasterUserId,
      channelSlug: this.activeChannelSlug,
      chatroomId: this.activeChatroomId,
      kickChannelId: this.activeKickChannelId,
      messagesReceived: this.messagesReceived,
      modMessagesDetected: this.modMessagesDetected,
      modEventsReceived: this.modEventsReceived,
      connectedAt: this.connectedAt,
      lastMessageAt: this.lastMessageAt,
      lastError: this.lastError,
    };
  }

  async syncActiveChannel(forceResolveChatroom = false): Promise<PusherChatDiagnostics> {
    this.stopped = false;
    this.clearTimers();

    const row = this.db
      .prepare(
        'SELECT broadcaster_user_id, slug, chatroom_id, kick_channel_id FROM target_channels WHERE is_active = 1 LIMIT 1'
      )
      .get() as
      | {
          broadcaster_user_id: string;
          slug: string;
          chatroom_id: string | null;
          kick_channel_id: string | null;
        }
      | undefined;

    if (!row) {
      this.closeSocket();
      this.state = 'IDLE';
      this.activeProvider = null;
      this.activeBroadcasterUserId = null;
      this.activeChannelSlug = null;
      this.activeChatroomId = null;
      this.activeKickChannelId = null;
      this.lastError = null;
      return this.getDiagnostics();
    }

    const channelChanged =
      this.activeBroadcasterUserId !== row.broadcaster_user_id ||
      (row.chatroom_id && this.activeChatroomId !== row.chatroom_id);

    this.activeBroadcasterUserId = row.broadcaster_user_id;
    this.activeChannelSlug = row.slug;
    this.activeKickChannelId = row.kick_channel_id;

    let chatroomId = row.chatroom_id?.trim() || null;

    if (!chatroomId || forceResolveChatroom) {
      this.state = 'RESOLVING_CHATROOM';
      const resolved = await this.kickApi.resolvePublicChannelIds(row.slug);
      if (resolved?.chatroomId) {
        chatroomId = resolved.chatroomId;
        this.activeKickChannelId = resolved.channelId ?? this.activeKickChannelId;
        this.db
          .prepare(
            `UPDATE target_channels
             SET chatroom_id = ?, kick_channel_id = COALESCE(?, kick_channel_id), updated_at = datetime('now')
             WHERE broadcaster_user_id = ?`
          )
          .run(chatroomId, resolved.channelId, row.broadcaster_user_id);
      }
    }

    if (!chatroomId) {
      this.closeSocket();
      this.state = 'WAITING_CHATROOM_ID';
      this.activeProvider = null;
      this.activeChatroomId = null;
      this.lastError =
        'Could not auto-fetch Kick chatroom_id. Enter your numeric Chatroom ID once below to connect immediately.';
      return this.getDiagnostics();
    }

    const alreadyConnectedSameRoom =
      !channelChanged &&
      this.activeChatroomId === chatroomId &&
      this.ws &&
      this.ws.readyState === WebSocket.OPEN &&
      this.state === 'CONNECTED';

    if (alreadyConnectedSameRoom) {
      return this.getDiagnostics();
    }

    this.activeChatroomId = chatroomId;
    this.lastError = null;
    this.retryAttempt = 0;
    this.preferredProvider = 'centrifugo';

    await this.openSocket();

    if (this.state === 'CONNECTING' && process.env.VITEST !== 'true' && process.env.NODE_ENV !== 'test') {
      await this.waitForHandshakeSettle(4000);
    }

    return this.getDiagnostics();
  }

  async setManualChatroomId(broadcasterUserId: string, chatroomId: string, kickChannelId?: string | null) {
    const cleanChatroom = chatroomId.trim();
    const cleanChannelId = kickChannelId?.trim() || null;
    this.db
      .prepare(
        `UPDATE target_channels
         SET chatroom_id = ?, kick_channel_id = COALESCE(?, kick_channel_id), updated_at = datetime('now')
         WHERE broadcaster_user_id = ?`
      )
      .run(cleanChatroom, cleanChannelId, broadcasterUserId);

    return this.syncActiveChannel(false);
  }

  stop(): void {
    this.stopped = true;
    this.clearTimers();
    this.closeSocket();
    this.state = 'IDLE';
    this.activeProvider = null;
    this.resolveConnectWaiters();
  }

  private waitForHandshakeSettle(timeoutMs: number): Promise<void> {
    if (this.state !== 'CONNECTING') return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        this.connectWaiters = this.connectWaiters.filter((fn) => fn !== done);
        resolve();
      }, timeoutMs);
      timer.unref();
      this.connectWaiters.push(done);
    });
  }

  private resolveConnectWaiters(): void {
    const list = this.connectWaiters.splice(0, this.connectWaiters.length);
    for (const fn of list) {
      try {
        fn();
      } catch {

      }
    }
  }

  private clearTimers(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.handshakeTimer) {
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
    }
    if (this.tokenRefreshTimer) {
      clearTimeout(this.tokenRefreshTimer);
      this.tokenRefreshTimer = null;
    }
  }

  private closeSocket(): void {
    if (this.ws) {
      const socket = this.ws;
      this.ws = null;
      try {
        socket.removeAllListeners();
        socket.on('error', () => {});
        if (socket.readyState === WebSocket.OPEN) {
          socket.close();
        } else if (socket.readyState === WebSocket.CONNECTING) {
          socket.terminate();
        }
      } catch {

      }
    }
  }

  private async openSocket(): Promise<void> {
    if (this.stopped || !this.activeChatroomId) return;
    this.closeSocket();
    this.clearTimers();

    this.state = 'CONNECTING';
    if (process.env.VITEST === 'true' || process.env.NODE_ENV === 'test') {
      return;
    }

    const targetId = this.activeKickChannelId || this.activeChatroomId;
    this.clientId = crypto.randomUUID();
    this.centrifugoCmdId = 1;

    try {
      const negotiated = await this.kickApi.negotiateRealtimeConnection(
        targetId,
        this.clientId,
        this.preferredProvider
      );

      if (this.stopped) return;

      if (negotiated?.provider === 'pusher') {
        this.openPusherSocket(negotiated.appKey, negotiated.cluster);
        return;
      }

      if (this.preferredProvider === 'pusher') {
        const key = FALLBACK_PUSHER_APP_KEYS[this.pusherKeyIndex % FALLBACK_PUSHER_APP_KEYS.length]!;
        this.openPusherSocket(key, FALLBACK_PUSHER_CLUSTER);
        return;
      }

      const centrifugoUrl = negotiated?.provider === 'centrifugo' ? negotiated.wsUrl : FALLBACK_CENTRIFUGO_URL;
      const token = await this.kickApi.fetchCentrifugoAuthToken(this.clientId);

      if (this.stopped) return;

      if (token) {
        this.openCentrifugoSocket(centrifugoUrl, token);
      } else {
        const pusherNeg = await this.kickApi.negotiateRealtimeConnection(targetId, this.clientId, 'pusher');
        if (this.stopped) return;
        const fallbackKey = FALLBACK_PUSHER_APP_KEYS[this.pusherKeyIndex % FALLBACK_PUSHER_APP_KEYS.length]!;
        const appKey = pusherNeg?.provider === 'pusher' ? pusherNeg.appKey : fallbackKey;
        const cluster = pusherNeg?.provider === 'pusher' ? pusherNeg.cluster : FALLBACK_PUSHER_CLUSTER;
        this.openPusherSocket(appKey, cluster);
      }
    } catch (err) {
      this.state = 'ERROR';
      this.lastError = err instanceof Error ? err.message : 'Failed to negotiate Kick live chat connection';
      this.resolveConnectWaiters();
      this.scheduleReconnect(true);
    }
  }

  private armHandshakeTimeout(ws: WebSocket): void {
    if (this.handshakeTimer) clearTimeout(this.handshakeTimer);
    this.handshakeTimer = setTimeout(() => {
      if (this.ws === ws && this.state === 'CONNECTING') {
        this.lastError = `Timed out connecting to Kick (${this.activeProvider ?? 'ws'}). Switching transport & retrying...`;
        this.closeSocket();
        this.state = 'ERROR';
        this.resolveConnectWaiters();
        this.scheduleReconnect(true);
      }
    }, 10_000);
    this.handshakeTimer.unref();
  }

  private openCentrifugoSocket(wsUrl: string, token: string): void {
    this.activeProvider = 'centrifugo';
    try {
      const ws = new WebSocket(wsUrl, {
        headers: {
          Origin: 'https://kick.com',
        },
      });
      this.ws = ws;
      this.armHandshakeTimeout(ws);

      ws.on('open', () => {
        if (this.ws !== ws) return;
        this.retryAttempt = 0;
        this.lastError = null;
        try {
          ws.send(JSON.stringify({ id: this.centrifugoCmdId++, connect: { token, name: 'js' } }));
        } catch {

        }
      });

      ws.on('message', (raw) => {
        if (this.ws !== ws) return;
        const text = typeof raw === 'string' ? raw : raw.toString('utf8');
        void this.handleCentrifugoFrame(text);
      });

      ws.on('error', (err) => {
        if (this.ws !== ws) return;
        this.lastError = err instanceof Error ? err.message : 'Kick Centrifugo WebSocket error';
      });

      ws.on('close', (code) => {
        if (this.ws !== ws) return;
        this.clearTimers();
        this.ws = null;
        if (!this.stopped) {
          this.state = 'ERROR';
          if (!this.lastError) {
            this.lastError = `Disconnected from Kick Live Chat (code ${code}). Reconnecting...`;
          }
          this.resolveConnectWaiters();
          this.scheduleReconnect(code >= 4000 || this.connectedAt === null);
        }
      });
    } catch (err) {
      this.state = 'ERROR';
      this.lastError = err instanceof Error ? err.message : 'Failed to open Kick Centrifugo socket';
      this.resolveConnectWaiters();
      this.scheduleReconnect(true);
    }
  }

  private openPusherSocket(appKey: string, cluster: string): void {
    this.activeProvider = 'pusher';
    const wsUrl = `wss://ws-${cluster}.pusher.com/app/${appKey}?protocol=7&client=js&version=8.4.0-rc2&flash=false`;

    try {
      const ws = new WebSocket(wsUrl, {
        headers: {
          Origin: 'https://kick.com',
        },
      });
      this.ws = ws;
      this.armHandshakeTimeout(ws);

      ws.on('open', () => {
        if (this.ws !== ws) return;
        this.retryAttempt = 0;
        this.lastError = null;

        this.pingTimer = setInterval(() => {
          if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            try {
              this.ws.send(JSON.stringify({ event: 'pusher:ping', data: {} }));
            } catch {

            }
          }
        }, 45_000);
        this.pingTimer.unref();
      });

      ws.on('message', (raw) => {
        if (this.ws !== ws) return;
        const text = typeof raw === 'string' ? raw : raw.toString('utf8');
        void this.handlePusherFrame(text);
      });

      ws.on('error', (err) => {
        if (this.ws !== ws) return;
        this.lastError = err instanceof Error ? err.message : 'Kick Pusher WebSocket error';
      });

      ws.on('close', (code, reason) => {
        if (this.ws !== ws) return;
        this.clearTimers();
        this.ws = null;
        if (!this.stopped) {
          this.state = 'ERROR';
          const reasonText = reason ? reason.toString('utf8') : '';
          if (!this.lastError) {
            this.lastError = `Disconnected from Kick Pusher (code ${code}${reasonText ? `: ${reasonText}` : ''}). Reconnecting...`;
          }
          this.resolveConnectWaiters();

          this.scheduleReconnect(code >= 4000);
        }
      });
    } catch (err) {
      this.state = 'ERROR';
      this.lastError = err instanceof Error ? err.message : 'Failed to open Kick Pusher socket';
      this.resolveConnectWaiters();
      this.scheduleReconnect(true);
    }
  }

  private subscribePusherChannels(ws: WebSocket): void {
    if (!this.activeChatroomId) return;
    const channels = [`chatrooms.${this.activeChatroomId}.v2`];
    if (this.activeKickChannelId) {
      channels.push(`channel.${this.activeKickChannelId}`);
    }
    for (const channel of channels) {
      ws.send(
        JSON.stringify({
          event: 'pusher:subscribe',
          data: { auth: '', channel },
        })
      );
    }
  }

  private subscribeCentrifugoChannels(ws: WebSocket): void {
    if (!this.activeChatroomId) return;
    const channels = [`chatrooms.${this.activeChatroomId}.v2`];
    if (this.activeKickChannelId) {
      channels.push(`channel.${this.activeKickChannelId}`);
    }
    for (const channel of channels) {
      ws.send(
        JSON.stringify({
          id: this.centrifugoCmdId++,
          subscribe: { channel },
        })
      );
    }
  }

  private scheduleCentrifugoTokenRefresh(ttlSeconds: number): void {
    if (this.tokenRefreshTimer) clearTimeout(this.tokenRefreshTimer);
    const refreshInMs = Math.max(60_000, (ttlSeconds - 120) * 1000);
    this.tokenRefreshTimer = setTimeout(async () => {
      if (this.stopped || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      const freshToken = await this.kickApi.fetchCentrifugoAuthToken(this.clientId);
      if (freshToken && this.ws && this.ws.readyState === WebSocket.OPEN) {
        try {
          this.ws.send(JSON.stringify({ id: this.centrifugoCmdId++, refresh: { token: freshToken } }));
        } catch {

        }
      }
    }, refreshInMs);
    this.tokenRefreshTimer.unref();
  }

  private scheduleReconnect(switchProvider = false): void {
    if (this.stopped) return;
    this.clearTimers();
    if (switchProvider) {
      if (this.preferredProvider === 'pusher') {
        this.pusherKeyIndex = (this.pusherKeyIndex + 1) % FALLBACK_PUSHER_APP_KEYS.length;
      }
      this.preferredProvider = this.preferredProvider === 'centrifugo' ? 'pusher' : 'centrifugo';
    }
    const delayMs = Math.min(30_000, 1500 * Math.pow(2, this.retryAttempt));
    this.retryAttempt = Math.min(this.retryAttempt + 1, 5);
    this.reconnectTimer = setTimeout(() => {
      void this.openSocket();
    }, delayMs);
    this.reconnectTimer.unref();
  }

  async handleCentrifugoFrame(
    rawFrame: string,
    overrideContext?: { broadcasterUserId: string; channelSlug: string | null }
  ): Promise<void> {
    const lines = rawFrame
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0);

    for (const line of lines) {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }

      if (Object.keys(msg).length === 0) {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          try {
            this.ws.send('{}');
          } catch {

          }
        }
        continue;
      }

      if (msg.connect && typeof msg.connect === 'object') {
        const connInfo = msg.connect as { ttl?: number; expires?: boolean };
        if (connInfo.expires && typeof connInfo.ttl === 'number' && connInfo.ttl > 0) {
          this.scheduleCentrifugoTokenRefresh(connInfo.ttl);
        }
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          this.subscribeCentrifugoChannels(this.ws);
        }
        continue;
      }

      if (msg.refresh && typeof msg.refresh === 'object') {
        const refInfo = msg.refresh as { ttl?: number; expires?: boolean };
        if (refInfo.expires && typeof refInfo.ttl === 'number' && refInfo.ttl > 0) {
          this.scheduleCentrifugoTokenRefresh(refInfo.ttl);
        }
        continue;
      }

      if (msg.subscribe !== undefined) {
        if (this.handshakeTimer) {
          clearTimeout(this.handshakeTimer);
          this.handshakeTimer = null;
        }
        this.state = 'CONNECTED';
        this.activeProvider = 'centrifugo';
        this.connectedAt = new Date().toISOString();
        this.lastError = null;
        this.realtime.emit('pusher:status', this.getDiagnostics());
        this.resolveConnectWaiters();
        continue;
      }

      if (msg.error && typeof msg.error === 'object') {
        const errObj = msg.error as { code?: number; message?: string };
        this.lastError = `Kick Centrifugo error ${errObj.code ?? ''}: ${errObj.message ?? 'unknown'}`.trim();
        continue;
      }

      if (msg.push && typeof msg.push === 'object') {
        const push = msg.push as {
          channel?: string;
          pub?: { data?: unknown };
        };
        const rawPub = push.pub?.data;
        const pubData = typeof rawPub === 'string' ? parseInnerData(rawPub) : rawPub;
        if (!pubData || typeof pubData !== 'object') continue;
        const envelope = pubData as Record<string, unknown>;
        let eventName = String(envelope.event ?? '');
        let eventData: unknown = envelope.data ?? pubData;
        if (
          !eventName &&
          typeof push.channel === 'string' &&
          push.channel.startsWith('chatrooms.') &&
          (envelope.sender || envelope.user) &&
          (envelope.content !== undefined || envelope.message !== undefined)
        ) {
          eventName = 'App\\Events\\ChatMessageEvent';
          eventData = pubData;
        }
        if (!eventName) continue;
        await this.processKickEvent(eventName, eventData, overrideContext);
      }
    }
  }

  async handlePusherFrame(
    rawFrame: string,
    overrideContext?: { broadcasterUserId: string; channelSlug: string | null }
  ): Promise<void> {
    let frame: { event?: string; channel?: string; data?: unknown };
    try {
      frame = JSON.parse(rawFrame) as { event?: string; channel?: string; data?: unknown };
    } catch {
      return;
    }

    const eventName = String(frame.event ?? '');
    if (!eventName) return;

    if (eventName === 'pusher:ping') {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ event: 'pusher:pong', data: {} }));
      }
      return;
    }

    if (eventName === 'pusher:connection_established') {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.subscribePusherChannels(this.ws);
      }
      return;
    }

    if (eventName === 'pusher_internal:subscription_succeeded') {
      if (this.handshakeTimer) {
        clearTimeout(this.handshakeTimer);
        this.handshakeTimer = null;
      }
      this.state = 'CONNECTED';
      this.activeProvider = 'pusher';
      this.connectedAt = new Date().toISOString();
      this.lastError = null;
      this.realtime.emit('pusher:status', this.getDiagnostics());
      this.resolveConnectWaiters();
      return;
    }

    if (eventName === 'pusher:error') {
      const errData = parseInnerData(frame.data);
      const code = errData?.code != null ? ` (${String(errData.code)})` : '';
      this.lastError = `${String(errData?.message ?? 'Pusher error')}${code}`;
      return;
    }

    await this.processKickEvent(eventName, frame.data, overrideContext);
  }

  private async processKickEvent(
    eventName: string,
    rawData: unknown,
    overrideContext?: { broadcasterUserId: string; channelSlug: string | null }
  ): Promise<void> {
    const broadcasterUserId = overrideContext?.broadcasterUserId ?? this.activeBroadcasterUserId;
    const channelSlug = overrideContext?.channelSlug ?? this.activeChannelSlug;
    if (!broadcasterUserId) return;

    const isStreamLifecycleEvent =
      eventName === 'App\\Events\\StopStreamBroadcast' ||
      eventName.endsWith('StopStreamBroadcast') ||
      eventName === 'App\\Events\\StreamerIsLive' ||
      eventName.endsWith('StreamerIsLive');

    const payload = parseInnerData(rawData) ?? (isStreamLifecycleEvent ? {} : null);
    if (!payload) return;

    if (
      eventName === 'App\\Events\\ChatMessageEvent' ||
      eventName === 'App\\Events\\ChatMessageSentEvent' ||
      eventName === 'chat.message.sent' ||
      eventName.endsWith('ChatMessageEvent') ||
      eventName.endsWith('ChatMessageSentEvent')
    ) {
      const nestedMsg =
        payload.message && typeof payload.message === 'object' && !Array.isArray(payload.message)
          ? (payload.message as Record<string, unknown>)
          : null;
      const sender = (payload.sender ?? payload.user ?? {}) as Record<string, unknown>;
      const identity = (sender.identity ?? {}) as Record<string, unknown>;
      const messageId = String(
        nestedMsg?.id ??
          payload.id ??
          payload.message_id ??
          `rt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      );
      const senderId = String(sender.id ?? sender.user_id ?? '');
      const senderUsername = String(sender.username ?? sender.slug ?? 'unknown');
      const senderSlug = typeof sender.slug === 'string' ? sender.slug : null;
      const content = String(
        nestedMsg?.message ??
          nestedMsg?.content ??
          payload.content ??
          (typeof payload.message === 'string' ? payload.message : '')
      );
      const rawCreatedAt = nestedMsg?.created_at ?? payload.created_at;
      const sentAt =
        typeof rawCreatedAt === 'string' && rawCreatedAt.trim()
          ? rawCreatedAt
          : typeof rawCreatedAt === 'number' && Number.isFinite(rawCreatedAt)
            ? new Date(rawCreatedAt > 1e12 ? rawCreatedAt : rawCreatedAt * 1000).toISOString()
            : new Date().toISOString();

      if (!senderId) return;

      const roles = this.ingestion.parseSenderRoles(payload, sender, identity, broadcasterUserId, senderId);
      const senderColor =
        typeof identity.color === 'string'
          ? identity.color
          : typeof identity.username_color === 'string'
            ? identity.username_color
            : null;
      const avatarRaw =
        sender.profile_picture ?? sender.profile_pic ?? sender.avatar ?? sender.picture ?? null;
      const avatarUrl = typeof avatarRaw === 'string' && avatarRaw.trim() ? avatarRaw.trim() : null;

      const result = await this.ingestion.ingestChatMessage({
        eventId: `pusher-msg-${messageId}`,
        messageId,
        broadcasterUserId,
        channelSlug,
        senderId,
        senderUsername,
        senderSlug,
        senderColor,
        avatarUrl,
        badges: roles.badges,
        isModeratorFromPayload: roles.isModerator,
        isBroadcaster: roles.isBroadcaster,
        content,
        sentAt,
        source: 'pusher',
      });

      this.messagesReceived += 1;
      this.lastMessageAt = sentAt;
      if (result.inserted && result.isModerator) {
        this.modMessagesDetected += 1;
      }
      return;
    }

    if (eventName === 'App\\Events\\MessageDeletedEvent' || eventName.endsWith('MessageDeletedEvent')) {
      const msgObj = (payload.message ?? {}) as Record<string, unknown>;
      const modObj = (payload.moderator ?? payload.deleted_by ?? {}) as Record<string, unknown>;
      const messageId = String(msgObj.id ?? payload.message_id ?? payload.id ?? '');
      if (!messageId) return;

      const eventId = `pusher-del-${messageId}`;
      this.ingestion.ingestMessageDeleted({
        eventId,
        broadcasterUserId,
        channelSlug,
        messageId,
        moderatorId: modObj.id != null ? String(modObj.id) : modObj.user_id != null ? String(modObj.user_id) : null,
        moderatorUsername:
          typeof modObj.username === 'string'
            ? modObj.username
            : typeof modObj.slug === 'string'
              ? modObj.slug
              : null,
        occurredAt: new Date().toISOString(),
        source: 'pusher',
      });
      this.modEventsReceived += 1;
      return;
    }

    if (eventName === 'App\\Events\\UserBannedEvent' || eventName.endsWith('UserBannedEvent')) {
      const bannedUser = (payload.user ?? payload.banned_user ?? {}) as Record<string, unknown>;
      const bannedBy = (payload.banned_by ?? payload.moderator ?? {}) as Record<string, unknown>;
      const eventId = `pusher-ban-${String(payload.id ?? `${bannedUser.id ?? 'u'}-${Date.now()}`)}`;
      this.ingestion.ingestPusherModerationEvent('ban', eventId, {
        broadcaster: { user_id: broadcasterUserId, slug: channelSlug },
        moderator: {
          user_id: bannedBy.id ?? bannedBy.user_id,
          username: bannedBy.username ?? bannedBy.slug,
          profile_picture: bannedBy.profile_picture ?? bannedBy.profile_pic ?? null,
        },
        banned_user: {
          user_id: bannedUser.id ?? bannedUser.user_id,
          username: bannedUser.username ?? bannedUser.slug,
        },
        permanent: payload.permanent,
        expires_at: payload.expires_at ?? null,
        duration_minutes: payload.duration ?? payload.duration_minutes ?? null,
        reason: payload.reason ?? null,
        created_at: new Date().toISOString(),
      });
      this.modEventsReceived += 1;
      return;
    }

    if (eventName === 'App\\Events\\UserUnbannedEvent' || eventName.endsWith('UserUnbannedEvent')) {
      const unbannedUser = (payload.user ?? payload.unbanned_user ?? {}) as Record<string, unknown>;
      const unbannedBy = (payload.unbanned_by ?? payload.moderator ?? {}) as Record<string, unknown>;
      const eventId = `pusher-unban-${String(payload.id ?? `${unbannedUser.id ?? 'u'}-${Date.now()}`)}`;
      this.ingestion.ingestPusherModerationEvent('unban', eventId, {
        broadcaster: { user_id: broadcasterUserId, slug: channelSlug },
        moderator: {
          user_id: unbannedBy.id ?? unbannedBy.user_id,
          username: unbannedBy.username ?? unbannedBy.slug,
          profile_picture: unbannedBy.profile_picture ?? unbannedBy.profile_pic ?? null,
        },
        unbanned_user: {
          user_id: unbannedUser.id ?? unbannedUser.user_id,
          username: unbannedUser.username ?? unbannedUser.slug,
        },
        created_at: new Date().toISOString(),
      });
      this.modEventsReceived += 1;
      return;
    }

    if (eventName === 'App\\Events\\StreamerIsLive' || eventName.endsWith('StreamerIsLive')) {
      const ls = (payload.livestream ?? payload) as Record<string, unknown>;
      this.ingestion.ingestPusherLivestreamStatus({
        broadcaster: { user_id: broadcasterUserId, slug: channelSlug },
        is_live: true,
        title: typeof ls.session_title === 'string' ? ls.session_title : typeof ls.title === 'string' ? ls.title : null,
        started_at: typeof ls.created_at === 'string' ? ls.created_at : new Date().toISOString(),
      });
      return;
    }

    if (eventName === 'App\\Events\\StopStreamBroadcast' || eventName.endsWith('StopStreamBroadcast')) {
      this.ingestion.ingestPusherLivestreamStatus({
        broadcaster: { user_id: broadcasterUserId, slug: channelSlug },
        is_live: false,
        ended_at: new Date().toISOString(),
      });
    }
  }
}

function parseInnerData(data: unknown): Record<string, unknown> | null {
  if (!data) return null;
  if (typeof data === 'object' && !Array.isArray(data)) {
    return data as Record<string, unknown>;
  }
  if (typeof data === 'string') {
    try {
      const parsed = JSON.parse(data);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}
