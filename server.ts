import 'dotenv/config';
import express from 'express';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { loadConfig } from './src/server/config/env.ts';
import { createApp } from './src/server/api/createApp.ts';
import { toOptionalCanonicalUtcIso } from './src/server/utils/time.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const config = loadConfig(process.env);
  const { app, services } = await createApp(config);

  const httpServer = http.createServer(app);
  services.realtime.attach(httpServer, services.auth);

  const publicFontsDir = path.resolve(process.cwd(), 'public', 'fonts');
  if (fs.existsSync(publicFontsDir)) {
    app.use('/fonts', express.static(publicFontsDir, { maxAge: '7d' }));
  }

  if (config.nodeEnv !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const candidates = [
      path.resolve(process.cwd(), 'dist'),
      __dirname,
      path.resolve(__dirname, 'dist'),
    ];
    const distDir = candidates.find((dir) => fs.existsSync(path.join(dir, 'index.html')));

    if (distDir) {
      app.use(express.static(distDir, { index: false }));
      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api/') || req.path.startsWith('/webhooks/') || req.path.startsWith('/auth/')) {
          next();
          return;
        }
        res.sendFile(path.join(distDir, 'index.html'));
      });
    } else {
      console.warn('[MANSOURKO CONTROL] Production frontend bundle (dist/index.html) not found. Run "npm run build".');
    }
  }

  // Background operational schedulers (auto-expire Stream Modes, evaluate moderator inactivity alerts, purge expired sessions)
  const schedulerInterval = setInterval(() => {
    try {
      services.streamModes.expireDueModes();
      services.moderators.evaluateInactivityAlerts();
      services.auth.purgeExpiredSessions();
    } catch (err) {
      console.error('[MANSOURKO CONTROL] Scheduler tick error:', err);
    }
  }, 15_000);
  schedulerInterval.unref();

  // Start direct Kick Pusher WebSocket chat listener for active target channel (does not depend on webhooks!)
  const syncPusherListener = async () => {
    try {
      const status = await services.pusherChat.syncActiveChannel(false);
      if (status.state === 'CONNECTED' || status.state === 'CONNECTING') {
        console.log(
          `[MANSOURKO CONTROL] Kick Pusher live chat active for #${status.channelSlug} (chatroom ${status.chatroomId})`
        );
      } else if (status.state === 'WAITING_CHATROOM_ID') {
        console.warn(`[MANSOURKO CONTROL] Kick Pusher waiting for chatroom_id on #${status.channelSlug}`);
      }
    } catch (err) {
      console.warn('[MANSOURKO CONTROL] Kick Pusher sync warning:', err instanceof Error ? err.message : err);
    }
  };
  void syncPusherListener();

  // Background Kick Live Status & Stream Session Poller (every 60s):
  // Guarantees stream_sessions auto-open when stream goes LIVE and auto-close when offline even if webhooks fail or no browser tab is open.
  const pollActiveChannelLiveStatus = async () => {
    try {
      const target = services.db
        .prepare('SELECT broadcaster_user_id, slug, is_live, stream_started_at FROM target_channels WHERE is_active = 1 LIMIT 1')
        .get() as
        | { broadcaster_user_id: string; slug: string; is_live: number; stream_started_at: string | null }
        | undefined;
      if (!target?.broadcaster_user_id) return;

      let fresh:
        | {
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
        | undefined;

      try {
        const channels = await services.kickApi.searchChannels({ broadcasterUserId: target.broadcaster_user_id });
        fresh = channels[0];
      } catch {
        fresh = undefined;
      }

      // Fallback to Kick public v2 channel API if Official API v1 is unavailable or unauthenticated
      if (!fresh && target.slug) {
        try {
          const v2Res = await fetch(`https://kick.com/api/v2/channels/${encodeURIComponent(target.slug)}`, {
            headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' },
          });
          if (v2Res.ok) {
            const v2Data = (await v2Res.json()) as {
              slug?: string;
              user?: { username?: string };
              banner_image?: { url?: string } | null;
              livestream?: {
                is_live?: boolean;
                session_title?: string;
                viewer_count?: number;
                created_at?: string;
                categories?: Array<{ id?: number | string; name?: string }>;
              } | null;
            };
            const ls = v2Data.livestream ?? null;
            const liveNow = Boolean(ls && ls.is_live !== false);
            fresh = {
              slug: v2Data.slug || target.slug,
              channelName: v2Data.user?.username || target.slug,
              streamTitle: ls?.session_title ?? null,
              categoryId: ls?.categories?.[0]?.id != null ? String(ls.categories[0].id) : null,
              categoryName: ls?.categories?.[0]?.name ?? null,
              isLive: liveNow,
              viewerCount: liveNow ? Number(ls?.viewer_count ?? 0) : 0,
              streamStartedAt: liveNow && ls?.created_at ? ls.created_at : null,
              bannerPicture: v2Data.banner_image?.url ?? null,
            };
          }
        } catch {
          // Ignore network fallback failure; retried on next tick
        }
      }

      if (!fresh) return;

      let resolvedTitle = fresh.streamTitle;
      let resolvedCategoryId = fresh.categoryId;
      let resolvedCategoryName = fresh.categoryName;
      let resolvedViewerCount = fresh.viewerCount;
      let resolvedStartedAt = toOptionalCanonicalUtcIso(fresh.streamStartedAt);

      if (fresh.isLive && !resolvedStartedAt) {
        try {
          const ls = await services.kickApi.getLivestream(target.broadcaster_user_id);
          if (ls) {
            resolvedStartedAt = toOptionalCanonicalUtcIso(ls.startedAt) ?? resolvedStartedAt;
            if (ls.streamTitle) resolvedTitle = ls.streamTitle;
            if (ls.viewerCount != null) resolvedViewerCount = ls.viewerCount;
            if (ls.categoryId) resolvedCategoryId = ls.categoryId;
            if (ls.categoryName) resolvedCategoryName = ls.categoryName;
          }
        } catch {
          // Optional livestream enrichment
        }
      }

      if (fresh.isLive && !resolvedStartedAt) {
        resolvedStartedAt = toOptionalCanonicalUtcIso(target.stream_started_at) ?? new Date().toISOString();
      } else if (!fresh.isLive) {
        resolvedStartedAt = null;
      }

      // If channel was LIVE in DB and just went OFFLINE, make sure a LIVE session exists before closing
      // so endStreamSession() ALWAYS auto-generates and saves the Stream + Moderators Report!
      if (!fresh.isLive && target.is_live === 1 && !services.moderators.getActiveStreamSession(target.broadcaster_user_id)) {
        services.moderators.startStreamSession({
          broadcasterUserId: target.broadcaster_user_id,
          channelSlug: target.slug,
          startedAt: target.stream_started_at ?? undefined,
          source: 'sync',
        });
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
          target.broadcaster_user_id
        );

      let activeSessionId: number | null = null;
      if (fresh.isLive) {
        const sess = services.moderators.startStreamSession({
          broadcasterUserId: target.broadcaster_user_id,
          channelSlug: fresh.slug,
          streamTitle: resolvedTitle,
          categoryName: resolvedCategoryName,
          startedAt: resolvedStartedAt ?? undefined,
          source: 'sync',
        });
        activeSessionId = sess.id;
      } else {
        const ended = services.moderators.endStreamSession(target.broadcaster_user_id);
        if (!ended && target.is_live === 1) {
          services.realtime.emit('target_channel:updated', {
            broadcasterUserId: target.broadcaster_user_id,
            isLive: false,
            viewerCount: 0,
          });
        }
      }

      // Keep Pusher listener healthy if chatroom_id was resolved or socket dropped
      const pDiag = services.pusherChat.getDiagnostics();
      if (pDiag.state === 'IDLE' || pDiag.state === 'WAITING_CHATROOM_ID') {
        void services.pusherChat.syncActiveChannel(false);
      }

      // Record telemetry sample when live so Streamer Room charts stay populated even with closed browser
      if (fresh.isLive) {
        const nowMs = Date.now();
        const cutoff10mIso = new Date(nowMs - 10 * 60_000).toISOString();
        const cutoff5mIso = new Date(nowMs - 5 * 60_000).toISOString();
        const chatters10m = (
          services.db
            .prepare(
              "SELECT COUNT(DISTINCT sender_kick_id) AS c FROM chat_messages WHERE broadcaster_user_id = ? AND replace(sent_at, ' ', 'T') >= ?"
            )
            .get(target.broadcaster_user_id, cutoff10mIso) as { c: number }
        ).c;
        const msgs5m = (
          services.db
            .prepare(
              "SELECT COUNT(*) AS c FROM chat_messages WHERE broadcaster_user_id = ? AND replace(sent_at, ' ', 'T') >= ?"
            )
            .get(target.broadcaster_user_id, cutoff5mIso) as { c: number }
        ).c;
        const activeMods = services.moderators
          .list({ broadcasterUserId: target.broadcaster_user_id })
          .filter((m) => m.status === 'ACTIVE').length;

        services.db
          .prepare(
            `INSERT INTO stream_telemetry_samples (
               broadcaster_user_id, stream_session_id, viewer_count, active_chatters_10m, messages_per_minute, active_moderators, is_live, sampled_at
             ) VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
          )
          .run(
            target.broadcaster_user_id,
            activeSessionId,
            resolvedViewerCount ?? 0,
            chatters10m,
            Math.round((msgs5m / 5) * 10) / 10,
            activeMods,
            new Date(nowMs).toISOString()
          );
      }
    } catch {
      // Non-fatal; retried every 60s
    }
  };

  void pollActiveChannelLiveStatus();
  const livePollerInterval = setInterval(() => {
    void pollActiveChannelLiveStatus();
  }, 60_000);
  livePollerInterval.unref();

  // Periodic Kick webhook subscription health-check & auto-renewal (Kick drops subscriptions after extended downtime)
  const CORE_WEBHOOK_EVENTS = [
    { name: 'chat.message.sent', version: 1 },
    { name: 'moderation.banned', version: 1 },
    { name: 'livestream.status.updated', version: 1 },
    { name: 'livestream.metadata.updated', version: 1 },
  ];

  const ensureKickWebhookSubscriptions = async () => {
    try {
      const kickStatus = services.kickOAuth.getConnectionStatus();
      if (!kickStatus.connected || !kickStatus.account?.scopes.includes('events:subscribe')) return;
      const target = services.db
        .prepare('SELECT broadcaster_user_id FROM target_channels WHERE is_active = 1 LIMIT 1')
        .get() as { broadcaster_user_id: string } | undefined;
      if (!target?.broadcaster_user_id) return;

      const existing = await services.kickApi.listEventSubscriptions();
      const existingNames = new Set(
        existing
          .map((s) => String(s.event ?? s.name ?? ''))
          .filter(Boolean)
      );
      const missing = CORE_WEBHOOK_EVENTS.filter((evt) => !existingNames.has(evt.name));
      if (missing.length > 0) {
        await services.kickApi.createEventSubscriptions({
          broadcasterUserId: target.broadcaster_user_id,
          events: missing,
        });
        console.log(
          `[MANSOURKO CONTROL] Auto-renewed ${missing.length} Kick webhook subscription(s): ${missing.map((m) => m.name).join(', ')}`
        );
      }
    } catch {
      // Non-fatal; will retry on next 30-minute health check
    }
  };

  void ensureKickWebhookSubscriptions();
  const webhookRenewalInterval = setInterval(() => {
    void ensureKickWebhookSubscriptions();
  }, 30 * 60_000);
  webhookRenewalInterval.unref();

  // Periodic lightweight storage maintenance (every 30 min) for 1 GB disk budget:
  // prunes old webhook logs, caps audit/automod logs, and deletes expired sessions without interrupting live chat.
  const storageMaintenanceInterval = setInterval(() => {
    try {
      services.moderators.cleanupStorage({
        purgeChatMessages: false,
        pruneOldWebhooks: true,
        pruneOldTelemetry: true,
        vacuum: false,
      });
    } catch {
      // Non-fatal
    }
  }, 30 * 60_000);
  storageMaintenanceInterval.unref();

  httpServer.listen(config.port, '0.0.0.0', () => {
    console.log(`[MANSOURKO CONTROL] Server listening on http://0.0.0.0:${config.port} (${config.nodeEnv})`);
  });

  const shutdown = () => {
    clearInterval(schedulerInterval);
    clearInterval(livePollerInterval);
    clearInterval(webhookRenewalInterval);
    clearInterval(storageMaintenanceInterval);
    services.pusherChat.stop();
    services.realtime.close();
    httpServer.close(() => {
      services.db.close();
      process.exit(0);
    });
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

startServer().catch((err) => {
  console.error('[MANSOURKO CONTROL] Fatal startup error:', err);
  process.exit(1);
});
