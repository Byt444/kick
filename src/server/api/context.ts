import type Database from 'better-sqlite3';
import type { AppConfig } from '../config/env.ts';
import type { AuthService } from '../auth/authService.ts';
import type { AuditService } from '../services/auditService.ts';
import type { SettingsService } from '../services/settingsService.ts';
import type { KickOAuthService } from '../kick/kickOAuth.ts';
import type { KickApiClient } from '../kick/kickApiClient.ts';
import type { ModeratorService } from '../services/moderatorService.ts';
import type { StreamModeService } from '../services/streamModeService.ts';
import type { AutoModService } from '../services/autoModService.ts';
import type { KickWebhookProcessor } from '../webhooks/kickWebhook.ts';
import type { KickPusherChatService } from '../kick/kickPusherChat.ts';
import type { RealtimeService } from '../services/realtimeService.ts';
import type { SlidingWindowRateLimiter } from '../middleware/security.ts';

export interface AppServices {
  config: AppConfig;
  db: Database.Database;
  audit: AuditService;
  settings: SettingsService;
  auth: AuthService;
  kickOAuth: KickOAuthService;
  kickApi: KickApiClient;
  moderators: ModeratorService;
  streamModes: StreamModeService;
  autoMod: AutoModService;
  webhooks: KickWebhookProcessor;
  pusherChat: KickPusherChatService;
  realtime: RealtimeService;
  loginLimiter: SlidingWindowRateLimiter;
}
