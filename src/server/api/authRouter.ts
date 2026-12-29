import { Router } from 'express';
import { z } from 'zod';
import type { AppServices } from './context.ts';
import {
  SESSION_COOKIE_NAME,
  createRateLimitMiddleware,
  getClientIp,
  getCookieOptions,
  requireAuth,
  requireCsrf,
} from '../middleware/security.ts';

const loginSchema = z.object({
  username: z.string().trim().min(2).max(64),
  password: z.string().min(1).max(256),
});

const setupOwnerSchema = z.object({
  username: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9._-]+$/, 'Username may only contain letters, numbers, ., _, -'),
  displayName: z.string().trim().min(2).max(80),
  password: z.string().min(8).max(128),
});

export function createAuthRouter(services: AppServices): Router {
  const router = Router();
  const loginRateLimit = createRateLimitMiddleware(services.loginLimiter);

  router.get('/status', (req, res) => {
    const hasUsers = services.auth.hasAnyUsers();
    const settings = services.settings.getAll();
    res.json({
      initialized: hasUsers,
      authenticated: Boolean(req.sessionContext),
      defaultLanguage: settings.defaultLanguage,
      user: req.sessionContext?.user ?? null,
      csrfToken: req.sessionContext?.csrfToken ?? null,
      expiresAt: req.sessionContext?.expiresAt ?? null,
    });
  });

  router.post('/setup-owner', loginRateLimit, async (req, res, next) => {
    try {
      const body = setupOwnerSchema.parse(req.body);
      await services.auth.setupInitialOwner({
        username: body.username,
        displayName: body.displayName,
        password: body.password,
        ipAddress: getClientIp(req),
      });

      const { rawToken, session } = await services.auth.login({
        username: body.username,
        password: body.password,
        ipAddress: getClientIp(req),
        userAgent: req.header('user-agent'),
      });

      const maxAgeMs = services.config.sessionTtlHours * 3600 * 1000;
      res.cookie(SESSION_COOKIE_NAME, rawToken, getCookieOptions(req, services.config, maxAgeMs));
      res.status(201).json({
        user: session.user,
        csrfToken: session.csrfToken,
        expiresAt: session.expiresAt,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/login', loginRateLimit, async (req, res, next) => {
    try {
      const body = loginSchema.parse(req.body);
      const { rawToken, session } = await services.auth.login({
        username: body.username,
        password: body.password,
        ipAddress: getClientIp(req),
        userAgent: req.header('user-agent'),
      });

      const maxAgeMs = services.config.sessionTtlHours * 3600 * 1000;
      res.cookie(SESSION_COOKIE_NAME, rawToken, getCookieOptions(req, services.config, maxAgeMs));
      res.json({
        user: session.user,
        csrfToken: session.csrfToken,
        expiresAt: session.expiresAt,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/me', requireAuth(), (req, res) => {
    res.json({
      user: req.sessionContext!.user,
      csrfToken: req.sessionContext!.csrfToken,
      expiresAt: req.sessionContext!.expiresAt,
    });
  });

  router.post('/logout', requireAuth(), requireCsrf(), (req, res) => {
    const ctx = req.sessionContext!;
    services.auth.logout(ctx.sessionId, ctx.user, getClientIp(req));
    services.realtime.disconnectSession(ctx.sessionId);
    res.clearCookie(SESSION_COOKIE_NAME, getCookieOptions(req, services.config, 0));
    res.json({ ok: true });
  });

  return router;
}
