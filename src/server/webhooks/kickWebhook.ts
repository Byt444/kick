import crypto from 'crypto';
import type Database from 'better-sqlite3';
import type { KickApiClient } from '../kick/kickApiClient.ts';
import type { SettingsService } from '../services/settingsService.ts';
import type { ModeratorService } from '../services/moderatorService.ts';
import type { RealtimeService } from '../services/realtimeService.ts';
import type { AutoModService } from '../services/autoModService.ts';
import { toCanonicalUtcIso, toOptionalCanonicalUtcIso } from '../utils/time.ts';

export interface WebhookHeaders {
  messageId: string;
  timestamp: string;
  signature: string;
  eventType: string;
  eventVersion: string;
}

export interface WebhookVerificationResult {
  valid: boolean;
  reason?: string;
}

export function verifyKickRsaSignature(params: {
  publicKeyPem: string;
  messageId: string;
  timestamp: string;
  rawBody: Buffer | string;
  signatureBase64: string;
}): boolean {
  try {
    const rawStr = Buffer.isBuffer(params.rawBody) ? params.rawBody.toString('utf8') : params.rawBody;
    const signedPayload = `${params.messageId}.${params.timestamp}.${rawStr}`;
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(signedPayload, 'utf8');
    verifier.end();
    const sigBuf = Buffer.from(params.signatureBase64.trim(), 'base64');
    return verifier.verify(params.publicKeyPem, sigBuf);
  } catch {
    return false;
  }
}

export function isTimestampWithinReplayWindow(timestampHeader: string, replayWindowSeconds: number, nowMs = Date.now()): boolean {
  if (!timestampHeader) return false;
  let tsMs: number;
  if (/^\d+$/.test(timestampHeader.trim())) {
    const numeric = Number(timestampHeader.trim());
    tsMs = numeric > 1e12 ? numeric : numeric * 1000;
  } else {
    tsMs = Date.parse(timestampHeader);
  }
  if (Number.isNaN(tsMs)) return false;
  return Math.abs(nowMs - tsMs) <= replayWindowSeconds * 1000;
}

export class KickWebhookProcessor {
  private readonly recentOfflineMessageIds = new Set<string>();

  constructor(
    private readonly db: Database.Database,
    private readonly kickApi: KickApiClient,
    private readonly settings: SettingsService,
    private readonly moderatorService: ModeratorService,
    private readonly realtime: RealtimeService,
    private readonly autoMod?: AutoModService
  ) {}

  async verifyRequest(headers: WebhookHeaders, rawBody: Buffer): Promise<WebhookVerificationResult> {
    if (!headers.messageId || !headers.timestamp || !headers.signature || !headers.eventType) {
      return { valid: false, reason: 'Missing required Kick webhook headers' };
    }

    const replayWindow = this.settings.getAll().webhookReplayWindowSeconds;
    if (!isTimestampWithinReplayWindow(headers.timestamp, replayWindow)) {
      return { valid: false, reason: 'Webhook timestamp outside allowed replay window' };
    }

    let publicKeyPem: string;
    try {
      publicKeyPem = await this.kickApi.getWebhookPublicKey(false);
    } catch {
      return { valid: false, reason: 'Unable to retrieve Kick webhook public key' };
    }

    let ok = verifyKickRsaSignature({
      publicKeyPem,
      messageId: headers.messageId,
      timestamp: headers.timestamp,
      rawBody,
      signatureBase64: headers.signature,
    });

    if (!ok) {
      try {
        publicKeyPem = await this.kickApi.getWebhookPublicKey(true);
        ok = verifyKickRsaSignature({
          publicKeyPem,
          messageId: headers.messageId,
          timestamp: headers.timestamp,
          rawBody,
          signatureBase64: headers.signature,
        });
      } catch {
        ok = false;
      }
    }

    return ok ? { valid: true } : { valid: false, reason: 'Invalid RSA-SHA256 webhook signature' };
  }

  async processVerifiedWebhook(
    headers: WebhookHeaders,
    rawBody: Buffer
  ): Promise<{ duplicate: boolean; status: 'PROCESSED' | 'DUPLICATE' | 'IGNORED' }> {
    const rawStr = rawBody.toString('utf8');

    const insertRes = this.db
      .prepare(
        `INSERT OR IGNORE INTO webhook_events (
           event_id, event_type, event_version, signature_verified, event_timestamp, payload_json, processing_status
         ) VALUES (?, ?, ?, 1, ?, ?, 'PROCESSED')`
      )
      .run(headers.messageId, headers.eventType, headers.eventVersion || '1', headers.timestamp, rawStr);

    if (insertRes.changes === 0) {
      return { duplicate: true, status: 'DUPLICATE' };
    }

    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(rawStr) as Record<string, unknown>;
    } catch {
      this.db
        .prepare("UPDATE webhook_events SET processing_status = 'ERROR', error_message = ? WHERE event_id = ?")
        .run('Invalid JSON payload', headers.messageId);
      return { duplicate: false, status: 'IGNORED' };
    }

