import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { AppServices } from './context.ts';
import { OFFICIAL_KICK_SCOPES } from '../kick/kickOAuth.ts';
import { getClientIp, requireAuth, requireCsrf, requirePermission } from '../middleware/security.ts';

const authUrlSchema = z.object({
  scopes: z.array(z.string()).optional(),
});

const subscribeSchema = z.object({
  events: z
    .array(
      z.object({
        name: z.enum([
          'chat.message.sent',
          'moderation.banned',
          'livestream.status.updated',
          'livestream.metadata.updated',
          'channel.followed',
          'channel.subscription.new',
          'channel.subscription.renewal',
          'channel.subscription.gifts',
        ]),
        version: z.number().int().min(1).max(2).default(1),
      })
    )
    .min(1),
});

function deriveOrigin(req: Request): string {
  const proto = (req.headers['x-forwarded-proto'] as string)?.split(',')[0]?.trim() || req.protocol;
  const host = (req.headers['x-forwarded-host'] as string)?.split(',')[0]?.trim() || req.get('host');
  return `${proto}://${host}`;
}

export function createKickRouter(services: AppServices): Router {
  const router = Router();
  router.use(requireAuth());

  router.get('/status', (req, res) => {
    const status = services.kickOAuth.getConnectionStatus(deriveOrigin(req));
    const base = services.config.appUrl || deriveOrigin(req);
    res.json({
      ...status,
      officialScopes: OFFICIAL_KICK_SCOPES,
      webhookUrl: `${base}/webhooks/kick`,
      webhookDiagnostics: services.webhooks.getDiagnostics(),
      pusherDiagnostics: services.pusherChat.getDiagnostics(),
    });
  });

  router.post('/auth-url', requireCsrf(), requirePermission('kick:connect'), (req, res, next) => {
    try {
      const body = authUrlSchema.parse(req.body ?? {});
      const result = services.kickOAuth.createAuthorizationUrl({
        actor: req.sessionContext!.user,
        requestedScopes: body.scopes,
        requestOrigin: deriveOrigin(req),
        ipAddress: getClientIp(req),
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/refresh', requireCsrf(), requirePermission('kick:connect'), async (req, res, next) => {
    try {
      const refreshed = await services.kickOAuth.refreshAccessToken(req.sessionContext!.user);
      const status = services.kickOAuth.getConnectionStatus(deriveOrigin(req));
      services.realtime.emit('kick:connection', status);
      res.json({ ok: true, expiresAt: refreshed.expiresAt, status });
    } catch (err) {
      next(err);
    }
  });

  router.post('/disconnect', requireCsrf(), requirePermission('kick:disconnect'), async (req, res, next) => {
    try {
      const result = await services.kickOAuth.disconnect(req.sessionContext!.user, getClientIp(req));
      const status = services.kickOAuth.getConnectionStatus(deriveOrigin(req));
      services.realtime.emit('kick:connection', status);
      res.json({ ok: true, ...result, status });
    } catch (err) {
      next(err);
    }
  });

  router.get('/lookup-user', requirePermission('chat:view'), async (req, res, next) => {
    try {
      const raw = typeof req.query.username === 'string' ? req.query.username.trim().replace(/^@+/, '') : '';
      if (!raw) {
        res.status(400).json({ error: 'Provide a Kick username to look up.', code: 'USERNAME_REQUIRED' });
        return;
      }

      const fromChat = services.db
        .prepare('SELECT sender_kick_id, sender_username FROM chat_messages WHERE LOWER(sender_username) = LOWER(?) ORDER BY id DESC LIMIT 1')
        .get(raw) as { sender_kick_id: string; sender_username: string } | undefined;
      if (fromChat) {
        res.json({
          user: {
            userId: fromChat.sender_kick_id,
            username: fromChat.sender_username,
            slug: raw.toLowerCase(),
            source: 'chat_cache',
          },
        });
        return;
      }

      const candidates = Array.from(
        new Set([raw.toLowerCase(), raw.toLowerCase().replace(/_/g, '-'), raw.toLowerCase().replace(/-/g, '_')])
      );
      for (const slug of candidates) {
        const channels = await services.kickApi.searchChannels({ slug });
        if (channels.length > 0 && channels[0].broadcasterUserId) {
          res.json({
            user: {
              userId: channels[0].broadcasterUserId,
              username: raw,
              slug: channels[0].slug,
              channelName: channels[0].channelName,
              source: 'kick_api',
            },
          });
          return;
        }
      }

      res.status(404).json({
        error: `Kick user "@${raw}" was not found. Double-check the exact Kick username.`,
        code: 'KICK_USER_NOT_FOUND',
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/subscriptions', requirePermission('channel:view'), async (_req, res, next) => {
    try {
      const subscriptions = await services.kickApi.listEventSubscriptions();
      res.json({ subscriptions });
    } catch (err) {
      next(err);
    }
  });

  router.post('/subscriptions', requireCsrf(), requirePermission('channel:webhooks'), async (req, res, next) => {
    try {
      const body = subscribeSchema.parse(req.body);
      const target = services.db
        .prepare('SELECT broadcaster_user_id FROM target_channels WHERE is_active = 1 LIMIT 1')
        .get() as { broadcaster_user_id: string } | undefined;

      if (!target) {
        res.status(400).json({ error: 'Select an active Target Channel before subscribing to webhooks.', code: 'NO_TARGET_CHANNEL' });
        return;
      }

      const { subscriptions: created, eventErrors } = await services.kickApi.createEventSubscriptions({
        broadcasterUserId: target.broadcaster_user_id,
        events: body.events,
      });

      const subscribedCount = created.filter((item) => !item.error).length;

      services.audit.record({
        actorUserId: req.sessionContext!.user.id,
        actorUsername: req.sessionContext!.user.username,
        actorRole: req.sessionContext!.user.role,
        action: 'KICK_WEBHOOKS_SUBSCRIBED',
        resourceType: 'webhook_subscription',
        resourceId: target.broadcaster_user_id,
        details: { events: body.events, subscribedCount, eventErrors },
        ipAddress: getClientIp(req),
      });

      res.status(201).json({
        subscriptions: created,
        subscribedCount,
        eventErrors,
      });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/subscriptions/:id', requireCsrf(), requirePermission('channel:webhooks'), async (req, res, next) => {
    try {
      const id = String(req.params.id);
      await services.kickApi.deleteEventSubscriptions([id]);
      services.audit.record({
        actorUserId: req.sessionContext!.user.id,
        actorUsername: req.sessionContext!.user.username,
        actorRole: req.sessionContext!.user.role,
        action: 'KICK_WEBHOOK_UNSUBSCRIBED',
        resourceType: 'webhook_subscription',
        resourceId: id,
        ipAddress: getClientIp(req),
      });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

export function createKickCallbackHandler(services: AppServices) {
  return async (req: Request, res: Response): Promise<void> => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');

    const errorParam = typeof req.query.error === 'string' ? req.query.error : '';
    const errorDesc = typeof req.query.error_description === 'string' ? req.query.error_description : '';
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';

    if (errorParam) {
      res.status(400).send(renderPopupHtml(false, (errorDesc || errorParam).slice(0, 300)));
      return;
    }

    try {
      const status = await services.kickOAuth.handleCallback({
        code,
        state,
        ipAddress: getClientIp(req),
      });
      services.realtime.emit('kick:connection', status);
      res.status(200).send(renderPopupHtml(true, 'Kick account connected successfully.'));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Kick OAuth callback failed.';
      res.status(400).send(renderPopupHtml(false, message.slice(0, 300)));
    }
  };
}

function serializeSafeInlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function renderPopupHtml(success: boolean, message: string): string {
  const safeMsg = message.replace(/[<>&"'`]/g, (ch) => {
    const map: Record<string, string> = {
      '<': '&lt;',
      '>': '&gt;',
      '&': '&amp;',
      '"': '&quot;',
      "'": '&#39;',
      '`': '&#96;',
    };
    return map[ch] || ch;
  });
  const payload = serializeSafeInlineJson({
    type: success ? 'KICK_OAUTH_SUCCESS' : 'KICK_OAUTH_ERROR',
    message,
  });

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>MANSOURKO CONTROL — Kick OAuth</title>
    <style>
      body { background:#090807; color:#F5F0E8; font-family:system-ui,sans-serif; display:flex; align-items:center; justify-content:center; min-height:100vh; margin:0; }
      .box { background:#12100E; border:1px solid #2B241D; border-radius:10px; padding:24px 28px; max-width:420px; text-align:center; }
      h1 { font-size:18px; margin:0 0 8px; color:${success ? '#D4A373' : '#EF4444'}; }
      p { font-size:14px; color:#A89C8E; margin:0; }
    </style>
  </head>
  <body>
    <div class="box">
      <h1>${success ? 'Kick Connected' : 'Connection Failed'}</h1>
      <p>${safeMsg}</p>
    </div>
    <script>
      (function () {
        var msg = ${payload};
        try {
          if (typeof BroadcastChannel !== 'undefined') {
            var ch = new BroadcastChannel('mansourko-kick-oauth');
            ch.postMessage(msg);
            ch.close();
          }
        } catch (e) {}
        if (window.opener) {
          try { window.opener.postMessage(msg, window.location.origin); } catch (e) {}
          setTimeout(function () { window.close(); }, ${success ? 900 : 2500});
        } else {
          setTimeout(function () {
            window.close();
            window.location.href = '/';
          }, ${success ? 1200 : 3000});
        }
      })();
    </script>
  </body>
</html>`;
}
