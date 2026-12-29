import { Router } from 'express';
import { z } from 'zod';
import type { AppServices } from './context.ts';
import { getClientIp, requireAuth, requireCsrf, requirePermission } from '../middleware/security.ts';
import { parseUtcMs, toOptionalCanonicalUtcIso } from '../utils/time.ts';

const selectChannelSchema = z.object({
  broadcasterUserId: z.string().trim().min(1),
  slug: z.string().trim().min(1),
  channelName: z.string().trim().min(1),
  streamTitle: z.string().nullable().optional(),
  categoryId: z.string().nullable().optional(),
  categoryName: z.string().nullable().optional(),
  isLive: z.boolean().optional().default(false),
  viewerCount: z.number().int().nullable().optional(),
  streamStartedAt: z.string().nullable().optional(),
  bannerPicture: z.string().nullable().optional(),
});

const updateMetadataSchema = z.object({
  categoryId: z.string().trim().min(1).optional(),
  categoryName: z.string().trim().min(1).max(160).optional(),
  streamTitle: z.string().trim().min(1).max(140).optional(),
});

const setChatroomSchema = z.object({
  chatroomId: z.string().trim().regex(/^\d+$/, 'Chatroom ID must be a positive number'),
  kickChannelId: z.string().trim().regex(/^\d+$/).optional(),
});

const LIVE_STATUS_CACHE_TTL_MS = 15_000;

const CORE_WEBHOOK_EVENTS = [
  { name: 'chat.message.sent', version: 1 },
  { name: 'moderation.banned', version: 1 },
  { name: 'livestream.status.updated', version: 1 },
  { name: 'livestream.metadata.updated', version: 1 },
];

function deriveOrigin(req: import('express').Request): string {
  const proto = (req.headers['x-forwarded-proto'] as string)?.split(',')[0]?.trim() || req.protocol;
  const host = (req.headers['x-forwarded-host'] as string)?.split(',')[0]?.trim() || req.get('host');
  return `${proto}://${host}`;
}

