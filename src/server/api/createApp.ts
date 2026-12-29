import cookieParser from 'cookie-parser';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { AppConfig } from '../config/env.ts';
import { createDatabase } from '../database/db.ts';
import { AuditService } from '../services/auditService.ts';
import { SettingsService } from '../services/settingsService.ts';
import { AuthService } from '../auth/authService.ts';
import { KickOAuthService, type FetchLike } from '../kick/kickOAuth.ts';
import { KickApiClient } from '../kick/kickApiClient.ts';
import { ModeratorService } from '../services/moderatorService.ts';
import { StreamModeService } from '../services/streamModeService.ts';
import { AutoModService } from '../services/autoModService.ts';
import { KickWebhookProcessor } from '../webhooks/kickWebhook.ts';
import { KickPusherChatService } from '../kick/kickPusherChat.ts';
import { RealtimeService } from '../services/realtimeService.ts';
import {
  SlidingWindowRateLimiter,
  createSessionMiddleware,
  errorHandler,
} from '../middleware/security.ts';
import type { AppServices } from './context.ts';
import { createAuthRouter } from './authRouter.ts';
import { createUsersRouter } from './usersRouter.ts';
import { createKickCallbackHandler, createKickRouter } from './kickRouter.ts';
import { createTargetChannelRouter } from './targetChannelRouter.ts';
import { createOperationsRouter } from './operationsRouter.ts';

export interface BuiltServer {
  app: Express;
  services: AppServices;
}

export async function createApp(
  config: AppConfig,
  options?: { fetchImpl?: FetchLike }
): Promise<BuiltServer> {
  const db = createDatabase(config.dbPath);
  const audit = new AuditService(db);
  const settings = new SettingsService(db);
  const auth = new AuthService(db, config, audit);
  const realtime = new RealtimeService();
  const fetchImpl = options?.fetchImpl ?? fetch;
  const kickOAuth = new KickOAuthService(db, config, audit, fetchImpl);
  const kickApi = new KickApiClient(kickOAuth, fetchImpl);
  const moderators = new ModeratorService(db, settings, realtime);
  const streamModes = new StreamModeService(db, kickApi, audit, realtime, moderators);
  const autoMod = new AutoModService(db, kickApi, realtime);
  const webhooks = new KickWebhookProcessor(db, kickApi, settings, moderators, realtime, autoMod);
  const pusherChat = new KickPusherChatService(db, kickApi, webhooks, realtime);
  const loginLimiter = new SlidingWindowRateLimiter(15 * 60_000, config.nodeEnv === 'test' ? 5 : 20);

  await auth.bootstrapOwnerFromEnv();

  const services: AppServices = {
    config,
    db,
    audit,
    settings,
    auth,
    kickOAuth,
    kickApi,
    moderators,
    streamModes,
    autoMod,
    webhooks,
    pusherChat,
    realtime,
    loginLimiter,
  };

  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({

      frameguard: false,
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    })
  );

  app.post(
    '/webhooks/kick',
    express.raw({ type: 'application/json', limit: '1mb' }),
    async (req, res, next) => {
      try {
        const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body ?? ''), 'utf8');
        const headers = {
          messageId: req.header('Kick-Event-Message-Id') ?? '',
          timestamp: req.header('Kick-Event-Message-Timestamp') ?? '',
          signature: req.header('Kick-Event-Signature') ?? '',
          eventType: req.header('Kick-Event-Type') ?? '',
          eventVersion: req.header('Kick-Event-Version') ?? '1',
        };

        const verified = await services.webhooks.verifyRequest(headers, rawBody);
        if (!verified.valid) {
          const reason = verified.reason || 'Webhook signature verification failed';
          services.webhooks.recordRejectedWebhook(headers, reason);
          res.status(401).json({
            error: reason,
            code: 'WEBHOOK_VERIFICATION_FAILED',
          });
          return;
        }

        const result = await services.webhooks.processVerifiedWebhook(headers, rawBody);
        res.status(200).json({ ok: true, status: result.status, duplicate: result.duplicate });
      } catch (err) {
        next(err);
      }
    }
  );

  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false }));
  app.use(cookieParser());
  app.use(createSessionMiddleware(auth));

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      app: 'MANSOURKO CONTROL',
      timestamp: new Date().toISOString(),
    });
  });

  const kickCallbackHandler = createKickCallbackHandler(services);
  const callbackPaths = new Set<string>([
    '/auth/kick/callback',
    '/auth/kick/callback/',
    '/api/kick/callback',
    '/api/kick/callback/',
    '/api/kick/oauth/callback',
    '/api/kick/oauth/callback/',
    '/api/auth/kick/callback',
    '/api/auth/kick/callback/',
  ]);

  if (config.kickRedirectUri) {
    try {
      const configuredPath = new URL(config.kickRedirectUri).pathname;
      if (configuredPath && configuredPath !== '/') {
        const normalized = configuredPath.replace(/\/+$/, '');
        callbackPaths.add(normalized);
        callbackPaths.add(`${normalized}/`);
      }
    } catch {

    }
  }

  app.get([...callbackPaths], kickCallbackHandler);

  app.use('/api/auth', createAuthRouter(services));
  app.use('/api/users', createUsersRouter(services));
  app.use('/api/kick', createKickRouter(services));
  app.use('/api/target-channel', createTargetChannelRouter(services));
  app.use('/api', createOperationsRouter(services));

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found', code: 'NOT_FOUND' });
  });

  app.use(errorHandler);

  return { app, services };
}
