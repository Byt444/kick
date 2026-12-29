import { Router } from 'express';
import { z } from 'zod';
import type { AppServices } from './context.ts';
import { OFFICIAL_KICK_UNSUPPORTED_CAPABILITIES } from '../kick/kickApiClient.ts';
import type { ModeratorActivityStatus } from '../services/moderatorService.ts';
import { getClientIp, requireAuth, requireCsrf, requirePermission, requireRole } from '../middleware/security.ts';
import {
  chooseAdaptiveBucketMinutes,
  computeStreamAnchoredIso,
  formatElapsedStreamLabel,
  parseUtcMs,
  toOptionalCanonicalUtcIso,
} from '../utils/time.ts';

const upsertModeratorSchema = z.object({
  kickUserId: z.string().trim().max(64).optional().default(''),
  username: z.string().trim().min(1).max(80),
  displayName: z.string().trim().max(80).nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});

const sendChatSchema = z.object({
  content: z.string().trim().min(1).max(500),
  replyToMessageId: z.string().trim().optional(),
});

const banOrTimeoutSchema = z
  .object({
    targetUserId: z.string().trim().optional().default(''),
    targetUsername: z.string().trim().optional().default(''),
    durationMinutes: z.number().int().min(1).max(10080).optional(),
    reason: z.string().trim().max(100).optional(),
  })
  .refine((d) => Boolean(d.targetUserId || d.targetUsername), {
    message: 'Provide either a Kick username or a Kick User ID.',
  });

const unbanSchema = z
  .object({
    targetUserId: z.string().trim().optional().default(''),
    targetUsername: z.string().trim().optional().default(''),
  })
  .refine((d) => Boolean(d.targetUserId || d.targetUsername), {
    message: 'Provide either a Kick username or a Kick User ID.',
  });

const streamModeSchema = z.object({
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(400).optional().default(''),
  categoryId: z.string().trim().nullable().optional(),
  categoryName: z.string().trim().nullable().optional(),
  durationMinutes: z.number().int().min(1).max(1440).default(60),
  autoEnd: z.boolean().default(true),
  autoChatMessage: z.string().trim().max(500).optional().default(''),
  pinnedMessage: z.string().trim().max(500).optional().default(''),
  isEnabled: z.boolean().optional().default(true),
});

const settingsPatchSchema = z.object({
  moderatorActiveMinutes: z.number().int().min(1).max(120).optional(),
  moderatorInactiveAlertMinutes: z.number().int().min(2).max(1440).optional(),
  defaultLanguage: z.enum(['ar', 'en']).optional(),
  categoryCacheTtlMinutes: z.number().int().min(5).max(1440).optional(),
  webhookReplayWindowSeconds: z.number().int().min(30).max(1800).optional(),
});

const autoModActionEnum = z.enum(['DELETE', 'TIMEOUT', 'BAN']);
const autoModMatchModeEnum = z.enum(['CONTAINS', 'EXACT_WORD', 'REGEX']);
const autoModRuleKindEnum = z.enum(['WORD', 'NAME', 'ALLOW']);

const spamFilterBaseSchema = z.object({
  enabled: z.boolean().optional(),
  action: autoModActionEnum.optional(),
  durationMinutes: z.number().int().min(1).max(10080).optional(),
  deleteMessage: z.boolean().optional(),
  reason: z.string().trim().max(120).optional(),
});

const autoModConfigPatchSchema = z.object({
  enabled: z.boolean().optional(),
  exemptModerators: z.boolean().optional(),
  exemptVips: z.boolean().optional(),
  exemptSubscribers: z.boolean().optional(),
  flood: spamFilterBaseSchema
    .extend({
      maxMessages: z.number().int().min(2).max(30).optional(),
      windowSeconds: z.number().int().min(2).max(120).optional(),
    })
    .optional(),
  duplicate: spamFilterBaseSchema
    .extend({
      maxRepeats: z.number().int().min(2).max(20).optional(),
      windowSeconds: z.number().int().min(5).max(300).optional(),
    })
    .optional(),
  links: spamFilterBaseSchema
    .extend({
      allowedDomains: z.array(z.string().trim().min(1).max(120)).max(100).optional(),
    })
    .optional(),
  caps: spamFilterBaseSchema
    .extend({
      minLength: z.number().int().min(4).max(200).optional(),
      minPercent: z.number().int().min(50).max(100).optional(),
    })
    .optional(),
  repeatChars: spamFilterBaseSchema
    .extend({
      maxConsecutive: z.number().int().min(3).max(50).optional(),
    })
    .optional(),
});

const autoModWordRuleCreateSchema = z.object({
  ruleKind: autoModRuleKindEnum.optional().default('WORD'),
  pattern: z.string().trim().min(1).max(160),
  matchMode: autoModMatchModeEnum.default('CONTAINS'),
  action: autoModActionEnum.default('TIMEOUT'),
  durationMinutes: z.number().int().min(1).max(10080).nullable().optional(),
  deleteMessage: z.boolean().optional().default(true),
  reason: z.string().trim().max(120).nullable().optional(),
  warningReply: z.string().trim().max(240).nullable().optional(),
  isEnabled: z.boolean().optional().default(true),
});

const autoModWordRulePatchSchema = autoModWordRuleCreateSchema.partial();

const autoModBulkCreateSchema = z.object({
  ruleKind: autoModRuleKindEnum.default('WORD'),
  patterns: z.array(z.string().trim().min(1).max(160)).min(1).max(500),
  matchMode: autoModMatchModeEnum.default('EXACT_WORD'),
  action: autoModActionEnum.default('DELETE'),
  durationMinutes: z.number().int().min(1).max(10080).nullable().optional(),
  deleteMessage: z.boolean().optional().default(true),
  reason: z.string().trim().max(120).nullable().optional(),
  warningReply: z.string().trim().max(240).nullable().optional(),
});

const autoModStarterPackSchema = z.object({
  action: autoModActionEnum.default('DELETE'),
  durationMinutes: z.number().int().min(1).max(10080).nullable().optional(),
  deleteMessage: z.boolean().optional().default(true),
  reason: z.string().trim().max(120).nullable().optional(),
});

const autoModTestSchema = z.object({
  content: z.string().trim().min(1).max(500),
});

function getActiveBroadcaster(
  services: AppServices
): { broadcasterUserId: string; slug: string; channelName: string; isLive: boolean } | null {
  const row = services.db
    .prepare('SELECT broadcaster_user_id, slug, channel_name, is_live FROM target_channels WHERE is_active = 1 LIMIT 1')
    .get() as { broadcaster_user_id: string; slug: string; channel_name: string; is_live: number } | undefined;
  if (!row) return null;
  return {
    broadcasterUserId: row.broadcaster_user_id,
    slug: row.slug,
    channelName: row.channel_name,
    isLive: Number(row.is_live) === 1,
  };
}

function deriveWebhookUrl(req: import('express').Request, appUrl: string | undefined): string {
  const proto = (req.headers['x-forwarded-proto'] as string)?.split(',')[0]?.trim() || req.protocol;
  const host = (req.headers['x-forwarded-host'] as string)?.split(',')[0]?.trim() || req.get('host');
  const base = appUrl || `${proto}://${host}`;
  return `${base.replace(/\/+$/, '')}/webhooks/kick`;
}

async function resolveKickUserId(
  services: AppServices,
  input: { userId?: string; username?: string }
): Promise<{ userId: string; username: string }> {
  const cleanId = (input.userId ?? '').trim();
  const cleanName = (input.username ?? '').trim().replace(/^@+/, '');

  if (cleanId) {
    return { userId: cleanId, username: cleanName || cleanId };
  }
  if (!cleanName) {
    const err = new Error('Provide a Kick username or Kick User ID.') as Error & { statusCode?: number; code?: string };
    err.statusCode = 400;
    err.code = 'USER_REQUIRED';
    throw err;
  }

  const fromChat = services.db
    .prepare('SELECT sender_kick_id, sender_username FROM chat_messages WHERE LOWER(sender_username) = LOWER(?) ORDER BY id DESC LIMIT 1')
    .get(cleanName) as { sender_kick_id: string; sender_username: string } | undefined;
  if (fromChat) {
    return { userId: fromChat.sender_kick_id, username: fromChat.sender_username };
  }

  const fromMod = services.db
    .prepare('SELECT kick_user_id, username FROM moderators WHERE LOWER(username) = LOWER(?) LIMIT 1')
    .get(cleanName) as { kick_user_id: string; username: string } | undefined;
  if (fromMod) {
    return { userId: fromMod.kick_user_id, username: fromMod.username };
  }

  const candidates = Array.from(
    new Set([cleanName.toLowerCase(), cleanName.toLowerCase().replace(/_/g, '-'), cleanName.toLowerCase().replace(/-/g, '_')])
  );
  for (const slug of candidates) {
    const channels = await services.kickApi.searchChannels({ slug });
    if (channels.length > 0 && channels[0].broadcasterUserId) {
      return { userId: channels[0].broadcasterUserId, username: cleanName };
    }
  }

  const err = new Error(
    `Could not resolve Kick User ID for "@${cleanName}". Verify the exact Kick username or enter the numeric ID.`
  ) as Error & { statusCode?: number; code?: string };
  err.statusCode = 404;
  err.code = 'KICK_USER_NOT_FOUND';
  throw err;
}