export function createTargetChannelRouter(services: AppServices): Router {
  const router = Router();
  router.use(requireAuth());

  const liveStatusCache = new Map<string, { fetchedAt: number }>();

  const resolveActiveSessionStartedAt = (broadcasterUserId: string): string | null => {
    const row = services.db
      .prepare("SELECT started_at FROM stream_sessions WHERE broadcaster_user_id = ? AND status = 'LIVE' ORDER BY id DESC LIMIT 1")
      .get(broadcasterUserId) as { started_at: string } | undefined;
    return row?.started_at ?? null;
  };

  const fetchAndPersistLiveStatus = async (currentRow: Record<string, unknown>) => {
    const broadcasterUserId = String(currentRow.broadcaster_user_id);
    const channels = await services.kickApi.searchChannels({ broadcasterUserId });
    const fresh = channels[0];
    if (!fresh) {
      return null;
    }

    let resolvedTitle = fresh.streamTitle;
    let resolvedCategoryId = fresh.categoryId;
    let resolvedCategoryName = fresh.categoryName;
    let resolvedViewerCount = fresh.viewerCount;
    let resolvedStartedAt = toOptionalCanonicalUtcIso(fresh.streamStartedAt);

    if (fresh.isLive && !resolvedStartedAt) {
      try {
        const livestream = await services.kickApi.getLivestream(broadcasterUserId);
        if (livestream) {
          resolvedStartedAt = toOptionalCanonicalUtcIso(livestream.startedAt) ?? resolvedStartedAt;
          if (livestream.streamTitle) resolvedTitle = livestream.streamTitle;
          if (livestream.viewerCount != null) resolvedViewerCount = livestream.viewerCount;
          if (livestream.categoryId) resolvedCategoryId = livestream.categoryId;
          if (livestream.categoryName) resolvedCategoryName = livestream.categoryName;
        }
      } catch {

      }
    }

    if (fresh.isLive && !resolvedStartedAt) {
      resolvedStartedAt =
        toOptionalCanonicalUtcIso(currentRow.stream_started_at != null ? String(currentRow.stream_started_at) : null) ??
        toOptionalCanonicalUtcIso(resolveActiveSessionStartedAt(broadcasterUserId)) ??
        new Date().toISOString();
    } else if (!fresh.isLive) {
      resolvedStartedAt = null;
    }

    services.db
      .prepare(
        `UPDATE target_channels
         SET slug = ?, channel_name = ?, stream_title = ?, category_id = ?, category_name = ?,
             is_live = ?, viewer_count = ?, stream_started_at = ?, banner_picture = ?,
             last_synced_at = datetime('now'), updated_at = datetime('now')
         WHERE broadcaster_user_id = ?`
      )
      .run(
        fresh.slug,
        fresh.channelName,
        resolvedTitle,
        resolvedCategoryId,
        resolvedCategoryName,
        fresh.isLive ? 1 : 0,
        fresh.isLive ? (resolvedViewerCount ?? 0) : 0,
        resolvedStartedAt,
        fresh.bannerPicture,
        broadcasterUserId
      );

    let activeSessionId: number | null = null;
    if (fresh.isLive) {
      const sess = services.moderators.startStreamSession({
        broadcasterUserId,
        channelSlug: fresh.slug,
        streamTitle: resolvedTitle,
        categoryName: resolvedCategoryName,
        startedAt: resolvedStartedAt ?? undefined,
        source: 'sync',
      });
      activeSessionId = sess.id;
    } else {
      services.moderators.endStreamSession(broadcasterUserId);
    }

    if (fresh.isLive) {
      try {
        const nowMs = Date.now();
        const effectiveViewers = resolvedViewerCount ?? 0;
        const lastSample = services.db
          .prepare(
            'SELECT viewer_count, sampled_at FROM stream_telemetry_samples WHERE broadcaster_user_id = ? ORDER BY id DESC LIMIT 1'
          )
          .get(broadcasterUserId) as { viewer_count: number; sampled_at: string } | undefined;

        const lastMs = parseUtcMs(lastSample?.sampled_at);
        const shouldInsert =
          !lastSample ||
          !Number.isFinite(lastMs) ||
          nowMs - lastMs >= 25_000 ||
          lastSample.viewer_count !== effectiveViewers;

        if (shouldInsert) {
          const cutoff10mIso = new Date(nowMs - 10 * 60_000).toISOString();
          const cutoff5mIso = new Date(nowMs - 5 * 60_000).toISOString();
          const chatters10m = (
            services.db
              .prepare(
                "SELECT COUNT(DISTINCT sender_kick_id) AS c FROM chat_messages WHERE broadcaster_user_id = ? AND replace(sent_at, ' ', 'T') >= ?"
              )
              .get(broadcasterUserId, cutoff10mIso) as { c: number }
          ).c;
          const msgs5m = (
            services.db
              .prepare(
                "SELECT COUNT(*) AS c FROM chat_messages WHERE broadcaster_user_id = ? AND replace(sent_at, ' ', 'T') >= ?"
              )
              .get(broadcasterUserId, cutoff5mIso) as { c: number }
          ).c;
          const activeMods = services.moderators
            .list({ broadcasterUserId })
            .filter((m) => m.status === 'ACTIVE').length;

          services.db
            .prepare(
              `INSERT INTO stream_telemetry_samples (
                 broadcaster_user_id, stream_session_id, viewer_count, active_chatters_10m, messages_per_minute, active_moderators, is_live, sampled_at
               ) VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
            )
            .run(
              broadcasterUserId,
              activeSessionId,
              effectiveViewers,
              chatters10m,
              Math.round((msgs5m / 5) * 10) / 10,
              activeMods,
              new Date(nowMs).toISOString()
            );
        }
      } catch {

      }
    }

    liveStatusCache.set(broadcasterUserId, { fetchedAt: Date.now() });

    const updatedRow = services.db
      .prepare('SELECT * FROM target_channels WHERE broadcaster_user_id = ?')
      .get(broadcasterUserId) as Record<string, unknown>;

    return mapChannelRow(updatedRow, resolveActiveSessionStartedAt(broadcasterUserId));
  };

  router.get('/', requirePermission('channel:view'), (req, res) => {
    const active = services.db
      .prepare('SELECT * FROM target_channels WHERE is_active = 1 LIMIT 1')
      .get() as Record<string, unknown> | undefined;

    const saved = services.db
      .prepare('SELECT * FROM target_channels ORDER BY is_active DESC, updated_at DESC LIMIT 20')
      .all() as Array<Record<string, unknown>>;

    const kickStatus = services.kickOAuth.getConnectionStatus();
    const granted = kickStatus.account?.scopes ?? [];
    const base = services.config.appUrl || deriveOrigin(req);

    const isBroadcasterOwner = Boolean(
      active &&
        kickStatus.connected &&
        kickStatus.account?.kickUserId &&
        String(active.broadcaster_user_id) === String(kickStatus.account.kickUserId)
    );

    res.json({
      activeChannel: active
        ? mapChannelRow(active, resolveActiveSessionStartedAt(String(active.broadcaster_user_id)))
        : null,
      savedChannels: saved.map((row) => mapChannelRow(row)),
      webhookUrl: `${base}/webhooks/kick`,
      webhookDiagnostics: services.webhooks.getDiagnostics(),
      pusherDiagnostics: services.pusherChat.getDiagnostics(),
      permissionReadiness: {
        kickConnected: kickStatus.connected,
        connectedKickUsername: kickStatus.account?.kickUsername ?? null,
        connectedKickUserId: kickStatus.account?.kickUserId ?? null,
        isBroadcasterOwner,
        canReadChannel: granted.includes('channel:read'),
        canWriteChannel: granted.includes('channel:write'),
        canWriteChat: granted.includes('chat:write'),
        canDeleteMessages: granted.includes('moderation:chat_message:manage'),
        canBanOrTimeout: granted.includes('moderation:ban'),
        canSubscribeWebhooks: granted.includes('events:subscribe'),
      },
    });
  });

  router.get('/live-status', requirePermission('channel:view'), async (req, res) => {
    const current = services.db
      .prepare('SELECT * FROM target_channels WHERE is_active = 1 LIMIT 1')
      .get() as Record<string, unknown> | undefined;

    if (!current) {
      res.json({
        hasActiveChannel: false,
        status: null,
        cached: false,
        stale: false,
        syncedAt: null,
      });
      return;
    }

    const broadcasterUserId = String(current.broadcaster_user_id);
    const force = req.query.force === '1' || req.query.force === 'true';
    const cacheEntry = liveStatusCache.get(broadcasterUserId);
    const now = Date.now();

    if (!force && cacheEntry && now - cacheEntry.fetchedAt < LIVE_STATUS_CACHE_TTL_MS) {
      const mapped = mapChannelRow(current, resolveActiveSessionStartedAt(broadcasterUserId));
      res.json({
        hasActiveChannel: true,
        status: mapped,
        cached: true,
        stale: false,
        syncedAt: new Date(cacheEntry.fetchedAt).toISOString(),
      });
      return;
    }

    try {
      const prevLive = Number(current.is_live) === 1;
      const prevTitle = current.stream_title != null ? String(current.stream_title) : null;
      const prevViewers = current.viewer_count != null ? Number(current.viewer_count) : null;

      const updated = await fetchAndPersistLiveStatus(current);
      if (!updated) {
        const fallback = mapChannelRow(current, resolveActiveSessionStartedAt(broadcasterUserId));
        res.json({
          hasActiveChannel: true,
          status: fallback,
          cached: false,
          stale: true,
          error: 'Target channel was not returned by Kick API.',
          syncedAt: fallback.lastSyncedAt,
        });
        return;
      }

      if (
        updated.isLive !== prevLive ||
        updated.streamTitle !== prevTitle ||
        updated.viewerCount !== prevViewers
      ) {
        services.realtime.emit('target_channel:updated', updated);
      }

      res.json({
        hasActiveChannel: true,
        status: updated,
        cached: false,
        stale: false,
        syncedAt: new Date().toISOString(),
      });
    } catch (err) {
      const fallback = mapChannelRow(current, resolveActiveSessionStartedAt(broadcasterUserId));
      res.json({
        hasActiveChannel: true,
        status: fallback,
        cached: false,
        stale: true,
        error: err instanceof Error ? err.message : 'Unable to fetch live status from Kick API',
        syncedAt: fallback.lastSyncedAt,
      });
    }
  });

  router.get('/search', requirePermission('channel:view'), async (req, res, next) => {
    try {
      const slug = typeof req.query.slug === 'string' ? req.query.slug.trim() : '';
      const broadcasterUserId = typeof req.query.broadcasterUserId === 'string' ? req.query.broadcasterUserId.trim() : '';
      if (!slug && !broadcasterUserId) {
        res.status(400).json({ error: 'Provide a channel slug or broadcaster user ID to search.', code: 'QUERY_REQUIRED' });
        return;
      }

      const channels = await services.kickApi.searchChannels({
        slug: slug || undefined,
        broadcasterUserId: broadcasterUserId || undefined,
      });

      res.json({ channels });
    } catch (err) {
      next(err);
    }
  });

  router.post('/select', requireCsrf(), requirePermission('channel:select'), async (req, res, next) => {
    try {
      const body = selectChannelSchema.parse(req.body);
      const actor = req.sessionContext!.user;

      const effectiveStartedAt = body.isLive ? (body.streamStartedAt ?? new Date().toISOString()) : null;

      const tx = services.db.transaction(() => {
        services.db.prepare('UPDATE target_channels SET is_active = 0').run();
        services.db
          .prepare(
            `INSERT INTO target_channels (
               broadcaster_user_id, slug, channel_name, stream_title, category_id, category_name,
               is_live, viewer_count, stream_started_at, banner_picture, is_active, selected_by, last_synced_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, datetime('now'), datetime('now'))
             ON CONFLICT(broadcaster_user_id) DO UPDATE SET
               slug = excluded.slug,
               channel_name = excluded.channel_name,
               stream_title = excluded.stream_title,
               category_id = excluded.category_id,
               category_name = excluded.category_name,
               is_live = excluded.is_live,
               viewer_count = excluded.viewer_count,
               stream_started_at = CASE WHEN excluded.is_live = 1 THEN COALESCE(excluded.stream_started_at, target_channels.stream_started_at) ELSE NULL END,
               banner_picture = excluded.banner_picture,
               is_active = 1,
               selected_by = excluded.selected_by,
               last_synced_at = datetime('now'),
               updated_at = datetime('now')`
          )
          .run(
            body.broadcasterUserId,
            body.slug,
            body.channelName,
            body.streamTitle ?? null,
            body.categoryId ?? null,
            body.categoryName ?? null,
            body.isLive ? 1 : 0,
            body.viewerCount ?? null,
            effectiveStartedAt,
            body.bannerPicture ?? null,
            actor.id
          );
      });
      tx();

      liveStatusCache.delete(body.broadcasterUserId);

      const active = services.db
        .prepare('SELECT * FROM target_channels WHERE is_active = 1 LIMIT 1')
        .get() as Record<string, unknown>;
      const mapped = mapChannelRow(active, resolveActiveSessionStartedAt(body.broadcasterUserId));

      const kickStatus = services.kickOAuth.getConnectionStatus();
      if (kickStatus.connected && kickStatus.account) {
        services.moderators.upsertModerator({
          broadcasterUserId: mapped.broadcasterUserId,
          kickUserId: kickStatus.account.kickUserId,
          username: kickStatus.account.kickUsername,
          avatarUrl: kickStatus.account.profilePicture,
        });
      }

      if (mapped.isLive) {
        services.moderators.startStreamSession({
          broadcasterUserId: mapped.broadcasterUserId,
          channelSlug: mapped.slug,
          streamTitle: mapped.streamTitle,
          categoryName: mapped.categoryName,
          startedAt: mapped.streamStartedAt ?? undefined,
          source: 'sync',
        });
      }

      const base = services.config.appUrl || deriveOrigin(req);
      const webhookSync: {
        attempted: boolean;
        subscribedCount: number;
        errors: string[];
        webhookUrl: string;
      } = {
        attempted: false,
        subscribedCount: 0,
        errors: [],
        webhookUrl: `${base}/webhooks/kick`,
      };

      if (kickStatus.connected && kickStatus.account?.scopes.includes('events:subscribe')) {
        webhookSync.attempted = true;
        try {
          const { subscriptions, eventErrors } = await services.kickApi.createEventSubscriptions({
            broadcasterUserId: mapped.broadcasterUserId,
            events: CORE_WEBHOOK_EVENTS,
          });
          webhookSync.subscribedCount = subscriptions.filter((s) => !s.error).length;
          webhookSync.errors = eventErrors.map((e) => `${e.name}: ${e.error}`);
        } catch (subErr) {
          webhookSync.errors = [subErr instanceof Error ? subErr.message : 'Auto webhook subscription failed'];
        }
      }

      let pusherDiagnostics = services.pusherChat.getDiagnostics();
      if (services.config.nodeEnv !== 'test') {
        try {
          pusherDiagnostics = await services.pusherChat.syncActiveChannel(true);
        } catch {

        }
      }

      services.audit.record({
        actorUserId: actor.id,
        actorUsername: actor.username,
        actorRole: actor.role,
        action: 'TARGET_CHANNEL_SELECTED',
        resourceType: 'target_channel',
        resourceId: mapped.broadcasterUserId,
        details: { slug: mapped.slug, channelName: mapped.channelName, webhookSync, pusherState: pusherDiagnostics.state },
        ipAddress: getClientIp(req),
      });

      services.realtime.emit('target_channel:updated', mapped);
      res.json({ activeChannel: mapped, webhookSync, pusherDiagnostics });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/metadata', requireCsrf(), requirePermission('modes:activate'), async (req, res, next) => {
    try {
      const body = updateMetadataSchema.parse(req.body ?? {});
      if (!body.categoryId && !body.streamTitle) {
        res.status(400).json({ error: 'Provide a categoryId or streamTitle to update.', code: 'EMPTY_UPDATE' });
        return;
      }

      const current = services.db
        .prepare('SELECT * FROM target_channels WHERE is_active = 1 LIMIT 1')
        .get() as Record<string, unknown> | undefined;

      if (!current) {
        res.status(400).json({ error: 'Select an active Target Channel first.', code: 'NO_TARGET_CHANNEL' });
        return;
      }

      const broadcasterUserId = String(current.broadcaster_user_id);

      await services.kickApi.updateChannelMetadata({
        broadcasterUserId,
        categoryId: body.categoryId,
        streamTitle: body.streamTitle,
      });

      let resolvedCategoryName = body.categoryName ?? null;
      if (body.categoryId && !resolvedCategoryName) {
        const cached = services.db
          .prepare('SELECT name FROM category_cache WHERE category_id = ? LIMIT 1')
          .get(body.categoryId) as { name: string } | undefined;
        resolvedCategoryName = cached?.name ?? null;
      }

      services.db
        .prepare(
          `UPDATE target_channels
           SET category_id = COALESCE(?, category_id),
               category_name = COALESCE(?, category_name),
               stream_title = COALESCE(?, stream_title),
               updated_at = datetime('now')
           WHERE broadcaster_user_id = ?`
        )
        .run(body.categoryId ?? null, resolvedCategoryName, body.streamTitle ?? null, broadcasterUserId);

      services.db
        .prepare(
          `UPDATE stream_sessions
           SET stream_title = COALESCE(?, stream_title),
               category_name = COALESCE(?, category_name)
           WHERE broadcaster_user_id = ? AND status = 'LIVE'`
        )
        .run(body.streamTitle ?? null, resolvedCategoryName, broadcasterUserId);

      liveStatusCache.delete(broadcasterUserId);

      const updatedRow = services.db
        .prepare('SELECT * FROM target_channels WHERE broadcaster_user_id = ?')
        .get(broadcasterUserId) as Record<string, unknown>;
      const mapped = mapChannelRow(updatedRow, resolveActiveSessionStartedAt(broadcasterUserId));

      services.audit.record({
        actorUserId: req.sessionContext!.user.id,
        actorUsername: req.sessionContext!.user.username,
        actorRole: req.sessionContext!.user.role,
        action: 'CHANNEL_METADATA_UPDATED',
        resourceType: 'target_channel',
        resourceId: broadcasterUserId,
        details: { categoryId: body.categoryId, categoryName: resolvedCategoryName, streamTitle: body.streamTitle },
        ipAddress: getClientIp(req),
      });

      services.realtime.emit('target_channel:updated', mapped);
      res.json({ ok: true, activeChannel: mapped });
    } catch (err) {
      next(err);
    }
  });

  router.post('/chatroom', requireCsrf(), requirePermission('channel:select'), async (req, res, next) => {
    try {
      const body = setChatroomSchema.parse(req.body ?? {});
      const current = services.db
        .prepare('SELECT broadcaster_user_id FROM target_channels WHERE is_active = 1 LIMIT 1')
        .get() as { broadcaster_user_id: string } | undefined;
      if (!current) {
        res.status(400).json({ error: 'Select an active Target Channel first.', code: 'NO_TARGET_CHANNEL' });
        return;
      }

      const pusherDiagnostics = await services.pusherChat.setManualChatroomId(
        current.broadcaster_user_id,
        body.chatroomId,
        body.kickChannelId
      );
      res.json({ ok: true, pusherDiagnostics });
    } catch (err) {
      next(err);
    }
  });

  router.post('/pusher-reconnect', requireCsrf(), requirePermission('channel:view'), async (_req, res, next) => {
    try {
      const pusherDiagnostics = await services.pusherChat.syncActiveChannel(true);
      res.json({ ok: true, pusherDiagnostics });
    } catch (err) {
      next(err);
    }
  });

  router.post('/sync', requireCsrf(), requirePermission('channel:view'), async (req, res, next) => {
    try {
      const current = services.db
        .prepare('SELECT * FROM target_channels WHERE is_active = 1 LIMIT 1')
        .get() as Record<string, unknown> | undefined;

      if (!current) {
        res.status(400).json({ error: 'No active target channel to sync.', code: 'NO_TARGET_CHANNEL' });
        return;
      }

      const updated = await fetchAndPersistLiveStatus(current);
      if (!updated) {
        res.status(404).json({ error: 'Target channel could not be retrieved from Kick API.', code: 'CHANNEL_NOT_FOUND' });
        return;
      }

      services.realtime.emit('target_channel:updated', updated);
      res.json({ activeChannel: updated });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

function mapChannelRow(row: Record<string, unknown>, activeSessionStartedAt?: string | null) {
  const isLive = Number(row.is_live) === 1;
  const rawStartedAt = row.stream_started_at != null ? String(row.stream_started_at) : null;
  const streamStartedAt = isLive ? (rawStartedAt || activeSessionStartedAt || null) : null;

  return {
    id: Number(row.id),
    broadcasterUserId: String(row.broadcaster_user_id),
    slug: String(row.slug),
    channelName: String(row.channel_name),
    streamTitle: row.stream_title != null ? String(row.stream_title) : null,
    categoryId: row.category_id != null ? String(row.category_id) : null,
    categoryName: row.category_name != null ? String(row.category_name) : null,
    isLive,
    viewerCount: isLive ? (row.viewer_count != null ? Number(row.viewer_count) : 0) : 0,
    streamStartedAt,
    bannerPicture: row.banner_picture != null ? String(row.banner_picture) : null,
    chatroomId: row.chatroom_id != null ? String(row.chatroom_id) : null,
    isActive: Number(row.is_active) === 1,
    lastSyncedAt: row.last_synced_at != null ? String(row.last_synced_at) : null,
    updatedAt: String(row.updated_at),
  };
}