    try {
      switch (headers.eventType) {
        case 'chat.message.sent':
        case 'chat.message.created':
          await this.handleChatMessageSent(headers.messageId, payload);
          break;
        case 'moderation.banned':
          this.handleModerationBanned(headers.messageId, payload);
          break;
        case 'moderation.unbanned':
          this.handleModerationUnbanned(headers.messageId, payload);
          break;
        case 'livestream.status.updated':
          this.handleLivestreamStatusUpdated(payload);
          break;
        case 'livestream.metadata.updated':
          this.handleLivestreamMetadataUpdated(payload);
          break;
        default:
          break;
      }
      return { duplicate: false, status: 'PROCESSED' };
    } catch (err) {
      this.db
        .prepare("UPDATE webhook_events SET processing_status = 'ERROR', error_message = ? WHERE event_id = ?")
        .run(err instanceof Error ? err.message : 'Processing failed', headers.messageId);
      throw err;
    }
  }

  private unwrapPayload(payload: Record<string, unknown>): Record<string, unknown> {
    if (payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)) {
      return payload.data as Record<string, unknown>;
    }
    return payload;
  }

  private resolveCanonicalBroadcaster(params: {
    broadcasterUserId?: string | null;
    channelSlug?: string | null;
    chatroomId?: string | null;
  }): { broadcasterUserId: string; slug: string | null } {
    const rawBid = (params.broadcasterUserId ?? '').trim();
    const rawSlug = (params.channelSlug ?? '').trim().toLowerCase();
    const rawChatroom = (params.chatroomId ?? '').trim();

    if (rawBid) {
      const exact = this.db
        .prepare('SELECT broadcaster_user_id, slug, chatroom_id FROM target_channels WHERE broadcaster_user_id = ? LIMIT 1')
        .get(rawBid) as { broadcaster_user_id: string; slug: string; chatroom_id: string | null } | undefined;
      if (exact) {
        if (rawChatroom && !exact.chatroom_id) {
          this.db
            .prepare('UPDATE target_channels SET chatroom_id = ? WHERE broadcaster_user_id = ?')
            .run(rawChatroom, exact.broadcaster_user_id);
        }
        return { broadcasterUserId: exact.broadcaster_user_id, slug: exact.slug };
      }

      const byChannelId = this.db
        .prepare('SELECT broadcaster_user_id, slug FROM target_channels WHERE kick_channel_id = ? LIMIT 1')
        .get(rawBid) as { broadcaster_user_id: string; slug: string } | undefined;
      if (byChannelId) {
        return { broadcasterUserId: byChannelId.broadcaster_user_id, slug: byChannelId.slug };
      }
    }

    if (rawChatroom) {
      const byChatroom = this.db
        .prepare('SELECT broadcaster_user_id, slug FROM target_channels WHERE chatroom_id = ? LIMIT 1')
        .get(rawChatroom) as { broadcaster_user_id: string; slug: string } | undefined;
      if (byChatroom) {
        return { broadcasterUserId: byChatroom.broadcaster_user_id, slug: byChatroom.slug };
      }
    }

    if (rawSlug) {
      const normalized = rawSlug.replace(/[-_]/g, '');
      const allTargets = this.db
        .prepare('SELECT broadcaster_user_id, slug, chatroom_id FROM target_channels ORDER BY is_active DESC')
        .all() as Array<{ broadcaster_user_id: string; slug: string; chatroom_id: string | null }>;
      const match = allTargets.find(
        (t) => t.slug.toLowerCase() === rawSlug || t.slug.toLowerCase().replace(/[-_]/g, '') === normalized
      );
      if (match) {
        if (rawChatroom && !match.chatroom_id) {
          this.db
            .prepare('UPDATE target_channels SET chatroom_id = ? WHERE broadcaster_user_id = ?')
            .run(rawChatroom, match.broadcaster_user_id);
        }
        return { broadcasterUserId: match.broadcaster_user_id, slug: match.slug };
      }
    }

    return { broadcasterUserId: rawBid, slug: rawSlug || null };
  }

  private extractBadgesAndRoles(
    payload: Record<string, unknown>,
    sender: Record<string, unknown>,
    identity: Record<string, unknown>,
    broadcasterUserId: string,
    senderId: string
  ): { badges: Array<Record<string, unknown>>; isModerator: boolean; isBroadcaster: boolean } {
    const rawSources: unknown[] = [];
    if (Array.isArray(identity.badges)) rawSources.push(...identity.badges);
    if (Array.isArray(sender.badges)) rawSources.push(...sender.badges);
    if (Array.isArray(payload.badges)) rawSources.push(...payload.badges);

    const normalizedBadges: Array<Record<string, unknown>> = [];
    const seenKeys = new Set<string>();

    for (const item of rawSources) {
      if (typeof item === 'string' && item.trim()) {
        const key = item.trim().toLowerCase();
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          normalizedBadges.push({ type: key });
        }
      } else if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        if (obj.active === false) continue;
        const primary = String(obj.type ?? obj.slug ?? obj.name ?? obj.text ?? obj.title ?? '').trim().toLowerCase();
        const dedupeKey = primary || JSON.stringify(obj);
        if (!seenKeys.has(dedupeKey)) {
          seenKeys.add(dedupeKey);
          normalizedBadges.push(obj);
        }
      }
    }

    const badgeValues = (b: Record<string, unknown>): string[] =>
      [b.type, b.slug, b.name, b.text, b.title]
        .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        .map((v) => v.trim().toLowerCase());

    const isModeratorFromBadges = normalizedBadges.some((b) =>
      badgeValues(b).some(
        (val) =>
          val === 'moderator' ||
          val === 'mod' ||
          val === 'channel_moderator' ||
          val === 'global_mod' ||
          val === 'global_moderator' ||
          val === 'staff' ||
          val.includes('moderator')
      )
    );

    const isModeratorFromFlags =
      sender.is_moderator === true ||
      identity.is_moderator === true ||
      payload.is_moderator === true;

    const isBroadcaster =
      broadcasterUserId === senderId ||
      sender.is_broadcaster === true ||
      normalizedBadges.some((b) =>
        badgeValues(b).some((val) => val === 'broadcaster' || val === 'owner')
      );

    return {
      badges: normalizedBadges,
      isModerator: isModeratorFromBadges || isModeratorFromFlags,
      isBroadcaster,
    };
  }

  private extractAvatarUrl(userObj: Record<string, unknown>): string | null {
    const raw =
      userObj.profile_picture ??
      userObj.profile_pic ??
      userObj.avatar ??
      userObj.avatar_url ??
      userObj.picture ??
      null;
    return typeof raw === 'string' && raw.trim().length > 0 ? raw.trim() : null;
  }

  private async handleChatMessageSent(eventId: string, rawPayload: Record<string, unknown>): Promise<void> {
    const payload = this.unwrapPayload(rawPayload);
    const broadcaster = (payload.broadcaster ?? {}) as Record<string, unknown>;
    const sender = (payload.sender ?? {}) as Record<string, unknown>;
    const identity = (sender.identity ?? {}) as Record<string, unknown>;

    const rawBroadcasterId = String(
      broadcaster.user_id ?? broadcaster.id ?? payload.broadcaster_user_id ?? payload.channel_id ?? ''
    );
    const rawChatroomId =
      payload.chatroom_id != null
        ? String(payload.chatroom_id)
        : broadcaster.chatroom_id != null
          ? String(broadcaster.chatroom_id)
          : null;
    const rawChannelSlug =
      typeof broadcaster.channel_slug === 'string'
        ? broadcaster.channel_slug
        : typeof broadcaster.slug === 'string'
          ? broadcaster.slug
          : null;

    const canonical = this.resolveCanonicalBroadcaster({
      broadcasterUserId: rawBroadcasterId,
      channelSlug: rawChannelSlug,
      chatroomId: rawChatroomId,
    });
    const broadcasterUserId = canonical.broadcasterUserId;
    const channelSlug = canonical.slug ?? rawChannelSlug;

    const messageId = String(payload.message_id ?? payload.id ?? eventId);
    const senderId = String(sender.user_id ?? sender.id ?? '');
    const senderUsername = String(sender.username ?? sender.channel_slug ?? sender.slug ?? 'unknown');
    const senderSlug =
      typeof sender.channel_slug === 'string'
        ? sender.channel_slug
        : typeof sender.slug === 'string'
          ? sender.slug
          : null;
    const content = String(payload.content ?? payload.message ?? '');
    const sentAt =
      typeof payload.created_at === 'string'
        ? payload.created_at
        : typeof rawPayload.created_at === 'string'
          ? rawPayload.created_at
          : new Date().toISOString();

    if (!broadcasterUserId || !senderId) return;

    const { badges, isModerator: isModFromPayload, isBroadcaster } = this.extractBadgesAndRoles(
      payload,
      sender,
      identity,
      broadcasterUserId,
      senderId
    );
    const avatarUrl = this.extractAvatarUrl(sender);
    const senderColor =
      typeof identity.username_color === 'string'
        ? identity.username_color
        : typeof identity.color === 'string'
          ? identity.color
          : null;

    await this.ingestChatMessage({
      eventId,
      messageId,
      broadcasterUserId,
      channelSlug,
      senderId,
      senderUsername,
      senderSlug,
      senderColor,
      avatarUrl,
      badges,
      isModeratorFromPayload: isModFromPayload,
      isBroadcaster,
      content,
      sentAt,
      source: 'webhook',
    });
  }

  async ingestChatMessage(params: {
    eventId: string;
    messageId: string;
    broadcasterUserId: string;
    channelSlug: string | null;
    senderId: string;
    senderUsername: string;
    senderSlug?: string | null;
    senderColor: string | null;
    avatarUrl: string | null;
    badges: Array<Record<string, unknown>>;
    isModeratorFromPayload: boolean;
    isBroadcaster: boolean;
    content: string;
    sentAt: string;
    source: 'webhook' | 'pusher';
  }): Promise<{ inserted: boolean; isModerator: boolean }> {
    const {
      eventId,
      messageId,
      broadcasterUserId,
      channelSlug,
      senderId,
      senderUsername,
      senderSlug,
      senderColor,
      avatarUrl,
      badges,
      isModeratorFromPayload,
      isBroadcaster,
      content,
      sentAt,
      source,
    } = params;

    if (!broadcasterUserId || !senderId) {
      return { inserted: false, isModerator: false };
    }

    const normalizedSentAt = toCanonicalUtcIso(sentAt, Date.now());

    const trackedMod = this.moderatorService.isTrackedModerator(
      broadcasterUserId,
      senderId,
      senderUsername,
      senderSlug
    );
    const effectiveIsModerator = isModeratorFromPayload || Boolean(trackedMod);

    const isOffline = this.moderatorService.isChannelExplicitlyOffline(broadcasterUserId);
    if (isOffline) {
      if (this.recentOfflineMessageIds.has(messageId)) {
        return { inserted: false, isModerator: effectiveIsModerator };
      }
      this.recentOfflineMessageIds.add(messageId);
      if (this.recentOfflineMessageIds.size > 500) {
        const oldest = this.recentOfflineMessageIds.values().next().value;
        if (oldest) this.recentOfflineMessageIds.delete(oldest);
      }

      this.realtime.emit('chat:message', {
        messageId,
        broadcasterUserId,
        senderKickId: senderId,
        senderUsername,
        senderColor,
        isModerator: effectiveIsModerator,
        isBroadcaster,
        badges,
        content,
        isDeleted: false,
        source,
        sentAt: normalizedSentAt,
      });

      if (this.autoMod) {
        try {
          await this.autoMod.enforceOnIncomingMessage({
            broadcasterUserId,
            channelSlug,
            messageId,
            senderKickId: senderId,
            senderUsername,
            content,
            isBroadcaster,
            isModerator: effectiveIsModerator,
            badges,
            sentAt: normalizedSentAt,
          });
        } catch (err) {
          console.error('[AutoMod] Enforcement error:', err instanceof Error ? err.message : err);
        }
      }

      return { inserted: false, isModerator: effectiveIsModerator };
    }

    const insertRes = this.db
      .prepare(
        `INSERT OR IGNORE INTO chat_messages (
           message_id, broadcaster_user_id, sender_kick_id, sender_username, sender_color,
           is_moderator, is_broadcaster, badges_json, content, source, sent_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        messageId,
        broadcasterUserId,
        senderId,
        senderUsername,
        senderColor,
        effectiveIsModerator ? 1 : 0,
        isBroadcaster ? 1 : 0,
        JSON.stringify(badges),
        content,
        source,
        normalizedSentAt
      );

    if (insertRes.changes === 0) {
      return { inserted: false, isModerator: effectiveIsModerator };
    }

    this.realtime.emit('chat:message', {
      messageId,
      broadcasterUserId,
      senderKickId: senderId,
      senderUsername,
      senderColor,
      isModerator: effectiveIsModerator,
      isBroadcaster,
      badges,
      content,
      isDeleted: false,
      source,
      sentAt: normalizedSentAt,
    });

    if (effectiveIsModerator) {
      this.moderatorService.recordObservedActivity({
        broadcasterUserId,
        kickUserId: senderId,
        username: senderUsername,
        avatarUrl,
        activityType: 'CHAT_MESSAGE',
        summary: content.slice(0, 140),
        occurredAt: normalizedSentAt,
        sourceEventId: eventId,
      });
    }

    if (this.autoMod) {
      try {
        await this.autoMod.enforceOnIncomingMessage({
          broadcasterUserId,
          channelSlug,
          messageId,
          senderKickId: senderId,
          senderUsername,
          content,
          isBroadcaster,
          isModerator: effectiveIsModerator,
          badges,
          sentAt: normalizedSentAt,
        });
      } catch (err) {
        console.error('[AutoMod] Enforcement error:', err instanceof Error ? err.message : err);
      }
    }

    return { inserted: true, isModerator: effectiveIsModerator };
  }

  ingestMessageDeleted(params: {
    eventId: string;
    broadcasterUserId: string;
    channelSlug: string | null;
    messageId: string;
    moderatorId?: string | null;
    moderatorUsername?: string | null;
    occurredAt?: string;
    source: 'webhook' | 'pusher';
  }): void {
    const occurredAt = params.occurredAt || new Date().toISOString();
    const deletedBy = params.moderatorUsername || 'kick_mod';

    this.db
      .prepare(
        `UPDATE chat_messages
         SET is_deleted = 1, deleted_by = COALESCE(deleted_by, ?), deleted_at = COALESCE(deleted_at, ?)
         WHERE message_id = ?`
      )
      .run(deletedBy, occurredAt, params.messageId);

    this.realtime.emit('chat:deleted', {
      messageId: params.messageId,
      broadcasterUserId: params.broadcasterUserId,
      deletedBy,
    });

    if (params.moderatorId && params.moderatorUsername) {
      const insertRes = this.db
        .prepare(
          `INSERT OR IGNORE INTO moderation_events (
             event_id, broadcaster_user_id, channel_slug, moderator_kick_id, moderator_username,
             target_kick_id, target_username, action_type, reason, duration_minutes,
             result, source, raw_payload_json, occurred_at
           ) VALUES (?, ?, ?, ?, ?, NULL, NULL, 'DELETE_MESSAGE', ?, NULL, 'SUCCESS', ?, NULL, ?)`
        )
        .run(
          params.eventId,
          params.broadcasterUserId,
          params.channelSlug,
          params.moderatorId,
          params.moderatorUsername,
          `Message ${params.messageId}`,
          params.source,
          occurredAt
        );

      if (insertRes.changes > 0) {
        this.moderatorService.recordObservedActivity({
          broadcasterUserId: params.broadcasterUserId,
          kickUserId: params.moderatorId,
          username: params.moderatorUsername,
          activityType: 'DELETE_MESSAGE',
          summary: `Deleted message ${params.messageId}`,
          occurredAt,
          sourceEventId: params.eventId,
        });
      }
    }
  }

  ingestPusherModerationEvent(
    kind: 'ban' | 'unban',
    eventId: string,
    payload: Record<string, unknown>
  ): void {
    if (kind === 'ban') {
      this.handleModerationBanned(eventId, payload);
    } else {
      this.handleModerationUnbanned(eventId, payload);
    }
  }

  ingestPusherLivestreamStatus(payload: Record<string, unknown>): void {
    this.handleLivestreamStatusUpdated(payload);
  }

  parseSenderRoles(
    payload: Record<string, unknown>,
    sender: Record<string, unknown>,
    identity: Record<string, unknown>,
    broadcasterUserId: string,
    senderId: string
  ) {
    return this.extractBadgesAndRoles(payload, sender, identity, broadcasterUserId, senderId);
  }

  private handleModerationBanned(eventId: string, rawPayload: Record<string, unknown>): void {
    const payload = this.unwrapPayload(rawPayload);
    const broadcaster = (payload.broadcaster ?? {}) as Record<string, unknown>;
    const moderator = (payload.moderator ?? {}) as Record<string, unknown>;
    const bannedUser = (payload.banned_user ?? payload.user ?? {}) as Record<string, unknown>;
    const metadata = (payload.metadata ?? {}) as Record<string, unknown>;

    const broadcasterUserId = String(
      broadcaster.user_id ?? broadcaster.id ?? payload.broadcaster_user_id ?? payload.channel_id ?? ''
    );
    const channelSlug =
      typeof broadcaster.channel_slug === 'string'
        ? broadcaster.channel_slug
        : typeof broadcaster.slug === 'string'
          ? broadcaster.slug
          : typeof payload.channel === 'string'
            ? payload.channel
            : null;
    const moderatorId =
      moderator.user_id != null
        ? String(moderator.user_id)
        : moderator.id != null
          ? String(moderator.id)
          : null;
    const moderatorUsername =
      typeof moderator.username === 'string'
        ? moderator.username
        : typeof moderator.channel_slug === 'string'
          ? moderator.channel_slug
          : typeof moderator.slug === 'string'
            ? moderator.slug
            : null;
    const targetId =
      bannedUser.user_id != null
        ? String(bannedUser.user_id)
        : bannedUser.id != null
          ? String(bannedUser.id)
          : null;
    const targetUsername =
      typeof bannedUser.username === 'string'
        ? bannedUser.username
        : typeof bannedUser.channel_slug === 'string'
          ? bannedUser.channel_slug
          : typeof bannedUser.slug === 'string'
            ? bannedUser.slug
            : null;
    const reason =
      typeof metadata.reason === 'string'
        ? metadata.reason
        : typeof payload.reason === 'string'
          ? payload.reason
          : null;
    const rawCreatedAt =
      typeof metadata.created_at === 'string'
        ? metadata.created_at
        : typeof payload.created_at === 'string'
          ? payload.created_at
          : typeof rawPayload.created_at === 'string'
            ? rawPayload.created_at
            : null;
    const createdAt = toCanonicalUtcIso(rawCreatedAt, Date.now());
    const expiresAtRaw = metadata.expires_at ?? payload.expires_at;
    const expiresAt = typeof expiresAtRaw === 'string' && expiresAtRaw.length > 0 ? toOptionalCanonicalUtcIso(expiresAtRaw) : null;

    let durationMinutes: number | null = null;
    const explicitDuration = metadata.duration_minutes ?? metadata.duration ?? payload.duration_minutes ?? payload.duration;
    if (typeof explicitDuration === 'number' && Number.isFinite(explicitDuration) && explicitDuration > 0) {
      durationMinutes = Math.round(explicitDuration);
    } else if (expiresAt) {
      const diff = Math.round((Date.parse(expiresAt) - Date.parse(createdAt)) / 60_000);
      if (Number.isFinite(diff) && diff > 0) durationMinutes = diff;
    }

    const isTimeout =
      Boolean(expiresAt) ||
      durationMinutes !== null ||
      metadata.permanent === false ||
      payload.permanent === false;
    const actionType = isTimeout ? 'TIMEOUT' : 'BAN';

    const insertRes = this.db
      .prepare(
        `INSERT OR IGNORE INTO moderation_events (
           event_id, broadcaster_user_id, channel_slug, moderator_kick_id, moderator_username,
           target_kick_id, target_username, action_type, reason, duration_minutes,
           result, source, raw_payload_json, occurred_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SUCCESS', 'webhook', ?, ?)`
      )
      .run(
        eventId,
        broadcasterUserId,
        channelSlug,
        moderatorId,
        moderatorUsername,
        targetId,
        targetUsername,
        actionType,
        reason,
        durationMinutes,
        JSON.stringify(rawPayload),
        createdAt
      );

    if (insertRes.changes > 0) {
      const eventRecord = {
        eventId,
        broadcasterUserId,
        channelSlug,
        moderatorKickId: moderatorId,
        moderatorUsername,
        targetKickId: targetId,
        targetUsername,
        actionType,
        reason,
        durationMinutes,
        result: 'SUCCESS',
        source: 'webhook',
        occurredAt: createdAt,
      };
      this.realtime.emit('moderation:event', eventRecord);

      if (broadcasterUserId && moderatorId && moderatorUsername) {
        this.moderatorService.recordObservedActivity({
          broadcasterUserId,
          kickUserId: moderatorId,
          username: moderatorUsername,
          avatarUrl: this.extractAvatarUrl(moderator),
          activityType: actionType,
          summary: `${actionType}${durationMinutes ? ` (${durationMinutes}m)` : ''} on ${targetUsername || targetId || 'user'}${reason ? `: ${reason}` : ''}`,
          occurredAt: createdAt,
          sourceEventId: eventId,
          metadata: { targetId, targetUsername, durationMinutes, reason },
        });
      }
    }
  }

  private handleModerationUnbanned(eventId: string, rawPayload: Record<string, unknown>): void {
    const payload = this.unwrapPayload(rawPayload);
    const broadcaster = (payload.broadcaster ?? {}) as Record<string, unknown>;
    const moderator = (payload.moderator ?? {}) as Record<string, unknown>;
    const target = (payload.unbanned_user ?? payload.banned_user ?? payload.user ?? {}) as Record<string, unknown>;

    const broadcasterUserId = String(
      broadcaster.user_id ?? broadcaster.id ?? payload.broadcaster_user_id ?? payload.channel_id ?? ''
    );
    const channelSlug =
      typeof broadcaster.channel_slug === 'string'
        ? broadcaster.channel_slug
        : typeof broadcaster.slug === 'string'
          ? broadcaster.slug
          : null;
    const moderatorId =
      moderator.user_id != null ? String(moderator.user_id) : moderator.id != null ? String(moderator.id) : null;
    const moderatorUsername =
      typeof moderator.username === 'string'
        ? moderator.username
        : typeof moderator.channel_slug === 'string'
          ? moderator.channel_slug
          : typeof moderator.slug === 'string'
            ? moderator.slug
            : null;
    const targetId = target.user_id != null ? String(target.user_id) : target.id != null ? String(target.id) : null;
    const targetUsername =
      typeof target.username === 'string'
        ? target.username
        : typeof target.channel_slug === 'string'
          ? target.channel_slug
          : typeof target.slug === 'string'
            ? target.slug
            : null;
    const occurredAt = toCanonicalUtcIso(typeof payload.created_at === 'string' ? payload.created_at : null, Date.now());

    const insertRes = this.db
      .prepare(
        `INSERT OR IGNORE INTO moderation_events (
           event_id, broadcaster_user_id, channel_slug, moderator_kick_id, moderator_username,
           target_kick_id, target_username, action_type, reason, duration_minutes,
           result, source, raw_payload_json, occurred_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 'UNBAN', NULL, NULL, 'SUCCESS', 'webhook', ?, ?)`
      )
      .run(
        eventId,
        broadcasterUserId,
        channelSlug,
        moderatorId,
        moderatorUsername,
        targetId,
        targetUsername,
        JSON.stringify(rawPayload),
        occurredAt
      );

    if (insertRes.changes > 0) {
      this.realtime.emit('moderation:event', {
        eventId,
        broadcasterUserId,
        channelSlug,
        moderatorKickId: moderatorId,
        moderatorUsername,
        targetKickId: targetId,
        targetUsername,
        actionType: 'UNBAN',
        reason: null,
        durationMinutes: null,
        result: 'SUCCESS',
        source: 'webhook',
        occurredAt,
      });

      if (broadcasterUserId && moderatorId && moderatorUsername) {
        this.moderatorService.recordObservedActivity({
          broadcasterUserId,
          kickUserId: moderatorId,
          username: moderatorUsername,
          avatarUrl: this.extractAvatarUrl(moderator),
          activityType: 'UNBAN',
          summary: `UNBAN on ${targetUsername || targetId || 'user'}`,
          occurredAt,
          sourceEventId: eventId,
          metadata: { targetId, targetUsername },
        });
      }
    }
  }

  private handleLivestreamStatusUpdated(rawPayload: Record<string, unknown>): void {
    const payload = this.unwrapPayload(rawPayload);
    const broadcaster = (payload.broadcaster ?? {}) as Record<string, unknown>;
    const broadcasterUserId = String(
      broadcaster.user_id ?? broadcaster.id ?? payload.broadcaster_user_id ?? payload.channel_id ?? ''
    );
    if (!broadcasterUserId) return;

    const isLive = Boolean(payload.is_live);
    const title = typeof payload.title === 'string' ? payload.title : null;
    const channelSlug =
      typeof broadcaster.channel_slug === 'string'
        ? broadcaster.channel_slug
        : typeof broadcaster.slug === 'string'
          ? broadcaster.slug
          : null;
    const rawStartedAt =
      typeof payload.started_at === 'string'
        ? payload.started_at
        : typeof payload.created_at === 'string'
          ? payload.created_at
          : typeof rawPayload.created_at === 'string'
            ? rawPayload.created_at
            : null;
    const rawEndedAt =
      typeof payload.ended_at === 'string'
        ? payload.ended_at
        : typeof payload.created_at === 'string'
          ? payload.created_at
          : null;

    const startedAt = toOptionalCanonicalUtcIso(rawStartedAt) ?? undefined;
    const endedAt = toOptionalCanonicalUtcIso(rawEndedAt) ?? undefined;
    const effectiveStartedAt = isLive ? startedAt ?? new Date().toISOString() : null;

    const prevChannel = this.db
      .prepare('SELECT slug, stream_title, category_name, is_live, stream_started_at FROM target_channels WHERE broadcaster_user_id = ? LIMIT 1')
      .get(broadcasterUserId) as
      | {
          slug: string;
          stream_title: string | null;
          category_name: string | null;
          is_live: number;
          stream_started_at: string | null;
        }
      | undefined;

    if (!isLive && prevChannel?.is_live === 1 && !this.moderatorService.getActiveStreamSession(broadcasterUserId)) {
      this.moderatorService.startStreamSession({
        broadcasterUserId,
        channelSlug: channelSlug ?? prevChannel.slug ?? null,
        streamTitle: title ?? prevChannel.stream_title ?? null,
        categoryName: prevChannel.category_name ?? null,
        startedAt: prevChannel.stream_started_at ?? undefined,
        source: 'webhook',
      });
    }

    this.db
      .prepare(
        `UPDATE target_channels
         SET is_live = ?,
             stream_title = COALESCE(?, stream_title),
             stream_started_at = CASE WHEN ? = 1 THEN COALESCE(?, stream_started_at, datetime('now')) ELSE NULL END,
             viewer_count = CASE WHEN ? = 1 THEN viewer_count ELSE 0 END,
             last_synced_at = datetime('now'),
             updated_at = datetime('now')
         WHERE broadcaster_user_id = ?`
      )
      .run(isLive ? 1 : 0, title, isLive ? 1 : 0, effectiveStartedAt, isLive ? 1 : 0, broadcasterUserId);

    const chRow = this.db
      .prepare('SELECT slug, stream_title, category_name FROM target_channels WHERE broadcaster_user_id = ? LIMIT 1')
      .get(broadcasterUserId) as { slug: string; stream_title: string | null; category_name: string | null } | undefined;

    if (isLive) {
      this.moderatorService.startStreamSession({
        broadcasterUserId,
        channelSlug: channelSlug ?? chRow?.slug ?? null,
        streamTitle: title ?? chRow?.stream_title ?? null,
        categoryName: chRow?.category_name ?? null,
        startedAt: effectiveStartedAt ?? undefined,
        source: 'webhook',
      });
    } else {
      this.moderatorService.endStreamSession(broadcasterUserId, endedAt);
    }

    this.realtime.emit('target_channel:updated', {
      broadcasterUserId,
      isLive,
      streamTitle: title,
      streamStartedAt: effectiveStartedAt,
    });
  }

  private handleLivestreamMetadataUpdated(rawPayload: Record<string, unknown>): void {
    const payload = this.unwrapPayload(rawPayload);
    const broadcaster = (payload.broadcaster ?? {}) as Record<string, unknown>;
    const metadata = (payload.metadata ?? payload) as Record<string, unknown>;
    const category = (metadata.category ?? {}) as Record<string, unknown>;
    const broadcasterUserId = String(
      broadcaster.user_id ?? broadcaster.id ?? payload.broadcaster_user_id ?? payload.channel_id ?? ''
    );
    if (!broadcasterUserId) return;

    const title = typeof metadata.title === 'string' ? metadata.title : null;
    const categoryId = category.id != null ? String(category.id) : null;
    const categoryName = typeof category.name === 'string' ? category.name : null;

    this.db
      .prepare(
        `UPDATE target_channels
         SET stream_title = COALESCE(?, stream_title),
             category_id = COALESCE(?, category_id),
             category_name = COALESCE(?, category_name),
             last_synced_at = datetime('now'),
             updated_at = datetime('now')
         WHERE broadcaster_user_id = ?`
      )
      .run(title, categoryId, categoryName, broadcasterUserId);

    this.db
      .prepare(
        `UPDATE stream_sessions
         SET stream_title = COALESCE(?, stream_title),
             category_name = COALESCE(?, category_name)
         WHERE broadcaster_user_id = ? AND status = 'LIVE'`
      )
      .run(title, categoryName, broadcasterUserId);

    this.realtime.emit('target_channel:updated', {
      broadcasterUserId,
      streamTitle: title,
      categoryId,
      categoryName,
    });
  }

  recordRejectedWebhook(headers: WebhookHeaders, reason: string): void {
    try {
      const suffix = Math.random().toString(36).slice(2, 8);
      const eventId = `rejected-${Date.now()}-${suffix}-${headers.messageId || 'noid'}`;
      this.db
        .prepare(
          `INSERT OR IGNORE INTO webhook_events (
             event_id, event_type, event_version, signature_verified, event_timestamp, payload_json, processing_status, error_message
           ) VALUES (?, ?, ?, 0, ?, '{}', 'REJECTED', ?)`
        )
        .run(
          eventId,
          headers.eventType || 'unknown',
          headers.eventVersion || '1',
          headers.timestamp || new Date().toISOString(),
          reason
        );
    } catch {

    }
  }

  getDiagnostics(): {
    verifiedTotal: number;
    rejectedTotal: number;
    lastVerifiedAt: string | null;
    lastEventType: string | null;
    lastRejectedReason: string | null;
  } {
    const verified = this.db
      .prepare('SELECT COUNT(*) AS count, MAX(received_at) AS last_at FROM webhook_events WHERE signature_verified = 1')
      .get() as { count: number; last_at: string | null };
    const rejected = this.db
      .prepare('SELECT COUNT(*) AS count FROM webhook_events WHERE signature_verified = 0')
      .get() as { count: number };
    const lastEvt = this.db
      .prepare('SELECT event_type FROM webhook_events WHERE signature_verified = 1 ORDER BY id DESC LIMIT 1')
      .get() as { event_type: string } | undefined;
    const lastRej = this.db
      .prepare('SELECT error_message FROM webhook_events WHERE signature_verified = 0 ORDER BY id DESC LIMIT 1')
      .get() as { error_message: string | null } | undefined;

    return {
      verifiedTotal: verified.count,
      rejectedTotal: rejected.count,
      lastVerifiedAt: verified.last_at,
      lastEventType: lastEvt?.event_type ?? null,
      lastRejectedReason: lastRej?.error_message ?? null,
    };
  }
}