function escapeCsvCell(value: unknown): string {
  let str = value == null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function createOperationsRouter(services: AppServices): Router {
  const router = Router();
  router.use(requireAuth());

  router.get('/overview', requirePermission('dashboard:view'), (_req, res) => {
    const kickStatus = services.kickOAuth.getConnectionStatus();
    const activeTargetRow = services.db
      .prepare('SELECT * FROM target_channels WHERE is_active = 1 LIMIT 1')
      .get() as Record<string, unknown> | undefined;

    const broadcasterId = activeTargetRow ? String(activeTargetRow.broadcaster_user_id) : undefined;
    if (broadcasterId && Number(activeTargetRow?.is_live) === 0) {
      const staleSession = services.moderators.getActiveStreamSession(broadcasterId);
      if (staleSession && staleSession.source !== 'manual') {
        services.moderators.endStreamSession(broadcasterId);
      }
    }
    const moderators = services.moderators.list({ broadcasterUserId: broadcasterId });
    const statusBreakdown = {
      total: moderators.length,
      active: moderators.filter((m) => m.status === 'ACTIVE').length,
      inactive: moderators.filter((m) => m.status === 'INACTIVE').length,
      noRecentActivity: moderators.filter((m) => m.status === 'NO_RECENT_ACTIVITY').length,
      presenceUnknown: moderators.filter((m) => m.status === 'PRESENCE_UNKNOWN').length,
      streamOffline: moderators.filter((m) => m.status === 'STREAM_OFFLINE').length,
    };

    const recentModEvents = services.db
      .prepare(
        `SELECT id, event_id, broadcaster_user_id, channel_slug, moderator_username, target_username,
                action_type, reason, duration_minutes, result, source, occurred_at
         FROM moderation_events
         ORDER BY occurred_at DESC, id DESC
         LIMIT 8`
      )
      .all();

    const cutoff24hIso = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
    const counts = {
      moderationEventsTotal: (
        services.db.prepare('SELECT COUNT(*) AS count FROM moderation_events').get() as { count: number }
      ).count,
      moderationEvents24h: (
        services.db
          .prepare("SELECT COUNT(*) AS count FROM moderation_events WHERE replace(occurred_at, ' ', 'T') >= ?")
          .get(cutoff24hIso) as { count: number }
      ).count,
      chatMessages24h: (
        services.db
          .prepare("SELECT COUNT(*) AS count FROM chat_messages WHERE replace(sent_at, ' ', 'T') >= ?")
          .get(cutoff24hIso) as { count: number }
      ).count,
      webhooksVerifiedTotal: (
        services.db.prepare('SELECT COUNT(*) AS count FROM webhook_events WHERE signature_verified = 1').get() as {
          count: number;
        }
      ).count,
      streamModesEnabled: (
        services.db.prepare('SELECT COUNT(*) AS count FROM stream_modes WHERE is_enabled = 1').get() as { count: number }
      ).count,
      connectedClients: services.realtime.getConnectedCount(),
    };

    const topModerators = broadcasterId
      ? services.moderators.getTopModeratorsForCurrentStream(broadcasterId, 5)
      : {
          scope: 'NONE' as const,
          streamSessionId: null,
          streamTitle: null,
          startedAt: null,
          durationMinutes: 0,
          totalStreamInterventions: 0,
          totalStreamActivities: 0,
          activeModeratorsInStream: 0,
          moderators: [],
        };

    res.json({
      kickConnection: kickStatus,
      activeChannel: activeTargetRow
        ? {
            broadcasterUserId: String(activeTargetRow.broadcaster_user_id),
            slug: String(activeTargetRow.slug),
            channelName: String(activeTargetRow.channel_name),
            streamTitle: activeTargetRow.stream_title ? String(activeTargetRow.stream_title) : null,
            categoryId: activeTargetRow.category_id ? String(activeTargetRow.category_id) : null,
            categoryName: activeTargetRow.category_name ? String(activeTargetRow.category_name) : null,
            isLive: Number(activeTargetRow.is_live) === 1,
            viewerCount:
              Number(activeTargetRow.is_live) === 1
                ? activeTargetRow.viewer_count != null
                  ? Number(activeTargetRow.viewer_count)
                  : 0
                : 0,
            lastSyncedAt: activeTargetRow.last_synced_at ? String(activeTargetRow.last_synced_at) : null,
          }
        : null,
      activeMode: services.streamModes.getActiveMode(),
      moderatorsSummary: statusBreakdown,
      topModerators,
      inactivityAlerts: moderators.filter((m) => m.inactivityAlertActive).slice(0, 6),
      recentModerationEvents: recentModEvents,
      counts,
      settings: services.settings.getAll(),
    });
  });

  router.get('/streamer-room', requirePermission('dashboard:view'), async (req, res) => {
    const activeTargetRow = services.db
      .prepare('SELECT * FROM target_channels WHERE is_active = 1 LIMIT 1')
      .get() as Record<string, unknown> | undefined;

    const allModes = services.streamModes.listModes();
    const activeMode = services.streamModes.getActiveMode();

    if (!activeTargetRow) {
      res.json({
        hasActiveChannel: false,
        channel: null,
        streamScope: 'NONE',
        streamStartedAt: null,
        streamDurationMinutes: 0,
        metrics: {
          currentViewers: 0,
          peakViewers: 0,
          avgViewers: 0,
          uniqueChattersStream: 0,
          activeChatters10m: 0,
          totalMessagesStream: 0,
          messagesPerMinute: 0,
          activeModeratorsNow: 0,
          presentModeratorsStream: 0,
          totalTrackedModerators: 0,
          interventionsStream: 0,
        },
        viewersSeries: [],
        chatActivitySeries: [],
        topChatters: [],
        moderatorsOnDuty: [],
        streamModes: allModes,
        activeMode,
        recentChat: [],
        latestReport: null,
        stale: false,
        syncError: null,
      });
      return;
    }

    const broadcasterUserId = String(activeTargetRow.broadcaster_user_id);
    const force = req.query.force === '1' || req.query.force === 'true';
    let stale = false;
    let syncError: string | null = null;

    const lastSyncedRaw = activeTargetRow.last_synced_at ? String(activeTargetRow.last_synced_at) : null;
    const lastSyncedMs = parseUtcMs(lastSyncedRaw);
    const shouldPollKick = force || !Number.isFinite(lastSyncedMs) || Date.now() - lastSyncedMs >= 20_000;

    if (shouldPollKick) {
      try {
        const channels = await services.kickApi.searchChannels({ broadcasterUserId });
        const fresh = channels[0];
        if (fresh) {
          let resolvedStartedAt = toOptionalCanonicalUtcIso(fresh.streamStartedAt);
          let resolvedViewers = fresh.viewerCount;
          let resolvedTitle = fresh.streamTitle;
          let resolvedCategoryId = fresh.categoryId;
          let resolvedCategoryName = fresh.categoryName;

          if (fresh.isLive && !resolvedStartedAt) {
            try {
              const ls = await services.kickApi.getLivestream(broadcasterUserId);
              if (ls) {
                resolvedStartedAt = toOptionalCanonicalUtcIso(ls.startedAt) ?? resolvedStartedAt;
                if (ls.viewerCount != null) resolvedViewers = ls.viewerCount;
                if (ls.streamTitle) resolvedTitle = ls.streamTitle;
                if (ls.categoryId) resolvedCategoryId = ls.categoryId;
                if (ls.categoryName) resolvedCategoryName = ls.categoryName;
              }
            } catch {

            }
          }

          if (fresh.isLive && !resolvedStartedAt) {
            resolvedStartedAt =
              toOptionalCanonicalUtcIso(activeTargetRow.stream_started_at ? String(activeTargetRow.stream_started_at) : null) ??
              toOptionalCanonicalUtcIso(services.moderators.getActiveStreamSession(broadcasterUserId)?.startedAt) ??
              new Date().toISOString();
          } else if (!fresh.isLive) {
            resolvedStartedAt = null;
          }

          services.db
            .prepare(
              `UPDATE target_channels
               SET slug = ?, channel_name = ?, stream_title = ?, category_id = ?, category_name = ?,
                   is_live = ?, viewer_count = ?, stream_started_at = ?, last_synced_at = datetime('now'), updated_at = datetime('now')
               WHERE broadcaster_user_id = ?`
            )
            .run(
              fresh.slug,
              fresh.channelName,
              resolvedTitle,
              resolvedCategoryId,
              resolvedCategoryName,
              fresh.isLive ? 1 : 0,
              fresh.isLive ? (resolvedViewers ?? 0) : 0,
              resolvedStartedAt,
              broadcasterUserId
            );

          if (fresh.isLive) {
            services.moderators.startStreamSession({
              broadcasterUserId,
              channelSlug: fresh.slug,
              streamTitle: resolvedTitle,
              categoryName: resolvedCategoryName,
              startedAt: resolvedStartedAt ?? undefined,
              source: 'sync',
            });
          } else {
            services.moderators.endStreamSession(broadcasterUserId);
          }
        }
      } catch (err) {
        stale = true;
        syncError = err instanceof Error ? err.message : 'Unable to refresh live Kick data';
      }
    }

    const channelRow = services.db
      .prepare('SELECT * FROM target_channels WHERE broadcaster_user_id = ? LIMIT 1')
      .get(broadcasterUserId) as Record<string, unknown>;

    const isLive = Number(channelRow.is_live) === 1;
    const currentViewers = isLive && channelRow.viewer_count != null ? Number(channelRow.viewer_count) : 0;
    const latestReport = services.moderators.listStreamReports(broadcasterUserId, 1)[0] ?? null;

    if (!isLive) {
      if (services.moderators.getActiveStreamSession(broadcasterUserId)) {
        services.moderators.endStreamSession(broadcasterUserId);
      }
      const updatedLatestReport = services.moderators.listStreamReports(broadcasterUserId, 1)[0] ?? latestReport;
      const offlineMods = services.moderators.list({ broadcasterUserId, sortBy: 'score' });
      const moderatorsOnDuty = offlineMods.slice(0, 12).map((m) => ({
        id: m.id,
        kickUserId: m.kickUserId,
        username: m.username,
        displayName: m.displayName,
        avatarUrl: m.avatarUrl,
        status: m.status,
        minutesSinceLastActivity: m.minutesSinceLastActivity,
        currentStreamMessages: 0,
        currentStreamModActions: 0,
        currentStreamAttendedMinutes: 0,
        currentStreamAttendancePercent: 0,
      }));

      res.json({
        hasActiveChannel: true,
        channel: {
          broadcasterUserId,
          slug: String(channelRow.slug),
          channelName: String(channelRow.channel_name),
          streamTitle: channelRow.stream_title ? String(channelRow.stream_title) : null,
          categoryId: channelRow.category_id ? String(channelRow.category_id) : null,
          categoryName: channelRow.category_name ? String(channelRow.category_name) : null,
          isLive: false,
          viewerCount: 0,
          streamStartedAt: null,
          lastSyncedAt: channelRow.last_synced_at ? String(channelRow.last_synced_at) : null,
        },
        streamScope: 'NONE',
        streamStartedAt: null,
        streamDurationMinutes: 0,
        bucketMinutes: 5,
        metrics: {
          currentViewers: 0,
          peakViewers: 0,
          avgViewers: 0,
          uniqueChattersStream: 0,
          activeChatters10m: 0,
          totalMessagesStream: 0,
          messagesPerMinute: 0,
          activeModeratorsNow: 0,
          presentModeratorsStream: 0,
          totalTrackedModerators: offlineMods.length,
          interventionsStream: 0,
        },
        viewersSeries: [],
        chatActivitySeries: [],
        topChatters: [],
        moderatorsOnDuty,
        streamModes: allModes,
        activeMode,
        recentChat: [],
        latestReport: updatedLatestReport,
        stale,
        syncError,
      });
      return;
    }

    let activeSession = services.moderators.getActiveStreamSession(broadcasterUserId);
    if (!activeSession) {
      activeSession = services.moderators.startStreamSession({
        broadcasterUserId,
        channelSlug: String(channelRow.slug),
        streamTitle: channelRow.stream_title ? String(channelRow.stream_title) : null,
        categoryName: channelRow.category_name ? String(channelRow.category_name) : null,
        startedAt: channelRow.stream_started_at ? String(channelRow.stream_started_at) : undefined,
        source: 'sync',
      });
    }
    const targetSession = activeSession;
    const streamScope: 'LIVE_STREAM' = 'LIVE_STREAM';

    const nowMs = Date.now();
    const sessionStartMs = parseUtcMs(targetSession?.startedAt);
    const channelStartMs = parseUtcMs(channelRow.stream_started_at ? String(channelRow.stream_started_at) : null);

    let windowStartMs: number;
    if (Number.isFinite(channelStartMs) && Number.isFinite(sessionStartMs)) {
      windowStartMs = Math.min(channelStartMs, sessionStartMs);
    } else if (Number.isFinite(channelStartMs)) {
      windowStartMs = channelStartMs;
    } else if (Number.isFinite(sessionStartMs)) {
      windowStartMs = sessionStartMs;
    } else {
      windowStartMs = nowMs;
    }

    const windowEndMs = Math.max(windowStartMs + 60_000, nowMs);
    const windowStartIso = new Date(windowStartMs).toISOString();
    const streamDurationMs = Math.max(60_000, windowEndMs - windowStartMs);
    const streamDurationMinutes = Math.max(1, Math.round((streamDurationMs / 60_000) * 10) / 10);

    const moderators = services.moderators.list({ broadcasterUserId, sortBy: 'score' });
    const activeModeratorsNow = moderators.filter((m) => m.status === 'ACTIVE').length;
    const topModsSummary = services.moderators.getTopModeratorsForCurrentStream(broadcasterUserId, 20, nowMs);

    const windowStartFilterIso = new Date(windowStartMs - 1000).toISOString();
    const windowEndFilterIso = new Date(windowEndMs + 1000).toISOString();
    const tenMinAgoIso = new Date(Math.max(windowStartMs - 1000, nowMs - 10 * 60_000)).toISOString();
    const fiveMinAgoIso = new Date(Math.max(windowStartMs - 1000, nowMs - 5 * 60_000)).toISOString();

    const streamChatTotals = services.db
      .prepare(
        `SELECT COUNT(*) AS total_msgs,
                COUNT(DISTINCT sender_kick_id) AS unique_chatters
         FROM chat_messages
         WHERE broadcaster_user_id = ?
           AND replace(sent_at, ' ', 'T') >= ?
           AND replace(sent_at, ' ', 'T') <= ?`
      )
      .get(broadcasterUserId, windowStartFilterIso, windowEndFilterIso) as {
      total_msgs: number;
      unique_chatters: number;
    };

    const activeChatters10m = isLive
      ? (
          services.db
            .prepare(
              `SELECT COUNT(DISTINCT sender_kick_id) AS c
               FROM chat_messages
               WHERE broadcaster_user_id = ?
                 AND replace(sent_at, ' ', 'T') >= ?
                 AND replace(sent_at, ' ', 'T') <= ?`
            )
            .get(broadcasterUserId, tenMinAgoIso, windowEndFilterIso) as { c: number }
        ).c
      : 0;

    const messagesLast5m = isLive
      ? (
          services.db
            .prepare(
              `SELECT COUNT(*) AS c
               FROM chat_messages
               WHERE broadcaster_user_id = ?
                 AND replace(sent_at, ' ', 'T') >= ?
                 AND replace(sent_at, ' ', 'T') <= ?`
            )
            .get(broadcasterUserId, fiveMinAgoIso, windowEndFilterIso) as { c: number }
        ).c
      : 0;

    const messagesPerMinute = isLive ? Math.round((messagesLast5m / 5) * 10) / 10 : 0;

    const topChattersRows = services.db
      .prepare(
        `SELECT sender_kick_id,
                MAX(sender_username) AS sender_username,
                MAX(sender_color) AS sender_color,
                MAX(is_moderator) AS is_moderator,
                COUNT(*) AS messages_count
         FROM chat_messages
         WHERE broadcaster_user_id = ?
           AND replace(sent_at, ' ', 'T') >= ?
           AND replace(sent_at, ' ', 'T') <= ?
         GROUP BY sender_kick_id
         ORDER BY messages_count DESC
         LIMIT 6`
      )
      .all(broadcasterUserId, windowStartFilterIso, windowEndFilterIso) as Array<{
      sender_kick_id: string;
      sender_username: string;
      sender_color: string | null;
      is_moderator: number;
      messages_count: number;
    }>;

    const topChatters = topChattersRows.map((r) => ({
      senderKickId: r.sender_kick_id,
      senderUsername: r.sender_username,
      senderColor: r.sender_color,
      isModerator: Number(r.is_moderator) === 1,
      messagesCount: Number(r.messages_count),
    }));

    const allChannelMessages = services.db
      .prepare(
        `SELECT message_id, sender_kick_id, sender_username, sender_color, is_moderator, is_broadcaster, content, is_deleted, sent_at
         FROM chat_messages
         WHERE broadcaster_user_id = ?
         ORDER BY replace(sent_at, ' ', 'T') DESC, id DESC
         LIMIT 25`
      )
      .all(broadcasterUserId) as Array<{
      message_id: string;
      sender_kick_id: string;
      sender_username: string;
      sender_color: string | null;
      is_moderator: number;
      is_broadcaster: number;
      content: string;
      is_deleted: number;
      sent_at: string;
    }>;

    if (isLive) {
      try {
        const lastSample = services.db
          .prepare(
            'SELECT viewer_count, sampled_at FROM stream_telemetry_samples WHERE broadcaster_user_id = ? ORDER BY id DESC LIMIT 1'
          )
          .get(broadcasterUserId) as { viewer_count: number; sampled_at: string } | undefined;
        const lastSampleMs = parseUtcMs(lastSample?.sampled_at);
        if (
          !lastSample ||
          !Number.isFinite(lastSampleMs) ||
          nowMs - lastSampleMs >= 25_000 ||
          lastSample.viewer_count !== currentViewers
        ) {
          services.db
            .prepare(
              `INSERT INTO stream_telemetry_samples (
                 broadcaster_user_id, stream_session_id, viewer_count, active_chatters_10m, messages_per_minute, active_moderators, is_live, sampled_at
               ) VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
            )
            .run(
              broadcasterUserId,
              activeSession?.id ?? null,
              currentViewers,
              activeChatters10m,
              messagesPerMinute,
              activeModeratorsNow,
              new Date(nowMs).toISOString()
            );
        }
      } catch {

      }
    }

    const rawSamples = (
      targetSession
        ? services.db
            .prepare(
              `SELECT viewer_count, active_chatters_10m, messages_per_minute, active_moderators, is_live, sampled_at
               FROM stream_telemetry_samples
               WHERE broadcaster_user_id = ?
                 AND (
                   stream_session_id = ?
                   OR (replace(sampled_at, ' ', 'T') >= ? AND replace(sampled_at, ' ', 'T') <= ? AND is_live = 1)
                 )
               ORDER BY replace(sampled_at, ' ', 'T') ASC, id ASC`
            )
            .all(broadcasterUserId, targetSession.id, windowStartFilterIso, windowEndFilterIso)
        : services.db
            .prepare(
              `SELECT viewer_count, active_chatters_10m, messages_per_minute, active_moderators, is_live, sampled_at
               FROM stream_telemetry_samples
               WHERE broadcaster_user_id = ?
                 AND replace(sampled_at, ' ', 'T') >= ?
                 AND replace(sampled_at, ' ', 'T') <= ?
                 AND is_live = 1
               ORDER BY replace(sampled_at, ' ', 'T') ASC, id ASC`
            )
            .all(broadcasterUserId, windowStartFilterIso, windowEndFilterIso)
    ) as Array<{
      viewer_count: number;
      active_chatters_10m: number;
      messages_per_minute: number;
      active_moderators: number;
      is_live: number;
      sampled_at: string;
    }>;

    const validSamples = rawSamples
      .map((s) => {
        const ts = parseUtcMs(s.sampled_at);
        return {
          ts,
          iso: Number.isFinite(ts) ? new Date(ts).toISOString() : s.sampled_at,
          viewers: Math.max(0, Number(s.viewer_count || 0)),
          activeChatters: Math.max(0, Number(s.active_chatters_10m || 0)),
          messagesPerMinute: Math.max(0, Number(s.messages_per_minute || 0)),
          activeMods: Math.max(0, Number(s.active_moderators || 0)),
        };
      })
      .filter((s) => Number.isFinite(s.ts) && s.ts >= windowStartMs - 60_000 && s.ts <= windowEndMs + 5_000);

    const peakViewers = validSamples.reduce(
      (max, s) => Math.max(max, s.viewers),
      isLive ? currentViewers : 0
    );
    const avgViewers =
      validSamples.length > 0
        ? Math.round(validSamples.reduce((acc, s) => acc + s.viewers, 0) / validSamples.length)
        : currentViewers;

    const bucketMinutes = chooseAdaptiveBucketMinutes(streamDurationMinutes);
    const bucketMs = bucketMinutes * 60_000;

    let viewersSeries: Array<{
      timestamp: string;
      elapsedSeconds: number;
      elapsedMinutes: number;
      label: string;
      viewers: number;
      activeChatters: number;
      messagesPerMinute: number;
      activeMods: number;
    }>;

    if (validSamples.length <= 60) {
      viewersSeries = validSamples.map((s) => {
        const elapsedMs = Math.max(0, s.ts - windowStartMs);
        const elapsedSeconds = Math.round(elapsedMs / 1000);
        const elapsedMinutes = Math.round((elapsedMs / 60_000) * 10) / 10;
        return {
          timestamp: computeStreamAnchoredIso(windowStartMs, elapsedMs),
          elapsedSeconds,
          elapsedMinutes,
          label: formatElapsedStreamLabel(elapsedMs / 60_000),
          viewers: s.viewers,
          activeChatters: s.activeChatters,
          messagesPerMinute: s.messagesPerMinute,
          activeMods: s.activeMods,
        };
      });
    } else {
      const viewerBuckets = new Map<
        number,
        {
          sumViewers: number;
          maxViewers: number;
          sumChatters: number;
          sumMpm: number;
          maxMods: number;
          count: number;
        }
      >();
      for (const s of validSamples) {
        const elapsedMs = Math.max(0, s.ts - windowStartMs);
        const bucketIdx = Math.floor(elapsedMs / bucketMs);
        const cur = viewerBuckets.get(bucketIdx);
        if (cur) {
          cur.sumViewers += s.viewers;
          cur.maxViewers = Math.max(cur.maxViewers, s.viewers);
          cur.sumChatters += s.activeChatters;
          cur.sumMpm += s.messagesPerMinute;
          cur.maxMods = Math.max(cur.maxMods, s.activeMods);
          cur.count += 1;
        } else {
          viewerBuckets.set(bucketIdx, {
            sumViewers: s.viewers,
            maxViewers: s.viewers,
            sumChatters: s.activeChatters,
            sumMpm: s.messagesPerMinute,
            maxMods: s.activeMods,
            count: 1,
          });
        }
      }

      viewersSeries = Array.from(viewerBuckets.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([bucketIdx, agg]) => {
          const bucketElapsedMin = bucketIdx * bucketMinutes;
          const bucketElapsedMs = bucketElapsedMin * 60_000;
          return {
            timestamp: computeStreamAnchoredIso(windowStartMs, bucketElapsedMs),
            elapsedSeconds: bucketElapsedMin * 60,
            elapsedMinutes: bucketElapsedMin,
            label: formatElapsedStreamLabel(bucketElapsedMin),
            viewers: Math.round(agg.sumViewers / agg.count),
            activeChatters: Math.round(agg.sumChatters / agg.count),
            messagesPerMinute: Math.round((agg.sumMpm / agg.count) * 10) / 10,
            activeMods: agg.maxMods,
          };
        });

      const latestRaw = validSamples[validSamples.length - 1];
      const lastPoint = viewersSeries[viewersSeries.length - 1];
      if (latestRaw && lastPoint) {
        const latestElapsedMs = Math.max(0, latestRaw.ts - windowStartMs);
        lastPoint.timestamp = computeStreamAnchoredIso(windowStartMs, latestElapsedMs);
        lastPoint.elapsedSeconds = Math.round(latestElapsedMs / 1000);
        lastPoint.elapsedMinutes = Math.round((latestElapsedMs / 60_000) * 10) / 10;
        lastPoint.label = formatElapsedStreamLabel(latestElapsedMs / 60_000);
        lastPoint.viewers = latestRaw.viewers;
      }
    }

    const bucketSec = bucketMinutes * 60;
    const streamStartSec = Math.floor(windowStartMs / 1000);

    const sqlBucketRows = services.db
      .prepare(
        `SELECT MAX(0, (CAST(strftime('%s', replace(sent_at, ' ', 'T')) AS INTEGER) - CAST(? AS INTEGER)) / CAST(? AS INTEGER)) AS bucket_idx,
                COUNT(*) AS messages,
                COUNT(DISTINCT sender_kick_id) AS unique_chatters
         FROM chat_messages
         WHERE broadcaster_user_id = ?
           AND replace(sent_at, ' ', 'T') >= ?
           AND replace(sent_at, ' ', 'T') <= ?
         GROUP BY bucket_idx
         ORDER BY bucket_idx ASC`
      )
      .all(streamStartSec, bucketSec, broadcasterUserId, windowStartFilterIso, windowEndFilterIso) as Array<{
      bucket_idx: number | null;
      messages: number;
      unique_chatters: number;
    }>;

    const sqlBucketMap = new Map<number, { messages: number; uniqueChatters: number }>();
    for (const r of sqlBucketRows) {
      if (r.bucket_idx == null) continue;
      sqlBucketMap.set(Number(r.bucket_idx), {
        messages: Number(r.messages || 0),
        uniqueChatters: Number(r.unique_chatters || 0),
      });
    }

    const totalStreamBuckets = Math.max(1, Math.floor(streamDurationMs / bucketMs) + 1);
    const chatActivitySeries: Array<{
      bucketStart: string;
      elapsedSeconds: number;
      elapsedMinutes: number;
      label: string;
      messages: number;
      uniqueChatters: number;
    }> = [];

    for (let idx = 0; idx < totalStreamBuckets; idx += 1) {
      const elapsedMin = idx * bucketMinutes;
      const elapsedMs = idx * bucketMs;
      const hit = sqlBucketMap.get(idx);
      chatActivitySeries.push({
        bucketStart: computeStreamAnchoredIso(windowStartMs, elapsedMs),
        elapsedSeconds: elapsedMin * 60,
        elapsedMinutes: elapsedMin,
        label: formatElapsedStreamLabel(elapsedMin),
        messages: hit?.messages ?? 0,
        uniqueChatters: hit?.uniqueChatters ?? 0,
      });
    }

    const statusOrder: Record<string, number> = {
      ACTIVE: 0,
      INACTIVE: 1,
      NO_RECENT_ACTIVITY: 2,
      PRESENCE_UNKNOWN: 3,
    };

    const moderatorsOnDuty = [...moderators]
      .sort((a, b) => {
        const sDiff = (statusOrder[a.status] ?? 9) - (statusOrder[b.status] ?? 9);
        if (sDiff !== 0) return sDiff;
        const aStream = a.currentStreamMessages + a.currentStreamModActions;
        const bStream = b.currentStreamMessages + b.currentStreamModActions;
        if (bStream !== aStream) return bStream - aStream;
        return b.performanceScore - a.performanceScore;
      })
      .slice(0, 12)
      .map((m) => ({
        id: m.id,
        kickUserId: m.kickUserId,
        username: m.username,
        displayName: m.displayName,
        avatarUrl: m.avatarUrl,
        status: m.status,
        minutesSinceLastActivity: m.minutesSinceLastActivity,
        currentStreamMessages: m.currentStreamMessages,
        currentStreamModActions: m.currentStreamModActions,
        currentStreamAttendedMinutes: m.currentStreamAttendedMinutes,
        currentStreamAttendancePercent: m.currentStreamAttendancePercent,
      }));

    const recentChat = allChannelMessages
      .slice(0, 25)
      .reverse()
      .map((m) => ({
        messageId: m.message_id,
        broadcasterUserId,
        senderKickId: m.sender_kick_id,
        senderUsername: m.sender_username,
        senderColor: m.sender_color,
        isModerator: m.is_moderator === 1,
        isBroadcaster: m.is_broadcaster === 1,
        content: m.content,
        isDeleted: m.is_deleted === 1,
        source: 'webhook',
        sentAt: m.sent_at,
      }));

    res.json({
      hasActiveChannel: true,
      channel: {
        broadcasterUserId,
        slug: String(channelRow.slug),
        channelName: String(channelRow.channel_name),
        streamTitle: channelRow.stream_title ? String(channelRow.stream_title) : null,
        categoryId: channelRow.category_id ? String(channelRow.category_id) : null,
        categoryName: channelRow.category_name ? String(channelRow.category_name) : null,
        isLive,
        viewerCount: currentViewers,
        streamStartedAt: isLive
          ? (channelRow.stream_started_at ? String(channelRow.stream_started_at) : activeSession?.startedAt ?? null)
          : null,
        lastSyncedAt: channelRow.last_synced_at ? String(channelRow.last_synced_at) : null,
      },
      streamScope,
      streamStartedAt: windowStartIso,
      streamDurationMinutes,
      bucketMinutes,
      metrics: {
        currentViewers,
        peakViewers,
        avgViewers,
        uniqueChattersStream: Number(streamChatTotals.unique_chatters || 0),
        activeChatters10m,
        totalMessagesStream: Number(streamChatTotals.total_msgs || 0),
        messagesPerMinute,
        activeModeratorsNow,
        presentModeratorsStream: topModsSummary.activeModeratorsInStream,
        totalTrackedModerators: moderators.length,
        interventionsStream: topModsSummary.totalStreamInterventions,
      },
      viewersSeries,
      chatActivitySeries,
      topChatters,
      moderatorsOnDuty,
      streamModes: allModes,
      activeMode,
      recentChat,
      latestReport,
      stale,
      syncError,
    });
  });

  router.get('/reports', requirePermission('moderators:view'), (req, res) => {
    const activeTarget = getActiveBroadcaster(services);
    const broadcasterFilter =
      req.query.allChannels === 'true' ? undefined : activeTarget?.broadcasterUserId;
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const reports = services.moderators.listStreamReports(broadcasterFilter, limit);
    res.json({ reports, activeChannel: activeTarget });
  });

  router.get('/reports/latest', requirePermission('moderators:view'), (_req, res) => {
    const activeTarget = getActiveBroadcaster(services);
    const reports = services.moderators.listStreamReports(activeTarget?.broadcasterUserId, 1);
    res.json({ report: reports[0] ?? null, activeChannel: activeTarget });
  });

  router.get('/reports/:id/export', requirePermission('moderators:view'), (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid report ID', code: 'INVALID_ID' });
      return;
    }
    const format = String(req.query.format ?? 'csv').toLowerCase();
    const report = services.moderators.getStreamReportById(id);
    if (!report) {
      res.status(404).json({ error: 'Stream report not found', code: 'NOT_FOUND' });
      return;
    }

    if (format === 'txt' || format === 'text') {
      const rawScope = String(req.query.scope ?? 'full').toLowerCase();
      const scope = rawScope === 'stream' || rawScope === 'mods' ? rawScope : 'full';
      const lang = String(req.query.lang ?? 'ar').toLowerCase() === 'en' ? 'en' : 'ar';
      const exported = services.moderators.exportStreamReportText(id, { scope, lang });
      if (!exported) {
        res.status(404).json({ error: 'Stream report not found', code: 'NOT_FOUND' });
        return;
      }
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${exported.filename}"`);
      res.send(exported.text);
      return;
    }

    if (format === 'json') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="stream-report-${report.id}-${report.startedAt.slice(0, 10)}.json"`
      );
      res.send(JSON.stringify(report, null, 2));
      return;
    }

    const exported = services.moderators.exportStreamReportCsv(id);
    if (!exported) {
      res.status(404).json({ error: 'Stream report not found', code: 'NOT_FOUND' });
      return;
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${exported.filename}"`);
    res.send(exported.csv);
  });

  router.get('/reports/:id', requirePermission('moderators:view'), (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid report ID', code: 'INVALID_ID' });
      return;
    }
    const report = services.moderators.getStreamReportById(id);
    if (!report) {
      res.status(404).json({ error: 'Stream report not found', code: 'NOT_FOUND' });
      return;
    }
    res.json({ report });
  });

  router.delete('/reports/:id', requireCsrf(), requirePermission('moderators:manage'), (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid report ID', code: 'INVALID_ID' });
      return;
    }
    const deleted = services.moderators.deleteStreamReport(id);
    if (!deleted) {
      res.status(404).json({ error: 'Stream report not found', code: 'NOT_FOUND' });
      return;
    }
    services.audit.record({
      actorUserId: req.sessionContext!.user.id,
      actorUsername: req.sessionContext!.user.username,
      actorRole: req.sessionContext!.user.role,
      action: 'STREAM_REPORT_DELETED',
      resourceType: 'stream_report',
      resourceId: id,
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true });
  });

  router.get('/moderators', requirePermission('moderators:view'), (req, res) => {
    const activeTarget = getActiveBroadcaster(services);
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : undefined;
    const status = typeof req.query.status === 'string' ? (req.query.status as ModeratorActivityStatus | 'ALL') : 'ALL';
    const rawSort = typeof req.query.sortBy === 'string' ? req.query.sortBy : 'score';
    const sortBy = (['activity', 'score', 'attendance', 'actions'].includes(rawSort) ? rawSort : 'score') as
      | 'activity'
      | 'score'
      | 'attendance'
      | 'actions';
    const broadcasterFilter =
      req.query.allChannels === 'true' ? undefined : activeTarget?.broadcasterUserId;

    if (activeTarget && !activeTarget.isLive) {
      const staleSession = services.moderators.getActiveStreamSession(activeTarget.broadcasterUserId);
      if (staleSession && staleSession.source !== 'manual') {
        services.moderators.endStreamSession(activeTarget.broadcasterUserId);
      }
    }

    const moderators = services.moderators.list({
      broadcasterUserId: broadcasterFilter,
      search,
      status,
      sortBy,
    });

    const allChannelMods = services.moderators.list({
      broadcasterUserId: broadcasterFilter,
      sortBy: 'score',
    });

    const activeStreamSession = activeTarget
      ? services.moderators.getActiveStreamSession(activeTarget.broadcasterUserId)
      : null;
    const streamSessions = services.moderators.listStreamSessions(broadcasterFilter, 20);

    const presentInCurrentLive = activeStreamSession
      ? allChannelMods.filter((m) => (m.currentStreamAttendedMinutes ?? 0) > 0).length
      : 0;
    const totalAttendedMinutes = Math.round(
      allChannelMods.reduce((sum, m) => sum + m.totalAttendedMinutes, 0) * 10
    ) / 10;
    const avgAttendancePercent =
      allChannelMods.length > 0
        ? Math.round(allChannelMods.reduce((sum, m) => sum + m.avgAttendancePercent, 0) / allChannelMods.length)
        : 0;

    const teamSummary = {
      totalTracked: allChannelMods.length,
      activeNow: allChannelMods.filter((m) => m.status === 'ACTIVE').length,
      presentInCurrentLive,
      absentFromCurrentLive: activeStreamSession ? Math.max(0, allChannelMods.length - presentInCurrentLive) : 0,
      inactivityAlertsCount: allChannelMods.filter((m) => m.inactivityAlertActive).length,
      avgAttendancePercent,
      totalAttendedMinutes,
      totalStreamsRecorded: streamSessions.length,
    };

    res.json({
      moderators,
      thresholds: {
        activeMinutes: services.settings.getAll().moderatorActiveMinutes,
        inactiveAlertMinutes: services.settings.getAll().moderatorInactiveAlertMinutes,
      },
      activeChannel: activeTarget,
      activeStreamSession,
      streamSessions,
      teamSummary,
      webhookUrl: deriveWebhookUrl(req, services.config.appUrl),
      webhookDiagnostics: services.webhooks.getDiagnostics(),
      pusherDiagnostics: services.pusherChat.getDiagnostics(),
    });
  });

  router.get('/moderators/analytics', requirePermission('moderators:view'), (req, res) => {
    const activeTarget = getActiveBroadcaster(services);
    const rawRange = typeof req.query.range === 'string' ? req.query.range : '30d';
    const range = (['7d', '30d', 'all'].includes(rawRange) ? rawRange : '30d') as '7d' | '30d' | 'all';
    const broadcasterFilter =
      req.query.allChannels === 'true' ? undefined : activeTarget?.broadcasterUserId;

    const analytics = services.moderators.getAnalyticsSummary({
      broadcasterUserId: broadcasterFilter,
      range,
    });

    res.json({
      ...analytics,
      activeChannel: activeTarget,
    });
  });

  router.post('/moderators/stream-sessions/start', requireCsrf(), requirePermission('moderators:manage'), (req, res, next) => {
    try {
      const activeTarget = getActiveBroadcaster(services);
      if (!activeTarget) {
        res.status(400).json({ error: 'Select an active Target Channel first.', code: 'NO_TARGET_CHANNEL' });
        return;
      }
      const streamTitle =
        typeof req.body?.streamTitle === 'string' && req.body.streamTitle.trim()
          ? req.body.streamTitle.trim().slice(0, 180)
          : null;
      const categoryName =
        typeof req.body?.categoryName === 'string' && req.body.categoryName.trim()
          ? req.body.categoryName.trim().slice(0, 120)
          : null;

      const chMeta = services.db
        .prepare('SELECT stream_title, category_name FROM target_channels WHERE broadcaster_user_id = ? LIMIT 1')
        .get(activeTarget.broadcasterUserId) as { stream_title: string | null; category_name: string | null } | undefined;

      const session = services.moderators.startStreamSession({
        broadcasterUserId: activeTarget.broadcasterUserId,
        channelSlug: activeTarget.slug,
        streamTitle: streamTitle ?? chMeta?.stream_title ?? `${activeTarget.channelName} Live`,
        categoryName: categoryName ?? chMeta?.category_name ?? null,
        source: 'manual',
      });

      services.audit.record({
        actorUserId: req.sessionContext!.user.id,
        actorUsername: req.sessionContext!.user.username,
        actorRole: req.sessionContext!.user.role,
        action: 'STREAM_SESSION_STARTED',
        resourceType: 'stream_session',
        resourceId: session.id,
        details: { broadcasterUserId: activeTarget.broadcasterUserId, streamTitle: session.streamTitle },
        ipAddress: getClientIp(req),
      });

      res.status(201).json({ session });
    } catch (err) {
      next(err);
    }
  });

  router.post('/moderators/stream-sessions/end', requireCsrf(), requirePermission('moderators:manage'), (req, res, next) => {
    try {
      const activeTarget = getActiveBroadcaster(services);
      if (!activeTarget) {
        res.status(400).json({ error: 'Select an active Target Channel first.', code: 'NO_TARGET_CHANNEL' });
        return;
      }
      const session = services.moderators.endStreamSession(activeTarget.broadcasterUserId);
      if (!session) {
        res.status(404).json({ error: 'No active live stream session to end.', code: 'NO_ACTIVE_SESSION' });
        return;
      }

      services.audit.record({
        actorUserId: req.sessionContext!.user.id,
        actorUsername: req.sessionContext!.user.username,
        actorRole: req.sessionContext!.user.role,
        action: 'STREAM_SESSION_ENDED',
        resourceType: 'stream_session',
        resourceId: session.id,
        details: { broadcasterUserId: activeTarget.broadcasterUserId, durationMinutes: session.durationMinutes },
        ipAddress: getClientIp(req),
      });

      res.json({ session });
    } catch (err) {
      next(err);
    }
  });

  router.get('/moderators/stream-sessions/:sessionId/report', requirePermission('moderators:view'), (req, res) => {
    const sessionId = Number(req.params.sessionId);
    if (!Number.isInteger(sessionId)) {
      res.status(400).json({ error: 'Invalid stream session ID', code: 'INVALID_ID' });
      return;
    }
    const report = services.moderators.getStreamSessionReport(sessionId);
    if (!report) {
      res.status(404).json({ error: 'Stream session not found', code: 'NOT_FOUND' });
      return;
    }
    res.json({ report });
  });

  router.get('/moderators/attendance/export.csv', requirePermission('moderators:view'), (req, res) => {
    const activeTarget = getActiveBroadcaster(services);
    const moderators = services.moderators.list({
      broadcasterUserId: req.query.allChannels === 'true' ? undefined : activeTarget?.broadcasterUserId,
      sortBy: 'score',
    });

    const headers = [
      'rank',
      'username',
      'kick_user_id',
      'status',
      'performance_score',
      'current_live_minutes',
      'current_live_percent',
      'streams_attended',
      'total_streams',
      'avg_attendance_percent',
      'total_attended_minutes',
      'chat_messages',
      'moderation_actions',
      'last_activity_at',
    ];

    const csvLines = [
      headers.join(','),
      ...moderators.map((m) =>
        [
          m.rank,
          m.username,
          m.kickUserId,
          m.status,
          m.performanceScore,
          m.currentStreamAttendedMinutes ?? '',
          m.currentStreamAttendancePercent ?? '',
          m.streamsAttendedCount,
          m.totalStreamsCount,
          m.avgAttendancePercent,
          m.totalAttendedMinutes,
          m.chatMessageCount,
          m.moderationActionCount,
          m.lastActivityAt ?? '',
        ]
          .map(escapeCsvCell)
          .join(',')
      ),
    ];

    services.audit.record({
      actorUserId: req.sessionContext!.user.id,
      actorUsername: req.sessionContext!.user.username,
      actorRole: req.sessionContext!.user.role,
      action: 'MODERATOR_ATTENDANCE_EXPORTED',
      resourceType: 'moderators',
      details: { exportedRows: moderators.length },
      ipAddress: getClientIp(req),
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="mansourko-moderator-attendance-${Date.now()}.csv"`);
    res.send(`\uFEFF${csvLines.join('\r\n')}`);
  });

  router.get('/moderators/export', requirePermission('moderators:view'), (req, res) => {
    const activeTarget = getActiveBroadcaster(services);
    const broadcasterFilter =
      req.query.allChannels === 'true' ? undefined : activeTarget?.broadcasterUserId;
    const format = String(req.query.format ?? 'csv').toLowerCase();

    services.audit.record({
      actorUserId: req.sessionContext!.user.id,
      actorUsername: req.sessionContext!.user.username,
      actorRole: req.sessionContext!.user.role,
      action: 'MODERATORS_STATS_EXPORTED',
      resourceType: 'moderators',
      details: { format, scope: 'all' },
      ipAddress: getClientIp(req),
    });

    if (format === 'json') {
      const moderators = services.moderators.list({ broadcasterUserId: broadcasterFilter, sortBy: 'score' });
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="mansourko-moderators-stats-${new Date().toISOString().slice(0, 10)}.json"`
      );
      res.send(JSON.stringify({ exportedAt: new Date().toISOString(), count: moderators.length, moderators }, null, 2));
      return;
    }

    const csv = services.moderators.exportAllModeratorsCsv(broadcasterFilter);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="mansourko-moderators-stats-${new Date().toISOString().slice(0, 10)}.csv"`
    );
    res.send(csv);
  });

  router.post('/moderators', requireCsrf(), requirePermission('moderators:manage'), async (req, res, next) => {
    try {
      const body = upsertModeratorSchema.parse(req.body);
      const activeTarget = getActiveBroadcaster(services);
      if (!activeTarget) {
        res.status(400).json({ error: 'Select an active Target Channel first.', code: 'NO_TARGET_CHANNEL' });
        return;
      }

      const resolved = await resolveKickUserId(services, {
        userId: body.kickUserId,
        username: body.username,
      });

      const mod = services.moderators.upsertModerator({
        broadcasterUserId: activeTarget.broadcasterUserId,
        kickUserId: resolved.userId,
        username: resolved.username,
        displayName: body.displayName ?? null,
        notes: body.notes ?? null,
      });

      services.audit.record({
        actorUserId: req.sessionContext!.user.id,
        actorUsername: req.sessionContext!.user.username,
        actorRole: req.sessionContext!.user.role,
        action: 'MODERATOR_TRACKED',
        resourceType: 'moderator',
        resourceId: mod.id,
        details: { kickUserId: resolved.userId, username: resolved.username },
        ipAddress: getClientIp(req),
      });

      res.status(201).json({ moderator: mod });
    } catch (err) {
      next(err);
    }
  });

  router.get('/moderators/:id/profile', requirePermission('moderators:view'), (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid moderator ID', code: 'INVALID_ID' });
      return;
    }
    const days = req.query.days ? Number(req.query.days) : 14;
    const profile = services.moderators.getModeratorProfile(id, Number.isFinite(days) ? days : 14);
    if (!profile) {
      res.status(404).json({ error: 'Moderator not found', code: 'NOT_FOUND' });
      return;
    }
    res.json({ profile });
  });

  router.get('/moderators/:id/export', requirePermission('moderators:view'), (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid moderator ID', code: 'INVALID_ID' });
      return;
    }
    const format = String(req.query.format ?? 'csv').toLowerCase();
    const profile = services.moderators.getModeratorProfile(id);
    if (!profile) {
      res.status(404).json({ error: 'Moderator not found', code: 'NOT_FOUND' });
      return;
    }

    services.audit.record({
      actorUserId: req.sessionContext!.user.id,
      actorUsername: req.sessionContext!.user.username,
      actorRole: req.sessionContext!.user.role,
      action: 'MODERATOR_SINGLE_STATS_EXPORTED',
      resourceType: 'moderator',
      resourceId: id,
      details: { format, username: profile.moderator.username },
      ipAddress: getClientIp(req),
    });

    if (format === 'json') {
      const safeName = profile.moderator.username.replace(/[^a-zA-Z0-9_-]/g, '_');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="moderator-${safeName}-stats.json"`);
      res.send(JSON.stringify({ exportedAt: new Date().toISOString(), profile }, null, 2));
      return;
    }

    const exported = services.moderators.exportSingleModeratorCsv(id);
    if (!exported) {
      res.status(404).json({ error: 'Moderator not found', code: 'NOT_FOUND' });
      return;
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${exported.filename}"`);
    res.send(exported.csv);
  });

  router.get('/moderators/:id/activities', requirePermission('moderators:view'), (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid moderator ID', code: 'INVALID_ID' });
      return;
    }
    const activities = services.moderators.getActivityHistory(id, Number(req.query.limit) || 50);
    const attendanceHistory = services.moderators.getModeratorAttendanceHistory(id, 30);
    res.json({ activities, attendanceHistory });
  });

  router.delete('/moderators/:id', requireCsrf(), requirePermission('moderators:manage'), (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid moderator ID', code: 'INVALID_ID' });
      return;
    }
    const deleted = services.moderators.deleteModerator(id);
    if (!deleted) {
      res.status(404).json({ error: 'Moderator not found', code: 'NOT_FOUND' });
      return;
    }
    services.audit.record({
      actorUserId: req.sessionContext!.user.id,
      actorUsername: req.sessionContext!.user.username,
      actorRole: req.sessionContext!.user.role,
      action: 'MODERATOR_REMOVED',
      resourceType: 'moderator',
      resourceId: id,
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true });
  });

  router.get('/moderation-logs', requirePermission('logs:view'), (req, res) => {
    const { whereClause, values } = buildModerationLogFilters(req.query as Record<string, unknown>);
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 25));
    const offset = (page - 1) * pageSize;

    const total = (
      services.db.prepare(`SELECT COUNT(*) AS count FROM moderation_events ${whereClause}`).get(...values) as {
        count: number;
      }
    ).count;

    const items = services.db
      .prepare(
        `SELECT id, event_id, broadcaster_user_id, channel_slug, moderator_kick_id, moderator_username,
                target_kick_id, target_username, action_type, reason, duration_minutes, result, source, occurred_at
         FROM moderation_events
         ${whereClause}
         ORDER BY occurred_at DESC, id DESC
         LIMIT ? OFFSET ?`
      )
      .all(...values, pageSize, offset);

    res.json({
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
      items,
      webhookUrl: deriveWebhookUrl(req, services.config.appUrl),
      webhookDiagnostics: services.webhooks.getDiagnostics(),
      pusherDiagnostics: services.pusherChat.getDiagnostics(),
    });
  });

  router.get('/moderation-logs/export.csv', requirePermission('logs:export'), (req, res) => {
    const { whereClause, values } = buildModerationLogFilters(req.query as Record<string, unknown>);
    const rows = services.db
      .prepare(
        `SELECT id, event_id, broadcaster_user_id, channel_slug, moderator_kick_id, moderator_username,
                target_kick_id, target_username, action_type, reason, duration_minutes, result, source, occurred_at
         FROM moderation_events
         ${whereClause}
         ORDER BY occurred_at DESC, id DESC
         LIMIT 5000`
      )
      .all(...values) as Array<Record<string, unknown>>;

    const headers = [
      'id',
      'event_id',
      'broadcaster_user_id',
      'channel_slug',
      'moderator_kick_id',
      'moderator_username',
      'target_kick_id',
      'target_username',
      'action_type',
      'reason',
      'duration_minutes',
      'result',
      'source',
      'occurred_at',
    ];

    const csvLines = [
      headers.join(','),
      ...rows.map((r) => headers.map((h) => escapeCsvCell(r[h])).join(',')),
    ];

    services.audit.record({
      actorUserId: req.sessionContext!.user.id,
      actorUsername: req.sessionContext!.user.username,
      actorRole: req.sessionContext!.user.role,
      action: 'MODERATION_LOGS_EXPORTED',
      resourceType: 'moderation_events',
      details: { exportedRows: rows.length },
      ipAddress: getClientIp(req),
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="mansourko-moderation-logs-${Date.now()}.csv"`);

    res.send(`\uFEFF${csvLines.join('\r\n')}`);
  });

  router.get('/moderation-logs/:id', requirePermission('logs:view'), (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid event ID', code: 'INVALID_ID' });
      return;
    }
    const row = services.db.prepare('SELECT * FROM moderation_events WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Moderation event not found', code: 'NOT_FOUND' });
      return;
    }
    res.json({
      event: {
        ...row,
        rawPayload: row.raw_payload_json ? safeJsonParse(String(row.raw_payload_json)) : null,
      },
    });
  });

  router.get('/chat/messages', requirePermission('chat:view'), (req, res) => {
    const activeTarget = getActiveBroadcaster(services);
    const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 100));
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

    const conditions: string[] = [];
    const values: unknown[] = [];

    if (activeTarget) {
      conditions.push('broadcaster_user_id = ?');
      values.push(activeTarget.broadcasterUserId);
    }
    if (search) {
      conditions.push('(sender_username LIKE ? OR content LIKE ?)');
      values.push(`%${search}%`, `%${search}%`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = services.db
      .prepare(
        `SELECT id, message_id, broadcaster_user_id, sender_kick_id, sender_username, sender_color,
                is_moderator, is_broadcaster, badges_json, content, is_deleted, deleted_by, deleted_at, source, sent_at
         FROM chat_messages
         ${whereClause}
         ORDER BY sent_at DESC, id DESC
         LIMIT ?`
      )
      .all(...values, limit) as Array<Record<string, unknown>>;

    const kickConn = services.kickOAuth.getConnectionStatus();
    res.json({
      activeChannel: activeTarget,
      kickConnected: kickConn.connected,
      connectedKickUsername: kickConn.account?.kickUsername ?? null,
      webhookUrl: deriveWebhookUrl(req, services.config.appUrl),
      webhookDiagnostics: services.webhooks.getDiagnostics(),
      pusherDiagnostics: services.pusherChat.getDiagnostics(),
      messages: rows.reverse().map((r) => ({
        id: Number(r.id),
        messageId: String(r.message_id),
        broadcasterUserId: String(r.broadcaster_user_id),
        senderKickId: String(r.sender_kick_id),
        senderUsername: String(r.sender_username),
        senderColor: r.sender_color ? String(r.sender_color) : null,
        isModerator: Number(r.is_moderator) === 1,
        isBroadcaster: Number(r.is_broadcaster) === 1,
        badges: r.badges_json ? safeJsonParse(String(r.badges_json)) : [],
        content: String(r.content),
        isDeleted: Number(r.is_deleted) === 1,
        deletedBy: r.deleted_by ? String(r.deleted_by) : null,
        deletedAt: r.deleted_at ? String(r.deleted_at) : null,
        source: String(r.source),
        sentAt: String(r.sent_at),
      })),
    });
  });

  router.post('/chat/send', requireCsrf(), requirePermission('chat:send'), async (req, res, next) => {
    try {
      const body = sendChatSchema.parse(req.body);
      const target = getActiveBroadcaster(services);
      if (!target) {
        res.status(400).json({ error: 'Select a Target Channel before sending chat messages.', code: 'NO_TARGET_CHANNEL' });
        return;
      }

      const result = await services.kickApi.sendChatMessage({
        broadcasterUserId: target.broadcasterUserId,
        content: body.content,
        replyToMessageId: body.replyToMessageId,
      });

      const kickConn = services.kickOAuth.getConnectionStatus();
      const messageId = result.messageId || `api-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const sentAt = new Date().toISOString();
      const senderId = kickConn.account?.kickUserId ?? String(req.sessionContext!.user.id);
      const senderName = kickConn.account?.kickUsername ?? req.sessionContext!.user.username;

      services.db
        .prepare(
          `INSERT OR IGNORE INTO chat_messages (
             message_id, broadcaster_user_id, sender_kick_id, sender_username,
             is_moderator, is_broadcaster, badges_json, content, source, sent_at
           ) VALUES (?, ?, ?, ?, 1, 0, '[{"type":"moderator"}]', ?, 'dashboard', ?)`
        )
        .run(messageId, target.broadcasterUserId, senderId, senderName, body.content, sentAt);

      const messagePayload = {
        messageId,
        broadcasterUserId: target.broadcasterUserId,
        senderKickId: senderId,
        senderUsername: senderName,
        senderColor: '#22C55E',
        isModerator: true,
        isBroadcaster: false,
        badges: [{ type: 'moderator' }],
        content: body.content,
        isDeleted: false,
        source: 'dashboard',
        sentAt,
      };

      services.realtime.emit('chat:message', messagePayload);
      if (kickConn.account) {
        services.moderators.recordObservedActivity({
          broadcasterUserId: target.broadcasterUserId,
          kickUserId: kickConn.account.kickUserId,
          username: kickConn.account.kickUsername,
          activityType: 'CHAT_MESSAGE',
          summary: body.content.slice(0, 140),
          occurredAt: sentAt,
        });
      }

      services.audit.record({
        actorUserId: req.sessionContext!.user.id,
        actorUsername: req.sessionContext!.user.username,
        actorRole: req.sessionContext!.user.role,
        action: 'CHAT_MESSAGE_SENT',
        resourceType: 'chat_message',
        resourceId: messageId,
        details: {
          broadcasterUserId: target.broadcasterUserId,
          channelSlug: target.slug,
          replyToMessageId: body.replyToMessageId ?? null,
        },
        ipAddress: getClientIp(req),
      });

      res.status(201).json({ ok: true, message: messagePayload, targetChannel: target });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/chat/messages/:messageId', requireCsrf(), requirePermission('chat:delete'), async (req, res, next) => {
    const messageId = String(req.params.messageId);
    const target = getActiveBroadcaster(services);
    const actor = req.sessionContext!.user;
    const kickConn = services.kickOAuth.getConnectionStatus();

    try {
      await services.kickApi.deleteChatMessage(messageId);
      const nowIso = new Date().toISOString();

      services.db
        .prepare('UPDATE chat_messages SET is_deleted = 1, deleted_by = ?, deleted_at = ? WHERE message_id = ?')
        .run(actor.username, nowIso, messageId);

      const msgRow = services.db
        .prepare('SELECT sender_kick_id, sender_username, broadcaster_user_id FROM chat_messages WHERE message_id = ?')
        .get(messageId) as { sender_kick_id: string; sender_username: string; broadcaster_user_id: string } | undefined;

      const broadcasterId = msgRow?.broadcaster_user_id ?? target?.broadcasterUserId ?? '';
      const eventId = `delete-${messageId}-${Date.now()}`;

      services.db
        .prepare(
          `INSERT INTO moderation_events (
             event_id, broadcaster_user_id, channel_slug, moderator_kick_id, moderator_username,
             target_kick_id, target_username, action_type, reason, result, source, occurred_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, 'DELETE_MESSAGE', ?, 'SUCCESS', 'dashboard', ?)`
        )
        .run(
          eventId,
          broadcasterId,
          target?.slug ?? null,
          kickConn.account?.kickUserId ?? null,
          kickConn.account?.kickUsername ?? actor.username,
          msgRow?.sender_kick_id ?? null,
          msgRow?.sender_username ?? null,
          `Message ID: ${messageId}`,
          nowIso
        );

      if (broadcasterId && kickConn.account) {
        services.moderators.recordObservedActivity({
          broadcasterUserId: broadcasterId,
          kickUserId: kickConn.account.kickUserId,
          username: kickConn.account.kickUsername,
          activityType: 'DELETE_MESSAGE',
          summary: `Deleted message ${messageId}`,
          occurredAt: nowIso,
          sourceEventId: eventId,
        });
      }

      services.realtime.emit('chat:deleted', { messageId, deletedBy: actor.username, deletedAt: nowIso });
      services.realtime.emit('moderation:event', {
        eventId,
        broadcasterUserId: broadcasterId,
        actionType: 'DELETE_MESSAGE',
        moderatorUsername: kickConn.account?.kickUsername ?? actor.username,
        targetUsername: msgRow?.sender_username ?? null,
        result: 'SUCCESS',
        source: 'dashboard',
        occurredAt: nowIso,
      });

      res.json({ ok: true, messageId });
    } catch (err) {
      next(err);
    }
  });

  router.post('/moderation/ban', requireCsrf(), async (req, res, next) => {
    try {
      const body = banOrTimeoutSchema.parse(req.body);
      const actor = req.sessionContext!.user;
      const requiredPerm = body.durationMinutes ? 'moderation:timeout' : 'moderation:ban';
      if (actor.role !== 'OWNER' && !actor.permissions.includes(requiredPerm)) {
        res.status(403).json({
          error: 'Insufficient permissions',
          code: 'FORBIDDEN',
          missingPermissions: [requiredPerm],
        });
        return;
      }

      const target = getActiveBroadcaster(services);
      if (!target) {
        res.status(400).json({ error: 'Select a Target Channel before moderating users.', code: 'NO_TARGET_CHANNEL' });
        return;
      }

      const resolvedTarget = await resolveKickUserId(services, {
        userId: body.targetUserId,
        username: body.targetUsername,
      });

      const kickConn = services.kickOAuth.getConnectionStatus();
      const actionType = body.durationMinutes ? 'TIMEOUT' : 'BAN';
      const nowIso = new Date().toISOString();
      const eventId = `mod-${actionType.toLowerCase()}-${resolvedTarget.userId}-${Date.now()}`;

      try {
        await services.kickApi.banOrTimeoutUser({
          broadcasterUserId: target.broadcasterUserId,
          targetUserId: resolvedTarget.userId,
          durationMinutes: body.durationMinutes,
          reason: body.reason,
        });

        services.db
          .prepare(
            `INSERT INTO moderation_events (
               event_id, broadcaster_user_id, channel_slug, moderator_kick_id, moderator_username,
               target_kick_id, target_username, action_type, reason, duration_minutes, result, source, occurred_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SUCCESS', 'dashboard', ?)`
          )
          .run(
            eventId,
            target.broadcasterUserId,
            target.slug,
            kickConn.account?.kickUserId ?? null,
            kickConn.account?.kickUsername ?? actor.username,
            resolvedTarget.userId,
            resolvedTarget.username,
            actionType,
            body.reason ?? null,
            body.durationMinutes ?? null,
            nowIso
          );

        if (kickConn.account) {
          services.moderators.recordObservedActivity({
            broadcasterUserId: target.broadcasterUserId,
            kickUserId: kickConn.account.kickUserId,
            username: kickConn.account.kickUsername,
            activityType: actionType,
            summary: `${actionType} on ${resolvedTarget.username}`,
            occurredAt: nowIso,
            sourceEventId: eventId,
          });
        }

        services.audit.record({
          actorUserId: actor.id,
          actorUsername: actor.username,
          actorRole: actor.role,
          action: `MODERATION_${actionType}`,
          resourceType: 'kick_user',
          resourceId: resolvedTarget.userId,
          details: {
            broadcasterUserId: target.broadcasterUserId,
            targetUsername: resolvedTarget.username,
            durationMinutes: body.durationMinutes,
            reason: body.reason,
          },
          ipAddress: getClientIp(req),
        });

        services.realtime.emit('moderation:event', {
          eventId,
          broadcasterUserId: target.broadcasterUserId,
          channelSlug: target.slug,
          moderatorUsername: kickConn.account?.kickUsername ?? actor.username,
          targetUsername: resolvedTarget.username,
          actionType,
          reason: body.reason ?? null,
          durationMinutes: body.durationMinutes ?? null,
          result: 'SUCCESS',
          source: 'dashboard',
          occurredAt: nowIso,
        });

        res.json({ ok: true, actionType, eventId, targetUserId: resolvedTarget.userId, targetUsername: resolvedTarget.username });
      } catch (apiErr) {
        services.db
          .prepare(
            `INSERT INTO moderation_events (
               event_id, broadcaster_user_id, channel_slug, moderator_kick_id, moderator_username,
               target_kick_id, target_username, action_type, reason, duration_minutes, result, source, raw_payload_json, occurred_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'FAILED', 'dashboard', ?, ?)`
          )
          .run(
            eventId,
            target.broadcasterUserId,
            target.slug,
            kickConn.account?.kickUserId ?? null,
            kickConn.account?.kickUsername ?? actor.username,
            resolvedTarget.userId,
            resolvedTarget.username,
            actionType,
            body.reason ?? null,
            body.durationMinutes ?? null,
            JSON.stringify({ error: apiErr instanceof Error ? apiErr.message : 'Kick API failed' }),
            nowIso
          );
        throw apiErr;
      }
    } catch (err) {
      next(err);
    }
  });

  router.post('/moderation/unban', requireCsrf(), requirePermission('moderation:unban'), async (req, res, next) => {
    try {
      const body = unbanSchema.parse(req.body);
      const target = getActiveBroadcaster(services);
      if (!target) {
        res.status(400).json({ error: 'Select a Target Channel first.', code: 'NO_TARGET_CHANNEL' });
        return;
      }

      const resolvedTarget = await resolveKickUserId(services, {
        userId: body.targetUserId,
        username: body.targetUsername,
      });

      const actor = req.sessionContext!.user;
      const kickConn = services.kickOAuth.getConnectionStatus();
      const nowIso = new Date().toISOString();
      const eventId = `mod-unban-${resolvedTarget.userId}-${Date.now()}`;

      await services.kickApi.unbanUser({
        broadcasterUserId: target.broadcasterUserId,
        targetUserId: resolvedTarget.userId,
      });

      services.db
        .prepare(
          `INSERT INTO moderation_events (
             event_id, broadcaster_user_id, channel_slug, moderator_kick_id, moderator_username,
             target_kick_id, target_username, action_type, result, source, occurred_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, 'UNBAN', 'SUCCESS', 'dashboard', ?)`
        )
        .run(
          eventId,
          target.broadcasterUserId,
          target.slug,
          kickConn.account?.kickUserId ?? null,
          kickConn.account?.kickUsername ?? actor.username,
          resolvedTarget.userId,
          resolvedTarget.username,
          nowIso
        );

      if (kickConn.account) {
        services.moderators.recordObservedActivity({
          broadcasterUserId: target.broadcasterUserId,
          kickUserId: kickConn.account.kickUserId,
          username: kickConn.account.kickUsername,
          activityType: 'UNBAN',
          summary: `Unbanned ${resolvedTarget.username}`,
          occurredAt: nowIso,
          sourceEventId: eventId,
        });
      }

      services.realtime.emit('moderation:event', {
        eventId,
        broadcasterUserId: target.broadcasterUserId,
        actionType: 'UNBAN',
        moderatorUsername: kickConn.account?.kickUsername ?? actor.username,
        targetUsername: resolvedTarget.username,
        result: 'SUCCESS',
        source: 'dashboard',
        occurredAt: nowIso,
      });

      res.json({ ok: true, eventId, targetUserId: resolvedTarget.userId, targetUsername: resolvedTarget.username });
    } catch (err) {
      next(err);
    }
  });

  router.get('/automod', requirePermission('chat:view'), (req, res) => {
    const logLimit = Number(req.query.limit) || 60;
    const kickStatus = services.kickOAuth.getConnectionStatus();
    const grantedScopes = kickStatus.account?.scopes ?? [];
    res.json({
      config: services.autoMod.getConfig(),
      wordRules: services.autoMod.listWordRules(),
      logs: services.autoMod.listLogs(logLimit),
      stats: services.autoMod.getStats(),
      activeChannel: getActiveBroadcaster(services),
      webhookUrl: deriveWebhookUrl(req, services.config.appUrl),
      webhookDiagnostics: services.webhooks.getDiagnostics(),
      pusherDiagnostics: services.pusherChat.getDiagnostics(),
      kickReadiness: {
        connected: kickStatus.connected,
        kickUsername: kickStatus.account?.kickUsername ?? null,
        isExpired: kickStatus.account?.isExpired ?? false,
        hasDeleteMessageScope: grantedScopes.includes('moderation:chat_message:manage'),
        hasBanScope: grantedScopes.includes('moderation:ban'),
        hasChatWriteScope: grantedScopes.includes('chat:write'),
      },
    });
  });

  router.patch('/automod/config', requireCsrf(), requirePermission('moderation:ban'), (req, res, next) => {
    try {
      const body = autoModConfigPatchSchema.parse(req.body);
      const updated = services.autoMod.updateConfig(body as Partial<import('../services/autoModService.ts').AutoModConfig>);
      services.audit.record({
        actorUserId: req.sessionContext!.user.id,
        actorUsername: req.sessionContext!.user.username,
        actorRole: req.sessionContext!.user.role,
        action: 'AUTOMOD_CONFIG_UPDATED',
        resourceType: 'automod',
        details: { enabled: updated.enabled },
        ipAddress: getClientIp(req),
      });
      res.json({ config: updated, stats: services.autoMod.getStats() });
    } catch (err) {
      next(err);
    }
  });

  router.post('/automod/words', requireCsrf(), requirePermission('moderation:ban'), (req, res, next) => {
    try {
      const body = autoModWordRuleCreateSchema.parse(req.body);
      let rule;
      try {
        rule = services.autoMod.createWordRule(body, req.sessionContext!.user.id);
      } catch (e) {
        res.status(400).json({
          error: e instanceof Error ? `Invalid regex pattern: ${e.message}` : 'Invalid rule pattern',
          code: 'INVALID_PATTERN',
        });
        return;
      }

      services.audit.record({
        actorUserId: req.sessionContext!.user.id,
        actorUsername: req.sessionContext!.user.username,
        actorRole: req.sessionContext!.user.role,
        action: 'AUTOMOD_WORD_ADDED',
        resourceType: 'automod_word_rule',
        resourceId: rule.id,
        details: { pattern: rule.pattern, matchMode: rule.matchMode, action: rule.action, durationMinutes: rule.durationMinutes },
        ipAddress: getClientIp(req),
      });
      res.status(201).json({ rule, stats: services.autoMod.getStats() });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/automod/words/:id', requireCsrf(), requirePermission('moderation:ban'), (req, res, next) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) {
        res.status(400).json({ error: 'Invalid word rule ID', code: 'INVALID_ID' });
        return;
      }
      const body = autoModWordRulePatchSchema.parse(req.body);
      let updated;
      try {
        updated = services.autoMod.updateWordRule(id, body);
      } catch (e) {
        res.status(400).json({
          error: e instanceof Error ? `Invalid regex pattern: ${e.message}` : 'Invalid rule pattern',
          code: 'INVALID_PATTERN',
        });
        return;
      }
      if (!updated) {
        res.status(404).json({ error: 'AutoMod word rule not found', code: 'NOT_FOUND' });
        return;
      }
      services.audit.record({
        actorUserId: req.sessionContext!.user.id,
        actorUsername: req.sessionContext!.user.username,
        actorRole: req.sessionContext!.user.role,
        action: 'AUTOMOD_WORD_UPDATED',
        resourceType: 'automod_word_rule',
        resourceId: updated.id,
        details: { pattern: updated.pattern, action: updated.action, isEnabled: updated.isEnabled },
        ipAddress: getClientIp(req),
      });
      res.json({ rule: updated, stats: services.autoMod.getStats() });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/automod/words/:id', requireCsrf(), requirePermission('moderation:ban'), (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid word rule ID', code: 'INVALID_ID' });
      return;
    }
    const deleted = services.autoMod.deleteWordRule(id);
    if (!deleted) {
      res.status(404).json({ error: 'AutoMod word rule not found', code: 'NOT_FOUND' });
      return;
    }
    services.audit.record({
      actorUserId: req.sessionContext!.user.id,
      actorUsername: req.sessionContext!.user.username,
      actorRole: req.sessionContext!.user.role,
      action: 'AUTOMOD_WORD_DELETED',
      resourceType: 'automod_word_rule',
      resourceId: id,
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true, stats: services.autoMod.getStats() });
  });

  router.post('/automod/words/bulk', requireCsrf(), requirePermission('moderation:ban'), (req, res, next) => {
    try {
      const body = autoModBulkCreateSchema.parse(req.body);
      let result;
      try {
        result = services.autoMod.bulkCreateWordRules(body, req.sessionContext!.user.id);
      } catch (e) {
        res.status(400).json({
          error: e instanceof Error ? `Invalid pattern: ${e.message}` : 'Invalid rule pattern',
          code: 'INVALID_PATTERN',
        });
        return;
      }

      services.audit.record({
        actorUserId: req.sessionContext!.user.id,
        actorUsername: req.sessionContext!.user.username,
        actorRole: req.sessionContext!.user.role,
        action: 'AUTOMOD_WORDS_BULK_ADDED',
        resourceType: 'automod_word_rule',
        details: { ruleKind: body.ruleKind, addedCount: result.added.length, skipped: result.skipped, action: body.action },
        ipAddress: getClientIp(req),
      });

      res.status(201).json({
        added: result.added,
        addedCount: result.added.length,
        skipped: result.skipped,
        stats: services.autoMod.getStats(),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/automod/starter-pack', requireCsrf(), requirePermission('moderation:ban'), (req, res, next) => {
    try {
      const body = autoModStarterPackSchema.parse(req.body ?? {});
      const result = services.autoMod.importStarterPack(body, req.sessionContext!.user.id);

      services.audit.record({
        actorUserId: req.sessionContext!.user.id,
        actorUsername: req.sessionContext!.user.username,
        actorRole: req.sessionContext!.user.role,
        action: 'AUTOMOD_STARTER_PACK_IMPORTED',
        resourceType: 'automod_word_rule',
        details: { ...result, action: body.action, durationMinutes: body.durationMinutes },
        ipAddress: getClientIp(req),
      });

      res.status(201).json({
        ...result,
        wordRules: services.autoMod.listWordRules(),
        stats: services.autoMod.getStats(),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/automod/test', requireCsrf(), requirePermission('chat:view'), (req, res, next) => {
    try {
      const body = autoModTestSchema.parse(req.body);
      const active = getActiveBroadcaster(services);
      const diag = services.autoMod.evaluateMessageWithDiagnostics(
        {
          broadcasterUserId: active?.broadcasterUserId ?? 'test',
          senderKickId: 'test-viewer',
          content: body.content,
          isBroadcaster: false,
          isModerator: false,
          badges: [],
        },
        { dryRun: true, ignoreMasterSwitch: true }
      );
      res.json({
        matched: Boolean(diag.match),
        match: diag.match,
        matchedToken: diag.match?.matchedToken ?? null,
        tokens: diag.tokens,
        masterEnabled: services.autoMod.getConfig().enabled,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/stream-modes', requirePermission('modes:view'), (_req, res) => {
    res.json({
      modes: services.streamModes.listModes(),
      activeMode: services.streamModes.getActiveMode(),
      history: services.streamModes.listHistory(30),
      pinSupport: OFFICIAL_KICK_UNSUPPORTED_CAPABILITIES.pin_messages,
    });
  });

  router.post('/stream-modes', requireCsrf(), requirePermission('modes:manage'), (req, res, next) => {
    try {
      const body = streamModeSchema.parse(req.body);
      const mode = services.streamModes.createMode(body, req.sessionContext!.user, getClientIp(req));
      res.status(201).json({ mode });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/stream-modes/:id', requireCsrf(), requirePermission('modes:manage'), (req, res, next) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) {
        res.status(400).json({ error: 'Invalid mode ID', code: 'INVALID_ID' });
        return;
      }
      const body = streamModeSchema.partial().parse(req.body);
      const updated = services.streamModes.updateMode(id, body, req.sessionContext!.user, getClientIp(req));
      if (!updated) {
        res.status(404).json({ error: 'Stream mode not found', code: 'NOT_FOUND' });
        return;
      }
      res.json({ mode: updated });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/stream-modes/:id', requireCsrf(), requirePermission('modes:manage'), (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid mode ID', code: 'INVALID_ID' });
      return;
    }
    const deleted = services.streamModes.deleteMode(id, req.sessionContext!.user, getClientIp(req));
    if (!deleted) {
      res.status(404).json({ error: 'Stream mode not found', code: 'NOT_FOUND' });
      return;
    }
    res.json({ ok: true });
  });

  router.post('/stream-modes/:id/activate', requireCsrf(), requirePermission('modes:activate'), async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) {
        res.status(400).json({ error: 'Invalid mode ID', code: 'INVALID_ID' });
        return;
      }
      const activeMode = await services.streamModes.activateMode(id, req.sessionContext!.user, getClientIp(req));
      res.json({ activeMode });
    } catch (err) {
      next(err);
    }
  });

  router.post('/stream-modes/active/end', requireCsrf(), requirePermission('modes:activate'), (req, res) => {
    const ended = services.streamModes.endActiveMode(req.sessionContext!.user, getClientIp(req));
    if (!ended) {
      res.status(404).json({ error: 'No active stream mode to end', code: 'NO_ACTIVE_MODE' });
      return;
    }
    res.json({ ended });
  });

  router.get('/categories', requirePermission('categories:view'), async (req, res, next) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      const cursor = typeof req.query.cursor === 'string' ? req.query.cursor.trim() : undefined;
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));
      const source = typeof req.query.source === 'string' ? req.query.source : 'auto';
      const kickStatus = services.kickOAuth.getConnectionStatus();
      const kickApiReady = kickStatus.connected || kickStatus.oauthConfigured;
      const cachedCount = (
        services.db.prepare('SELECT COUNT(*) AS count FROM category_cache').get() as { count: number }
      ).count;

      if (source === 'cache') {
        const cached = queryCachedCategories(services, q, limit);
        res.json({
          categories: cached,
          nextCursor: null,
          fromCache: true,
          cachedCount,
          kickApiReady,
        });
        return;
      }

      if (source === 'live' || cursor || (q && kickApiReady)) {
        const live = await services.kickApi.searchCategories(q, cursor, limit);
        cacheCategories(services, live.categories);
        const updatedCount = (
          services.db.prepare('SELECT COUNT(*) AS count FROM category_cache').get() as { count: number }
        ).count;
        res.json({
          categories: live.categories,
          nextCursor: live.nextCursor,
          apiVersion: live.apiVersion,
          fromCache: false,
          cachedCount: updatedCount,
          kickApiReady,
        });
        return;
      }

      const ttlMin = services.settings.getAll().categoryCacheTtlMinutes;
      const freshCached = queryFreshCachedCategories(services, q, ttlMin, limit);
      if (freshCached.length > 0) {
        res.json({
          categories: freshCached,
          nextCursor: null,
          fromCache: true,
          cachedCount,
          kickApiReady,
        });
        return;
      }

      if (!kickApiReady) {
        const staleCached = queryCachedCategories(services, q, limit);
        res.json({
          categories: staleCached,
          nextCursor: null,
          fromCache: true,
          cachedCount,
          kickApiReady: false,
        });
        return;
      }

      const live = await services.kickApi.searchCategories(q, cursor, limit);
      cacheCategories(services, live.categories);
      const updatedCount = (
        services.db.prepare('SELECT COUNT(*) AS count FROM category_cache').get() as { count: number }
      ).count;
      res.json({
        categories: live.categories,
        nextCursor: live.nextCursor,
        apiVersion: live.apiVersion,
        fromCache: false,
        cachedCount: updatedCount,
        kickApiReady: true,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/categories/sync', requireCsrf(), requirePermission('categories:sync'), async (req, res, next) => {
    try {
      const pages = Math.min(3, Math.max(1, Number(req.body?.pages) || 2));
      let cursor: string | undefined;
      let totalSynced = 0;
      const collected: Array<{
        categoryId: string;
        name: string;
        thumbnailUrl: string | null;
        tags: string[];
        viewerCount: number | null;
      }> = [];

      for (let i = 0; i < pages; i++) {
        const batch = await services.kickApi.searchCategories('', cursor, 50);
        if (batch.categories.length === 0) break;
        cacheCategories(services, batch.categories);
        collected.push(...batch.categories);
        totalSynced += batch.categories.length;
        if (!batch.nextCursor) break;
        cursor = batch.nextCursor;
      }

      services.audit.record({
        actorUserId: req.sessionContext!.user.id,
        actorUsername: req.sessionContext!.user.username,
        actorRole: req.sessionContext!.user.role,
        action: 'CATEGORIES_SYNCED',
        resourceType: 'category_cache',
        details: { syncedCount: totalSynced },
        ipAddress: getClientIp(req),
      });

      res.json({
        ok: true,
        syncedCount: totalSynced,
        nextCursor: cursor ?? null,
        categories: collected,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/categories/:id', requirePermission('categories:view'), async (req, res, next) => {
    try {
      const id = String(req.params.id).trim();
      if (!id) {
        res.status(400).json({ error: 'Category ID is required', code: 'INVALID_ID' });
        return;
      }

      const category = await services.kickApi.getCategoryById(id);
      if (!category) {
        res.status(404).json({ error: 'Category not found in Kick API', code: 'CATEGORY_NOT_FOUND' });
        return;
      }

      cacheCategories(services, [category]);
      res.json({ category });
    } catch (err) {
      next(err);
    }
  });

  router.get('/capabilities', requirePermission('dashboard:view'), (_req, res) => {
    res.json({
      capabilities: OFFICIAL_KICK_UNSUPPORTED_CAPABILITIES,
    });
  });

  router.get('/settings', requirePermission('settings:view'), (_req, res) => {
    res.json({
      settings: services.settings.getAll(),
      environmentDiagnostics: {
        nodeEnv: services.config.nodeEnv,
        port: services.config.port,
        dataDirConfigured: Boolean(services.config.dataDir),
        kickClientIdConfigured: Boolean(services.config.kickClientId),
        kickClientSecretConfigured: Boolean(services.config.kickClientSecret),
        kickRedirectUri: services.kickOAuth.getResolvedRedirectUri(),
        encryptionKeyConfigured: services.config.encryptionKeyConfigured,
        sessionTtlHours: services.config.sessionTtlHours,
      },
    });
  });

  router.patch('/settings', requireCsrf(), requirePermission('settings:manage'), (req, res, next) => {
    try {
      const body = settingsPatchSchema.parse(req.body);
      const current = services.settings.getAll();
      const nextActive = body.moderatorActiveMinutes ?? current.moderatorActiveMinutes;
      const nextInactive = body.moderatorInactiveAlertMinutes ?? current.moderatorInactiveAlertMinutes;
      if (nextInactive <= nextActive) {
        res.status(400).json({
          error: 'Inactivity alert threshold must be greater than the active window threshold.',
          code: 'INVALID_THRESHOLDS',
        });
        return;
      }

      const updated = services.settings.update(body, req.sessionContext!.user.id);
      services.audit.record({
        actorUserId: req.sessionContext!.user.id,
        actorUsername: req.sessionContext!.user.username,
        actorRole: req.sessionContext!.user.role,
        action: 'SETTINGS_UPDATED',
        resourceType: 'settings',
        details: body,
        ipAddress: getClientIp(req),
      });
      res.json({ settings: updated });
    } catch (err) {
      next(err);
    }
  });

  router.get('/storage/stats', requirePermission('settings:view'), (_req, res) => {
    res.json({
      storage: services.moderators.getStorageStats(services.config.dbPath),
    });
  });

  router.post('/storage/cleanup', requireCsrf(), requirePermission('settings:manage'), (req, res, next) => {
    try {
      const cleanup = services.moderators.cleanupStorage({
        purgeChatMessages: true,
        pruneOldWebhooks: true,
        pruneOldTelemetry: true,
        vacuum: true,
      });

      services.audit.record({
        actorUserId: req.sessionContext!.user.id,
        actorUsername: req.sessionContext!.user.username,
        actorRole: req.sessionContext!.user.role,
        action: 'STORAGE_CLEANED',
        resourceType: 'storage',
        details: cleanup,
        ipAddress: getClientIp(req),
      });

      if (cleanup.deletedChatMessages > 0) {
        services.realtime.emit('chat:cleared', {
          reason: 'MANUAL_CLEANUP',
          deletedChatMessages: cleanup.deletedChatMessages,
        });
      }

      res.json({
        ok: true,
        cleanup,
        storage: services.moderators.getStorageStats(services.config.dbPath),
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/storage/housekeeping/preview', requireRole('OWNER'), (req, res) => {
    const retentionDays = req.query.retentionDays ? Number(req.query.retentionDays) : 30;
    const resolvedDays = Number.isFinite(retentionDays) ? retentionDays : 30;
    res.json({
      preview: services.moderators.getHousekeepingPreview(resolvedDays),
      storage: services.moderators.getStorageStats(services.config.dbPath),
    });
  });

  router.post('/storage/housekeeping', requireCsrf(), requireRole('OWNER'), (req, res, next) => {
    try {
      const rawDays = (req.body as { retentionDays?: unknown } | undefined)?.retentionDays;
      const retentionDays =
        rawDays != null && Number.isFinite(Number(rawDays)) ? Number(rawDays) : 30;

      const result = services.moderators.runHousekeeping(retentionDays, services.config.dbPath);

      services.audit.record({
        actorUserId: req.sessionContext!.user.id,
        actorUsername: req.sessionContext!.user.username,
        actorRole: req.sessionContext!.user.role,
        action: 'HOUSEKEEPING_EXECUTED',
        resourceType: 'storage',
        details: {
          retentionDays: result.retentionDays,
          totalDeletedRows: result.totalDeletedRows,
          bytesReclaimed: result.bytesReclaimed,
          vacuumed: result.vacuumed,
          breakdown: result.breakdown,
        },
        ipAddress: getClientIp(req),
      });

      res.json({
        ok: true,
        result,
        preview: services.moderators.getHousekeepingPreview(result.retentionDays),
        storage: services.moderators.getStorageStats(services.config.dbPath),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/storage/reset-test-data', requireCsrf(), requirePermission('settings:manage'), (req, res, next) => {
    try {
      const reset = services.moderators.resetTestDataKeepModerators();

      services.audit.record({
        actorUserId: req.sessionContext!.user.id,
        actorUsername: req.sessionContext!.user.username,
        actorRole: req.sessionContext!.user.role,
        action: 'TEST_DATA_RESET_KEEP_MODS',
        resourceType: 'storage',
        details: reset,
        ipAddress: getClientIp(req),
      });

      services.realtime.emit('chat:cleared', {
        reason: 'TEST_DATA_RESET',
        deletedChatMessages: reset.deletedChatMessages,
      });

      res.json({
        ok: true,
        reset,
        storage: services.moderators.getStorageStats(services.config.dbPath),
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/audit-logs', requirePermission('audit:view'), (req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : undefined;
    const action = typeof req.query.action === 'string' ? req.query.action.trim() : undefined;
    const actor = typeof req.query.actor === 'string' ? req.query.actor.trim() : undefined;
    const limit = Number(req.query.limit) || 50;
    const offset = Number(req.query.offset) || 0;

    res.json(services.audit.list({ search, action, actor, limit, offset }));
  });

  return router;
}

function buildModerationLogFilters(query: Record<string, unknown>) {
  const conditions: string[] = [];
  const values: unknown[] = [];

  if (typeof query.search === 'string' && query.search.trim()) {
    const like = `%${query.search.trim()}%`;
    conditions.push('(moderator_username LIKE ? OR target_username LIKE ? OR reason LIKE ? OR event_id LIKE ?)');
    values.push(like, like, like, like);
  }
  if (typeof query.actionType === 'string' && query.actionType.trim() && query.actionType !== 'ALL') {
    conditions.push('action_type = ?');
    values.push(query.actionType.trim());
  }
  if (typeof query.result === 'string' && query.result.trim() && query.result !== 'ALL') {
    conditions.push('result = ?');
    values.push(query.result.trim());
  }
  if (typeof query.source === 'string' && query.source.trim() && query.source !== 'ALL') {
    conditions.push('source = ?');
    values.push(query.source.trim());
  }
  if (typeof query.dateFrom === 'string' && query.dateFrom.trim()) {
    conditions.push("replace(occurred_at, ' ', 'T') >= ?");
    values.push(query.dateFrom.trim());
  }
  if (typeof query.dateTo === 'string' && query.dateTo.trim()) {
    conditions.push("replace(occurred_at, ' ', 'T') <= ?");
    values.push(`${query.dateTo.trim()}T23:59:59.999Z`);
  }

  return {
    whereClause: conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '',
    values,
  };
}

function queryCachedCategories(services: AppServices, q: string, limit = 100) {
  const rows = q
    ? (services.db
        .prepare(
          `SELECT category_id, name, thumbnail_url, tags_json, viewer_count, cached_at
           FROM category_cache
           WHERE name LIKE ? OR category_id = ?
           ORDER BY COALESCE(viewer_count, 0) DESC, name ASC
           LIMIT ?`
        )
        .all(`%${q}%`, q, limit) as Array<Record<string, unknown>>)
    : (services.db
        .prepare(
          `SELECT category_id, name, thumbnail_url, tags_json, viewer_count, cached_at
           FROM category_cache
           ORDER BY COALESCE(viewer_count, 0) DESC, name ASC
           LIMIT ?`
        )
        .all(limit) as Array<Record<string, unknown>>);

  return rows.map(mapCachedCategoryRow);
}

function queryFreshCachedCategories(services: AppServices, q: string, ttlMinutes: number, limit = 100) {
  const modifier = `-${Math.max(1, ttlMinutes)} minutes`;
  const rows = q
    ? (services.db
        .prepare(
          `SELECT category_id, name, thumbnail_url, tags_json, viewer_count, cached_at
           FROM category_cache
           WHERE cached_at >= datetime('now', ?) AND (name LIKE ? OR category_id = ?)
           ORDER BY COALESCE(viewer_count, 0) DESC, name ASC
           LIMIT ?`
        )
        .all(modifier, `%${q}%`, q, limit) as Array<Record<string, unknown>>)
    : (services.db
        .prepare(
          `SELECT category_id, name, thumbnail_url, tags_json, viewer_count, cached_at
           FROM category_cache
           WHERE cached_at >= datetime('now', ?)
           ORDER BY COALESCE(viewer_count, 0) DESC, name ASC
           LIMIT ?`
        )
        .all(modifier, limit) as Array<Record<string, unknown>>);

  return rows.map(mapCachedCategoryRow);
}

function mapCachedCategoryRow(r: Record<string, unknown>) {
  return {
    categoryId: String(r.category_id),
    name: String(r.name),
    thumbnailUrl: r.thumbnail_url ? String(r.thumbnail_url) : null,
    tags: r.tags_json ? (safeJsonParse(String(r.tags_json)) as string[]) : [],
    viewerCount: r.viewer_count != null ? Number(r.viewer_count) : null,
    cachedAt: String(r.cached_at),
  };
}

function cacheCategories(
  services: AppServices,
  categories: Array<{
    categoryId: string;
    name: string;
    thumbnailUrl: string | null;
    tags: string[];
    viewerCount?: number | null;
  }>
) {
  if (categories.length === 0) return;
  const stmt = services.db.prepare(
    `INSERT INTO category_cache (category_id, name, thumbnail_url, tags_json, viewer_count, cached_at)
     VALUES (?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(category_id) DO UPDATE SET
       name = excluded.name,
       thumbnail_url = excluded.thumbnail_url,
       tags_json = excluded.tags_json,
       viewer_count = COALESCE(excluded.viewer_count, category_cache.viewer_count),
       cached_at = datetime('now')`
  );
  const tx = services.db.transaction(() => {
    for (const c of categories) {
      stmt.run(c.categoryId, c.name, c.thumbnailUrl, JSON.stringify(c.tags), c.viewerCount ?? null);
    }
  });
  tx();
}

function safeJsonParse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}
