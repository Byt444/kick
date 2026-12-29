import fs from 'fs';
import type Database from 'better-sqlite3';
import type { SettingsService } from './settingsService.ts';
import type { RealtimeService } from './realtimeService.ts';
import { parseUtcMs, toCanonicalUtcIso } from '../utils/time.ts';

export type ModeratorActivityStatus =
  | 'ACTIVE'
  | 'INACTIVE'
  | 'NO_RECENT_ACTIVITY'
  | 'PRESENCE_UNKNOWN'
  | 'STREAM_OFFLINE';

export interface StreamSessionSummary {
  id: number;
  broadcasterUserId: string;
  channelSlug: string | null;
  streamTitle: string | null;
  categoryName: string | null;
  startedAt: string;
  endedAt: string | null;
  durationMinutes: number;
  status: 'LIVE' | 'ENDED';
  source: string;
  attendedModeratorsCount: number;
  totalMessages: number;
  totalModActions: number;
}

export interface StreamAttendanceRow {
  moderatorId: number;
  kickUserId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  attended: boolean;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  attendedMinutes: number;
  attendancePercent: number;
  messagesCount: number;
  bansCount: number;
  timeoutsCount: number;
  deletesCount: number;
  unbansCount: number;
  totalModActions: number;
}

export interface ModeratorAttendanceHistoryEntry {
  streamSessionId: number;
  streamTitle: string | null;
  categoryName: string | null;
  startedAt: string;
  endedAt: string | null;
  status: 'LIVE' | 'ENDED';
  streamDurationMinutes: number;
  firstSeenAt: string;
  lastSeenAt: string;
  attendedMinutes: number;
  attendancePercent: number;
  messagesCount: number;
  bansCount: number;
  timeoutsCount: number;
  deletesCount: number;
  unbansCount: number;
}

export interface StreamReportRecord {
  id: number;
  streamSessionId: number | null;
  broadcasterUserId: string;
  channelSlug: string | null;
  streamTitle: string | null;
  categoryName: string | null;
  startedAt: string;
  endedAt: string;
  durationMinutes: number;
  peakViewers: number;
  avgViewers: number;
  totalMessages: number;
  uniqueChatters: number;
  totalModActions: number;
  bansCount: number;
  timeoutsCount: number;
  deletesCount: number;
  unbansCount: number;
  totalTrackedMods: number;
  presentModsCount: number;
  absentModsCount: number;
  avgAttendancePercent: number;
  attendees: StreamAttendanceRow[];
  createdAt: string;
}

export interface ModeratorSummary {
  id: number;
  broadcasterUserId: string;
  kickUserId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  lastActivityAt: string | null;
  lastActivityType: string | null;
  chatMessageCount: number;
  moderationActionCount: number;
  inactivityAlertActive: boolean;
  inactivityAlertedAt: string | null;
  notes: string | null;
  status: ModeratorActivityStatus;
  minutesSinceLastActivity: number | null;

  currentStreamAttendedMinutes: number | null;
  currentStreamAttendancePercent: number | null;
  currentStreamMessages: number;
  currentStreamModActions: number;
  currentStreamFirstSeenAt: string | null;
  streamsAttendedCount: number;
  totalStreamsCount: number;
  avgAttendancePercent: number;
  totalAttendedMinutes: number;
  totalAttendedHours: number;
  lifetimeBansCount: number;
  lifetimeTimeoutsCount: number;
  lifetimeDeletesCount: number;
  lifetimeUnbansCount: number;

  latestStreamScope: 'LIVE' | 'LAST_ENDED' | 'NONE';
  latestStreamTitle: string | null;
  latestStreamStartedAt: string | null;
  latestStreamEndedAt: string | null;
  latestStreamDurationMinutes: number | null;
  latestStreamAttended: boolean;
  latestStreamAttendedMinutes: number;
  latestStreamAttendancePercent: number;
  latestStreamMessages: number;
  latestStreamBans: number;
  latestStreamTimeouts: number;
  latestStreamDeletes: number;
  latestStreamUnbans: number;
  latestStreamModActions: number;
  performanceScore: number;
  rank: number;
}

export interface ModeratorAnalyticsItem {
  moderatorId: number;
  kickUserId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  status: ModeratorActivityStatus;
  deletedMessagesCount: number;
  bansCount: number;
  timeoutsCount: number;
  unbansCount: number;
  chatMessagesCount: number;
  totalModActions: number;
  monitoringMinutes: number;
  monitoringHours: number;
  streamsAttended: number;
  avgAttendancePercent: number;
  performanceScore: number;
  rank: number;
}

export interface ModeratorDailyTrendPoint {
  date: string;
  deletedMessages: number;
  bans: number;
  timeouts: number;
  unbans: number;
  chatMessages: number;
  monitoringMinutes: number;
}

export interface ModeratorAnalyticsSummary {
  range: '7d' | '30d' | 'all';
  moderators: ModeratorAnalyticsItem[];
  dailyTrend: ModeratorDailyTrendPoint[];
  totals: {
    moderatorsCount: number;
    deletedMessages: number;
    bans: number;
    timeouts: number;
    unbans: number;
    chatMessages: number;
    totalModActions: number;
    totalMonitoringMinutes: number;
    totalMonitoringHours: number;
    streamsRecorded: number;
  };
}

export type TopModeratorsScope = 'LIVE_STREAM' | 'LAST_STREAM' | 'RECENT_24H' | 'NONE';

export interface TopModeratorEntry {
  rank: number;
  moderatorId: number;
  kickUserId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  status: ModeratorActivityStatus;
  successfulInterventions: number;
  bansCount: number;
  timeoutsCount: number;
  deletesCount: number;
  unbansCount: number;
  messagesCount: number;
  totalActivities: number;
  activityFrequencyPerHour: number;
  attendedMinutes: number;
  attendancePercent: number;
  lastActivityAt: string | null;
  rankingScore: number;
}

export interface TopModeratorsSummary {
  scope: TopModeratorsScope;
  streamSessionId: number | null;
  streamTitle: string | null;
  startedAt: string | null;
  durationMinutes: number;
  totalStreamInterventions: number;
  totalStreamActivities: number;
  activeModeratorsInStream: number;
  moderators: TopModeratorEntry[];
}

interface ModeratorRow {
  id: number;
  broadcaster_user_id: string;
  kick_user_id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  last_activity_at: string | null;
  last_activity_type: string | null;
  chat_message_count: number;
  moderation_action_count: number;
  inactivity_alert_active: number;
  inactivity_alerted_at: string | null;
  notes: string | null;
}

interface StreamSessionRow {
  id: number;
  broadcaster_user_id: string;
  channel_slug: string | null;
  stream_title: string | null;
  category_name: string | null;
  started_at: string;
  ended_at: string | null;
  duration_minutes: number | null;
  status: 'LIVE' | 'ENDED';
  source: string;
}

interface AttendanceDbRow {
  id: number;
  stream_session_id: number;
  moderator_id: number;
  broadcaster_user_id: string;
  first_seen_at: string;
  last_seen_at: string;
  active_minutes: number;
  messages_count: number;
  bans_count: number;
  timeouts_count: number;
  deletes_count: number;
  unbans_count: number;
}

const CONTINUOUS_PRESENCE_GAP_MINUTES = 20;
const RETURN_PRESENCE_CREDIT_MINUTES = 5;
const INITIAL_PRESENCE_CREDIT_MINUTES = 2;
const LIVE_TAIL_WINDOW_MINUTES = 10;

function parseIsoMs(iso: string | null | undefined): number {
  return parseUtcMs(iso);
}

function computeStreamDurationMinutes(session: Pick<StreamSessionRow, 'started_at' | 'ended_at' | 'duration_minutes' | 'status'>, nowMs = Date.now()): number {
  if (session.status === 'ENDED' && session.duration_minutes != null && session.duration_minutes > 0) {
    return Math.max(1, Math.round(session.duration_minutes * 10) / 10);
  }
  const startMs = parseIsoMs(session.started_at);
  const endMs = session.ended_at ? parseIsoMs(session.ended_at) : nowMs;
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) return 1;
  return Math.max(1, Math.round((Math.max(0, endMs - startMs) / 60_000) * 10) / 10);
}

function computeEffectiveAttendedMinutes(
  row: Pick<AttendanceDbRow, 'active_minutes' | 'last_seen_at'>,
  streamDurationMinutes: number,
  isStreamLive: boolean,
  nowMs = Date.now()
): number {
  let mins = Math.max(0, Number(row.active_minutes || 0));

  if (isStreamLive) {
    const lastMs = parseIsoMs(row.last_seen_at);
    if (!Number.isNaN(lastMs)) {
      const tailMin = Math.max(0, (nowMs - lastMs) / 60_000);
      if (tailMin <= LIVE_TAIL_WINDOW_MINUTES) {
        mins += tailMin;
      }
    }
  }
  return Math.round(Math.min(mins, streamDurationMinutes) * 10) / 10;
}

export function computeModeratorStatus(
  lastActivityAt: string | null,
  activeMinutes: number,
  inactiveAlertMinutes: number,
  nowMs = Date.now()
): { status: ModeratorActivityStatus; minutesSinceLastActivity: number | null } {
  if (!lastActivityAt) {
    return { status: 'PRESENCE_UNKNOWN', minutesSinceLastActivity: null };
  }

  const ts = parseIsoMs(lastActivityAt);
  if (Number.isNaN(ts)) {
    return { status: 'PRESENCE_UNKNOWN', minutesSinceLastActivity: null };
  }

  const diffMinutes = Math.max(0, (nowMs - ts) / 60_000);
  if (diffMinutes <= activeMinutes) {
    return { status: 'ACTIVE', minutesSinceLastActivity: Math.round(diffMinutes * 10) / 10 };
  }
  if (diffMinutes <= inactiveAlertMinutes) {
    return { status: 'INACTIVE', minutesSinceLastActivity: Math.round(diffMinutes * 10) / 10 };
  }
  return { status: 'NO_RECENT_ACTIVITY', minutesSinceLastActivity: Math.round(diffMinutes * 10) / 10 };
}

export class ModeratorService {
  constructor(
    private readonly db: Database.Database,
    private readonly settings: SettingsService,
    private readonly realtime: RealtimeService
  ) {}

  isTrackedModerator(
    broadcasterUserId: string,
    kickUserId: string,
    username?: string,
    slug?: string | null
  ): ModeratorRow | null {
    if (kickUserId && kickUserId.trim()) {
      const byId = this.db
        .prepare('SELECT * FROM moderators WHERE broadcaster_user_id = ? AND kick_user_id = ? LIMIT 1')
        .get(broadcasterUserId, kickUserId.trim()) as ModeratorRow | undefined;
      if (byId) return byId;
    }

    const candidates = [username, slug]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .map((v) => v.trim());

    for (const candidate of candidates) {
      const byName = this.db
        .prepare('SELECT * FROM moderators WHERE broadcaster_user_id = ? AND LOWER(username) = LOWER(?) LIMIT 1')
        .get(broadcasterUserId, candidate) as ModeratorRow | undefined;
      if (byName) return byName;
    }

    const normalizedTargets = new Set(
      candidates.map((c) => c.toLowerCase().replace(/[-_\s]/g, '')).filter(Boolean)
    );
    if (normalizedTargets.size > 0) {
      const allChannelMods = this.db
        .prepare('SELECT * FROM moderators WHERE broadcaster_user_id = ?')
        .all(broadcasterUserId) as ModeratorRow[];
      for (const m of allChannelMods) {
        const normMod = m.username.toLowerCase().replace(/[-_\s]/g, '');
        if (normMod && normalizedTargets.has(normMod)) {
          return m;
        }
      }
    }
    return null;
  }

  isChannelExplicitlyOffline(broadcasterUserId: string): boolean {
    if (!broadcasterUserId) return false;
    const liveSession = this.db
      .prepare("SELECT 1 FROM stream_sessions WHERE broadcaster_user_id = ? AND status = 'LIVE' LIMIT 1")
      .get(broadcasterUserId);
    if (liveSession) return false;

    const ch = this.db
      .prepare('SELECT is_live FROM target_channels WHERE broadcaster_user_id = ? LIMIT 1')
      .get(broadcasterUserId) as { is_live: number } | undefined;
    return Boolean(ch && Number(ch.is_live) === 0);
  }

  getStorageStats(dbPath?: string): {
    dbSizeBytes: number;
    walSizeBytes: number;
    totalDiskBytes: number;
    counts: {
      chatMessages: number;
      webhookEvents: number;
      telemetrySamples: number;
      moderationEvents: number;
      moderatorActivities: number;
      streamSessions: number;
      streamReports: number;
      automodLogs: number;
      moderators: number;
    };
  } {
    const resolvedPath = dbPath && dbPath !== ':memory:' ? dbPath : this.db.name && this.db.name !== ':memory:' ? this.db.name : null;
    let dbSizeBytes = 0;
    let walSizeBytes = 0;
    if (resolvedPath) {
      try {
        dbSizeBytes = fs.existsSync(resolvedPath) ? fs.statSync(resolvedPath).size : 0;
      } catch {
        dbSizeBytes = 0;
      }
      try {
        const walPath = `${resolvedPath}-wal`;
        walSizeBytes = fs.existsSync(walPath) ? fs.statSync(walPath).size : 0;
      } catch {
        walSizeBytes = 0;
      }
    }

    const countOf = (table: string): number =>
      (this.db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c;

    return {
      dbSizeBytes,
      walSizeBytes,
      totalDiskBytes: dbSizeBytes + walSizeBytes,
      counts: {
        chatMessages: countOf('chat_messages'),
        webhookEvents: countOf('webhook_events'),
        telemetrySamples: countOf('stream_telemetry_samples'),
        moderationEvents: countOf('moderation_events'),
        moderatorActivities: countOf('moderator_activities'),
        streamSessions: countOf('stream_sessions'),
        streamReports: countOf('stream_reports'),
        automodLogs: countOf('automod_logs'),
        moderators: countOf('moderators'),
      },
    };
  }

  cleanupStorage(options?: {
    broadcasterUserId?: string;
    endedStreamSessionId?: number;
    purgeChatMessages?: boolean;
    pruneOldWebhooks?: boolean;
    pruneOldTelemetry?: boolean;
    purgeAllOfflineTelemetry?: boolean;
    vacuum?: boolean;
  }): {
    deletedChatMessages: number;
    deletedWebhookEvents: number;
    deletedTelemetrySamples: number;
    deletedAuxLogs: number;
    vacuumed: boolean;
  } {
    const purgeChat = options?.purgeChatMessages ?? true;
    const pruneWebhooks = options?.pruneOldWebhooks ?? true;
    const pruneTelemetry = options?.pruneOldTelemetry ?? true;
    const shouldVacuum = options?.vacuum ?? true;

    let deletedChatMessages = 0;
    let deletedWebhookEvents = 0;
    let deletedTelemetrySamples = 0;
    let deletedAuxLogs = 0;

    const webhookCutoffIso = new Date(Date.now() - 6 * 60 * 60_000).toISOString();
    const categoryCutoffIso = new Date(Date.now() - 7 * 24 * 60 * 60_000).toISOString();
    const nowIso = new Date().toISOString();

    const tx = this.db.transaction(() => {
      if (purgeChat) {
        const res = options?.broadcasterUserId
          ? this.db
              .prepare('DELETE FROM chat_messages WHERE broadcaster_user_id = ?')
              .run(options.broadcasterUserId)
          : this.db.prepare('DELETE FROM chat_messages').run();
        deletedChatMessages = res.changes;
      }

      if (pruneWebhooks) {
        const res = this.db
          .prepare("DELETE FROM webhook_events WHERE replace(received_at, ' ', 'T') < ?")
          .run(webhookCutoffIso);
        deletedWebhookEvents = res.changes;
      }

      if (pruneTelemetry) {
        if (options?.endedStreamSessionId) {

          const res = this.db
            .prepare(
              `DELETE FROM stream_telemetry_samples
               WHERE stream_session_id = ?
                  OR (broadcaster_user_id = ? AND (stream_session_id IS NULL OR stream_session_id NOT IN (
                    SELECT id FROM stream_sessions WHERE status = 'LIVE'
                  )))`
            )
            .run(options.endedStreamSessionId, options.broadcasterUserId ?? '');
          deletedTelemetrySamples = res.changes;
        } else if (options?.purgeAllOfflineTelemetry) {
          const res = this.db
            .prepare(
              `DELETE FROM stream_telemetry_samples
               WHERE stream_session_id IS NULL
                  OR stream_session_id NOT IN (SELECT id FROM stream_sessions WHERE status = 'LIVE')`
            )
            .run();
          deletedTelemetrySamples = res.changes;
        } else {
          const res = this.db
            .prepare(
              `DELETE FROM stream_telemetry_samples
               WHERE stream_session_id IS NULL
                  OR stream_session_id NOT IN (SELECT id FROM stream_sessions WHERE status = 'LIVE')`
            )
            .run();
          deletedTelemetrySamples = res.changes;
        }
      }

      const amDel = this.db
        .prepare(
          `DELETE FROM automod_logs
           WHERE id NOT IN (SELECT id FROM automod_logs ORDER BY id DESC LIMIT 200)`
        )
        .run();
      const audDel = this.db
        .prepare(
          `DELETE FROM audit_logs
           WHERE id NOT IN (SELECT id FROM audit_logs ORDER BY id DESC LIMIT 300)`
        )
        .run();
      const catDel = this.db
        .prepare("DELETE FROM category_cache WHERE replace(cached_at, ' ', 'T') < ?")
        .run(categoryCutoffIso);
      const oauthDel = this.db
        .prepare("DELETE FROM oauth_states WHERE replace(expires_at, ' ', 'T') < ?")
        .run(nowIso);
      const sessDel = this.db
        .prepare("DELETE FROM sessions WHERE replace(expires_at, ' ', 'T') < ?")
        .run(nowIso);

      deletedAuxLogs = amDel.changes + audDel.changes + catDel.changes + oauthDel.changes + sessDel.changes;
    });
    tx();

    let vacuumed = false;
    if (
      shouldVacuum &&
      this.db.name &&
      this.db.name !== ':memory:' &&
      (deletedChatMessages > 0 || deletedWebhookEvents > 0 || deletedTelemetrySamples > 0 || deletedAuxLogs > 0)
    ) {
      try {
        this.db.pragma('wal_checkpoint(TRUNCATE)');
        this.db.exec('VACUUM');
        vacuumed = true;
      } catch {

      }
    }

    return {
      deletedChatMessages,
      deletedWebhookEvents,
      deletedTelemetrySamples,
      deletedAuxLogs,
      vacuumed,
    };
  }

  getHousekeepingPreview(retentionDays = 30): {
    retentionDays: number;
    cutoffIso: string;
    totalEligibleRows: number;
    breakdown: {
      auditLogs: number;
      automodLogs: number;
      webhookEvents: number;
      moderationEvents: number;
      moderatorActivities: number;
      modeHistory: number;
      inactiveStreamSessions: number;
      oldStreamReports: number;
      oldTelemetrySamples: number;
      oldChatMessages: number;
    };
  } {
    const clampedDays = Math.min(365, Math.max(7, Math.round(Number(retentionDays) || 30)));
    const cutoffIso = new Date(Date.now() - clampedDays * 86_400_000).toISOString();

    const qCount = (sql: string, ...args: unknown[]): number => {
      const row = this.db.prepare(sql).get(...args) as { c?: number } | undefined;
      return Number(row?.c ?? 0);
    };

    const auditLogs = qCount(
      "SELECT COUNT(*) AS c FROM audit_logs WHERE replace(created_at, ' ', 'T') < ?",
      cutoffIso
    );
    const automodLogs = qCount(
      "SELECT COUNT(*) AS c FROM automod_logs WHERE replace(occurred_at, ' ', 'T') < ?",
      cutoffIso
    );
    const webhookEvents = qCount(
      "SELECT COUNT(*) AS c FROM webhook_events WHERE replace(received_at, ' ', 'T') < ?",
      cutoffIso
    );
    const moderationEvents = qCount(
      "SELECT COUNT(*) AS c FROM moderation_events WHERE replace(occurred_at, ' ', 'T') < ?",
      cutoffIso
    );
    const moderatorActivities = qCount(
      "SELECT COUNT(*) AS c FROM moderator_activities WHERE replace(occurred_at, ' ', 'T') < ?",
      cutoffIso
    );
    const modeHistory = qCount(
      "SELECT COUNT(*) AS c FROM mode_history WHERE status != 'ACTIVE' AND replace(COALESCE(ended_at, started_at), ' ', 'T') < ?",
      cutoffIso
    );
    const inactiveStreamSessions = qCount(
      "SELECT COUNT(*) AS c FROM stream_sessions WHERE status = 'ENDED' AND replace(COALESCE(ended_at, started_at), ' ', 'T') < ?",
      cutoffIso
    );
    const oldStreamReports = qCount(
      "SELECT COUNT(*) AS c FROM stream_reports WHERE replace(ended_at, ' ', 'T') < ?",
      cutoffIso
    );
    const oldTelemetrySamples = qCount(
      `SELECT COUNT(*) AS c FROM stream_telemetry_samples
       WHERE (stream_session_id IS NULL OR stream_session_id NOT IN (SELECT id FROM stream_sessions WHERE status = 'LIVE'))
         AND replace(sampled_at, ' ', 'T') < ?`,
      cutoffIso
    );
    const oldChatMessages = qCount(
      "SELECT COUNT(*) AS c FROM chat_messages WHERE replace(sent_at, ' ', 'T') < ?",
      cutoffIso
    );

    const breakdown = {
      auditLogs,
      automodLogs,
      webhookEvents,
      moderationEvents,
      moderatorActivities,
      modeHistory,
      inactiveStreamSessions,
      oldStreamReports,
      oldTelemetrySamples,
      oldChatMessages,
    };

    const totalEligibleRows = Object.values(breakdown).reduce((sum, n) => sum + n, 0);

    return {
      retentionDays: clampedDays,
      cutoffIso,
      totalEligibleRows,
      breakdown,
    };
  }

  runHousekeeping(
    retentionDays = 30,
    dbPath?: string
  ): {
    retentionDays: number;
    cutoffIso: string;
    totalDeletedRows: number;
    breakdown: {
      auditLogs: number;
      automodLogs: number;
      webhookEvents: number;
      moderationEvents: number;
      moderatorActivities: number;
      modeHistory: number;
      inactiveStreamSessions: number;
      oldStreamReports: number;
      oldTelemetrySamples: number;
      oldChatMessages: number;
      expiredAuthAndCache: number;
    };
    bytesBefore: number;
    bytesAfter: number;
    bytesReclaimed: number;
    vacuumed: boolean;
    executedAt: string;
  } {
    const clampedDays = Math.min(365, Math.max(7, Math.round(Number(retentionDays) || 30)));
    const nowIso = new Date().toISOString();
    const cutoffIso = new Date(Date.now() - clampedDays * 86_400_000).toISOString();

    const effectivePath = dbPath ?? this.db.name;
    const bytesBefore = effectivePath ? this.getStorageStats(effectivePath).totalDiskBytes : 0;

    let auditLogs = 0;
    let automodLogs = 0;
    let webhookEvents = 0;
    let moderationEvents = 0;
    let moderatorActivities = 0;
    let modeHistory = 0;
    let inactiveStreamSessions = 0;
    let oldStreamReports = 0;
    let oldTelemetrySamples = 0;
    let oldChatMessages = 0;
    let expiredAuthAndCache = 0;

    const tx = this.db.transaction(() => {
      oldChatMessages = this.db
        .prepare("DELETE FROM chat_messages WHERE replace(sent_at, ' ', 'T') < ?")
        .run(cutoffIso).changes;

      oldTelemetrySamples = this.db
        .prepare(
          `DELETE FROM stream_telemetry_samples
           WHERE (stream_session_id IS NULL OR stream_session_id NOT IN (SELECT id FROM stream_sessions WHERE status = 'LIVE'))
             AND replace(sampled_at, ' ', 'T') < ?`
        )
        .run(cutoffIso).changes;

      oldStreamReports = this.db
        .prepare("DELETE FROM stream_reports WHERE replace(ended_at, ' ', 'T') < ?")
        .run(cutoffIso).changes;

      inactiveStreamSessions = this.db
        .prepare(
          "DELETE FROM stream_sessions WHERE status = 'ENDED' AND replace(COALESCE(ended_at, started_at), ' ', 'T') < ?"
        )
        .run(cutoffIso).changes;

      moderationEvents = this.db
        .prepare("DELETE FROM moderation_events WHERE replace(occurred_at, ' ', 'T') < ?")
        .run(cutoffIso).changes;

      moderatorActivities = this.db
        .prepare("DELETE FROM moderator_activities WHERE replace(occurred_at, ' ', 'T') < ?")
        .run(cutoffIso).changes;

      automodLogs = this.db
        .prepare("DELETE FROM automod_logs WHERE replace(occurred_at, ' ', 'T') < ?")
        .run(cutoffIso).changes;

      webhookEvents = this.db
        .prepare("DELETE FROM webhook_events WHERE replace(received_at, ' ', 'T') < ?")
        .run(cutoffIso).changes;

      modeHistory = this.db
        .prepare(
          "DELETE FROM mode_history WHERE status != 'ACTIVE' AND replace(COALESCE(ended_at, started_at), ' ', 'T') < ?"
        )
        .run(cutoffIso).changes;

      auditLogs = this.db
        .prepare("DELETE FROM audit_logs WHERE replace(created_at, ' ', 'T') < ?")
        .run(cutoffIso).changes;

      const catDel = this.db
        .prepare("DELETE FROM category_cache WHERE replace(cached_at, ' ', 'T') < ?")
        .run(cutoffIso).changes;
      const oauthDel = this.db
        .prepare("DELETE FROM oauth_states WHERE replace(expires_at, ' ', 'T') < ?")
        .run(nowIso).changes;
      const sessDel = this.db
        .prepare("DELETE FROM sessions WHERE replace(expires_at, ' ', 'T') < ?")
        .run(nowIso).changes;

      expiredAuthAndCache = catDel + oauthDel + sessDel;
    });
    tx();

    const breakdown = {
      auditLogs,
      automodLogs,
      webhookEvents,
      moderationEvents,
      moderatorActivities,
      modeHistory,
      inactiveStreamSessions,
      oldStreamReports,
      oldTelemetrySamples,
      oldChatMessages,
      expiredAuthAndCache,
    };

    const totalDeletedRows = Object.values(breakdown).reduce((sum, n) => sum + n, 0);

    let vacuumed = false;
    if (this.db.name && this.db.name !== ':memory:') {
      try {
        this.db.pragma('wal_checkpoint(TRUNCATE)');
        this.db.exec('VACUUM');
        vacuumed = true;
      } catch {

      }
    }

    const bytesAfter = effectivePath ? this.getStorageStats(effectivePath).totalDiskBytes : 0;
    const bytesReclaimed = Math.max(0, bytesBefore - bytesAfter);

    return {
      retentionDays: clampedDays,
      cutoffIso,
      totalDeletedRows,
      breakdown,
      bytesBefore,
      bytesAfter,
      bytesReclaimed,
      vacuumed,
      executedAt: nowIso,
    };
  }

  resetTestDataKeepModerators(): {
    deletedModerationEvents: number;
    deletedModeratorActivities: number;
    deletedAttendanceRows: number;
    deletedStreamSessions: number;
    deletedStreamReports: number;
    deletedTelemetrySamples: number;
    deletedChatMessages: number;
    deletedAutomodLogs: number;
    deletedWebhookEvents: number;
    deletedModeHistory: number;
    preservedModeratorsCount: number;
    vacuumed: boolean;
  } {
    let deletedModerationEvents = 0;
    let deletedModeratorActivities = 0;
    let deletedAttendanceRows = 0;
    let deletedStreamSessions = 0;
    let deletedStreamReports = 0;
    let deletedTelemetrySamples = 0;
    let deletedChatMessages = 0;
    let deletedAutomodLogs = 0;
    let deletedWebhookEvents = 0;
    let deletedModeHistory = 0;
    let preservedModeratorsCount = 0;

    const tx = this.db.transaction(() => {
      deletedModerationEvents = this.db.prepare('DELETE FROM moderation_events').run().changes;
      deletedModeratorActivities = this.db.prepare('DELETE FROM moderator_activities').run().changes;
      deletedAttendanceRows = this.db.prepare('DELETE FROM moderator_stream_attendance').run().changes;
      deletedStreamReports = this.db.prepare('DELETE FROM stream_reports').run().changes;
      deletedTelemetrySamples = this.db.prepare('DELETE FROM stream_telemetry_samples').run().changes;
      deletedStreamSessions = this.db.prepare('DELETE FROM stream_sessions').run().changes;
      deletedChatMessages = this.db.prepare('DELETE FROM chat_messages').run().changes;
      deletedAutomodLogs = this.db.prepare('DELETE FROM automod_logs').run().changes;
      deletedWebhookEvents = this.db.prepare('DELETE FROM webhook_events').run().changes;
      deletedModeHistory = this.db.prepare('DELETE FROM mode_history').run().changes;

      this.db
        .prepare(
          `UPDATE moderators
           SET chat_message_count = 0,
               moderation_action_count = 0,
               last_activity_at = NULL,
               last_activity_type = NULL,
               inactivity_alert_active = 0,
               inactivity_alerted_at = NULL,
               updated_at = datetime('now')`
        )
        .run();

      this.db
        .prepare('UPDATE automod_word_rules SET trigger_count = 0, last_triggered_at = NULL')
        .run();

      this.db
        .prepare('UPDATE target_channels SET is_live = 0, viewer_count = 0, stream_started_at = NULL')
        .run();

      preservedModeratorsCount = (
        this.db.prepare('SELECT COUNT(*) AS c FROM moderators').get() as { c: number }
      ).c;
    });
    tx();

    let vacuumed = false;
    if (this.db.name && this.db.name !== ':memory:') {
      try {
        this.db.pragma('wal_checkpoint(TRUNCATE)');
        this.db.exec('VACUUM');
        vacuumed = true;
      } catch {

      }
    }

    this.realtime.emit('chat:cleared', { reason: 'TEST_DATA_RESET', deletedChatMessages });
    this.realtime.emit('target_channel:updated', { reason: 'TEST_DATA_RESET' });

    return {
      deletedModerationEvents,
      deletedModeratorActivities,
      deletedAttendanceRows,
      deletedStreamSessions,
      deletedStreamReports,
      deletedTelemetrySamples,
      deletedChatMessages,
      deletedAutomodLogs,
      deletedWebhookEvents,
      deletedModeHistory,
      preservedModeratorsCount,
      vacuumed,
    };
  }

  getActiveStreamSession(broadcasterUserId: string, nowMs = Date.now()): StreamSessionSummary | null {
    const row = this.db
      .prepare(
        `SELECT * FROM stream_sessions
         WHERE broadcaster_user_id = ? AND status = 'LIVE'
         ORDER BY started_at DESC, id DESC
         LIMIT 1`
      )
      .get(broadcasterUserId) as StreamSessionRow | undefined;
    if (!row) return null;
    return this.mapStreamSession(row, nowMs);
  }

  startStreamSession(params: {
    broadcasterUserId: string;
    channelSlug?: string | null;
    streamTitle?: string | null;
    categoryName?: string | null;
    startedAt?: string;
    source?: 'webhook' | 'sync' | 'manual';
  }): StreamSessionSummary {
    const normalizedIncomingStart = params.startedAt ? toCanonicalUtcIso(params.startedAt) : null;
    const existing = this.getActiveStreamSession(params.broadcasterUserId);
    if (existing) {
      const existingStartMs = parseIsoMs(existing.startedAt);
      const incomingStartMs = normalizedIncomingStart ? parseIsoMs(normalizedIncomingStart) : NaN;
      const earlierStartedAt =
        normalizedIncomingStart &&
        Number.isFinite(incomingStartMs) &&
        (!Number.isFinite(existingStartMs) || incomingStartMs < existingStartMs)
          ? normalizedIncomingStart
          : null;

      if (params.streamTitle || params.categoryName || earlierStartedAt) {
        this.db
          .prepare(
            `UPDATE stream_sessions
             SET stream_title = COALESCE(?, stream_title),
                 category_name = COALESCE(?, category_name),
                 started_at = COALESCE(?, started_at)
             WHERE id = ?`
          )
          .run(params.streamTitle ?? null, params.categoryName ?? null, earlierStartedAt, existing.id);
      }
      return this.getActiveStreamSession(params.broadcasterUserId) ?? existing;
    }

    const startedAt = normalizedIncomingStart ?? new Date().toISOString();
    const res = this.db
      .prepare(
        `INSERT INTO stream_sessions (
           broadcaster_user_id, channel_slug, stream_title, category_name, started_at, status, source
         ) VALUES (?, ?, ?, ?, ?, 'LIVE', ?)`
      )
      .run(
        params.broadcasterUserId,
        params.channelSlug ?? null,
        params.streamTitle ?? null,
        params.categoryName ?? null,
        startedAt,
        params.source ?? 'webhook'
      );

    const created = this.db
      .prepare('SELECT * FROM stream_sessions WHERE id = ?')
      .get(Number(res.lastInsertRowid)) as StreamSessionRow;

    const mapped = this.mapStreamSession(created);
    this.realtime.emit('target_channel:updated', {
      broadcasterUserId: params.broadcasterUserId,
      isLive: true,
      activeStreamSession: mapped,
    });
    return mapped;
  }

  endStreamSession(broadcasterUserId: string, endedAt?: string): StreamSessionSummary | null {
    const active = this.db
      .prepare(
        `SELECT * FROM stream_sessions
         WHERE broadcaster_user_id = ? AND status = 'LIVE'
         ORDER BY started_at DESC, id DESC
         LIMIT 1`
      )
      .get(broadcasterUserId) as StreamSessionRow | undefined;
    if (!active) return null;

    const endIso = toCanonicalUtcIso(endedAt, Date.now());
    const endMs = parseIsoMs(endIso);
    const startMs = parseIsoMs(active.started_at);
    const durationMin = Math.max(1, Math.round((Math.max(0, endMs - startMs) / 60_000) * 10) / 10);

    const attendees = this.db
      .prepare('SELECT * FROM moderator_stream_attendance WHERE stream_session_id = ?')
      .all(active.id) as AttendanceDbRow[];

    const tx = this.db.transaction(() => {
      for (const att of attendees) {
        const finalized = computeEffectiveAttendedMinutes(att, durationMin, true, endMs);
        this.db
          .prepare('UPDATE moderator_stream_attendance SET active_minutes = ? WHERE id = ?')
          .run(finalized, att.id);
      }
      this.db
        .prepare(
          `UPDATE stream_sessions
           SET status = 'ENDED', ended_at = ?, duration_minutes = ?
           WHERE id = ?`
        )
        .run(endIso, durationMin, active.id);

      this.db
        .prepare(
          `UPDATE target_channels
           SET is_live = 0, viewer_count = 0, stream_started_at = NULL, updated_at = datetime('now')
           WHERE broadcaster_user_id = ?`
        )
        .run(broadcasterUserId);

      this.db
        .prepare(
          `UPDATE moderators
           SET inactivity_alert_active = 0, updated_at = datetime('now')
           WHERE broadcaster_user_id = ? AND inactivity_alert_active = 1`
        )
        .run(broadcasterUserId);
    });
    tx();

    const savedReport = this.generateAndSaveStreamReport(active.id, endIso, durationMin);

    const cleanup = this.cleanupStorage({
      broadcasterUserId,
      endedStreamSessionId: active.id,
      purgeChatMessages: true,
      pruneOldWebhooks: true,
      pruneOldTelemetry: true,
      vacuum: true,
    });

    if (cleanup.deletedChatMessages > 0) {
      this.realtime.emit('chat:cleared', {
        broadcasterUserId,
        reason: 'STREAM_ENDED',
        deletedChatMessages: cleanup.deletedChatMessages,
      });
    }

    if (savedReport) {
      this.realtime.emit('stream:report_created', {
        broadcasterUserId,
        report: savedReport,
      });
    }

    const endedRow = this.db.prepare('SELECT * FROM stream_sessions WHERE id = ?').get(active.id) as StreamSessionRow;
    const mapped = this.mapStreamSession(endedRow, endMs);
    this.realtime.emit('target_channel:updated', {
      broadcasterUserId,
      isLive: false,
      endedStreamSession: mapped,
      streamReportId: savedReport?.id ?? null,
    });
    return mapped;
  }

  private generateAndSaveStreamReport(
    sessionId: number,
    endIso: string,
    durationMin: number
  ): StreamReportRecord | null {
    const reportPayload = this.getStreamSessionReport(sessionId);
    if (!reportPayload) return null;

    const { session, attendees, summary } = reportPayload;
    const startFilter = new Date(parseIsoMs(session.startedAt) - 1000).toISOString();
    const endFilter = new Date(parseIsoMs(endIso) + 1000).toISOString();

    const viewerAgg = this.db
      .prepare(
        `SELECT MAX(viewer_count) AS peak_viewers,
                AVG(viewer_count) AS avg_viewers
         FROM stream_telemetry_samples
         WHERE broadcaster_user_id = ?
           AND (
             stream_session_id = ?
             OR (replace(sampled_at, ' ', 'T') >= ? AND replace(sampled_at, ' ', 'T') <= ? AND is_live = 1)
           )`
      )
      .get(session.broadcasterUserId, sessionId, startFilter, endFilter) as {
      peak_viewers: number | null;
      avg_viewers: number | null;
    };

    const chatAgg = this.db
      .prepare(
        `SELECT COUNT(*) AS total_messages,
                COUNT(DISTINCT sender_kick_id) AS unique_chatters
         FROM chat_messages
         WHERE broadcaster_user_id = ?
           AND replace(sent_at, ' ', 'T') >= ?
           AND replace(sent_at, ' ', 'T') <= ?`
      )
      .get(session.broadcasterUserId, startFilter, endFilter) as {
      total_messages: number;
      unique_chatters: number;
    };

    const modEvAgg = this.db
      .prepare(
        `SELECT
           SUM(CASE WHEN action_type = 'BAN' THEN 1 ELSE 0 END) AS bans,
           SUM(CASE WHEN action_type = 'TIMEOUT' THEN 1 ELSE 0 END) AS timeouts,
           SUM(CASE WHEN action_type = 'DELETE_MESSAGE' THEN 1 ELSE 0 END) AS deletes,
           SUM(CASE WHEN action_type = 'UNBAN' THEN 1 ELSE 0 END) AS unbans
         FROM moderation_events
         WHERE broadcaster_user_id = ?
           AND result = 'SUCCESS'
           AND replace(occurred_at, ' ', 'T') >= ?
           AND replace(occurred_at, ' ', 'T') <= ?`
      )
      .get(session.broadcasterUserId, startFilter, endFilter) as {
      bans: number | null;
      timeouts: number | null;
      deletes: number | null;
      unbans: number | null;
    };

    const attBans = attendees.reduce((s, a) => s + a.bansCount, 0);
    const attTimeouts = attendees.reduce((s, a) => s + a.timeoutsCount, 0);
    const attDeletes = attendees.reduce((s, a) => s + a.deletesCount, 0);
    const attUnbans = attendees.reduce((s, a) => s + a.unbansCount, 0);

    const bansCount = Math.max(Number(modEvAgg.bans || 0), attBans);
    const timeoutsCount = Math.max(Number(modEvAgg.timeouts || 0), attTimeouts);
    const deletesCount = Math.max(Number(modEvAgg.deletes || 0), attDeletes);
    const unbansCount = Math.max(Number(modEvAgg.unbans || 0), attUnbans);
    const totalModActions = bansCount + timeoutsCount + deletesCount + unbansCount;

    const totalMessages = Math.max(
      Number(chatAgg.total_messages || 0),
      attendees.reduce((s, a) => s + a.messagesCount, 0)
    );
    const uniqueChatters = Number(chatAgg.unique_chatters || 0);
    const peakViewers = Math.max(0, Math.round(Number(viewerAgg.peak_viewers || 0)));
    const avgViewers = Math.max(0, Math.round(Number(viewerAgg.avg_viewers || 0)));

    this.db
      .prepare(
        `INSERT INTO stream_reports (
           stream_session_id, broadcaster_user_id, channel_slug, stream_title, category_name,
           started_at, ended_at, duration_minutes, peak_viewers, avg_viewers,
           total_messages, unique_chatters, total_mod_actions,
           bans_count, timeouts_count, deletes_count, unbans_count,
           total_tracked_mods, present_mods_count, absent_mods_count, avg_attendance_percent,
           attendees_json
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(stream_session_id) DO UPDATE SET
           ended_at = excluded.ended_at,
           duration_minutes = excluded.duration_minutes,
           peak_viewers = excluded.peak_viewers,
           avg_viewers = excluded.avg_viewers,
           total_messages = excluded.total_messages,
           unique_chatters = excluded.unique_chatters,
           total_mod_actions = excluded.total_mod_actions,
           bans_count = excluded.bans_count,
           timeouts_count = excluded.timeouts_count,
           deletes_count = excluded.deletes_count,
           unbans_count = excluded.unbans_count,
           total_tracked_mods = excluded.total_tracked_mods,
           present_mods_count = excluded.present_mods_count,
           absent_mods_count = excluded.absent_mods_count,
           avg_attendance_percent = excluded.avg_attendance_percent,
           attendees_json = excluded.attendees_json`
      )
      .run(
        sessionId,
        session.broadcasterUserId,
        session.channelSlug,
        session.streamTitle,
        session.categoryName,
        session.startedAt,
        endIso,
        durationMin,
        peakViewers,
        avgViewers,
        totalMessages,
        uniqueChatters,
        totalModActions,
        bansCount,
        timeoutsCount,
        deletesCount,
        unbansCount,
        summary.totalTrackedMods,
        summary.presentModsCount,
        summary.absentModsCount,
        summary.avgAttendancePercent,
        JSON.stringify(attendees)
      );

    const row = this.db
      .prepare('SELECT * FROM stream_reports WHERE stream_session_id = ?')
      .get(sessionId) as Record<string, unknown> | undefined;
    return row ? this.mapStreamReportRow(row) : null;
  }

  private mapStreamReportRow(r: Record<string, unknown>): StreamReportRecord {
    const parsedAttendees = safeParse(String(r.attendees_json ?? '[]'));
    return {
      id: Number(r.id),
      streamSessionId: r.stream_session_id != null ? Number(r.stream_session_id) : null,
      broadcasterUserId: String(r.broadcaster_user_id),
      channelSlug: r.channel_slug ? String(r.channel_slug) : null,
      streamTitle: r.stream_title ? String(r.stream_title) : null,
      categoryName: r.category_name ? String(r.category_name) : null,
      startedAt: String(r.started_at),
      endedAt: String(r.ended_at),
      durationMinutes: Number(r.duration_minutes || 0),
      peakViewers: Number(r.peak_viewers || 0),
      avgViewers: Number(r.avg_viewers || 0),
      totalMessages: Number(r.total_messages || 0),
      uniqueChatters: Number(r.unique_chatters || 0),
      totalModActions: Number(r.total_mod_actions || 0),
      bansCount: Number(r.bans_count || 0),
      timeoutsCount: Number(r.timeouts_count || 0),
      deletesCount: Number(r.deletes_count || 0),
      unbansCount: Number(r.unbans_count || 0),
      totalTrackedMods: Number(r.total_tracked_mods || 0),
      presentModsCount: Number(r.present_mods_count || 0),
      absentModsCount: Number(r.absent_mods_count || 0),
      avgAttendancePercent: Number(r.avg_attendance_percent || 0),
      attendees: Array.isArray(parsedAttendees) ? (parsedAttendees as StreamAttendanceRow[]) : [],
      createdAt: String(r.created_at),
    };
  }

  listStreamReports(broadcasterUserId?: string, limit = 50): StreamReportRecord[] {
    const capped = Math.min(Math.max(limit, 1), 100);
    const rows = broadcasterUserId
      ? (this.db
          .prepare(
            `SELECT * FROM stream_reports
             WHERE broadcaster_user_id = ?
             ORDER BY ended_at DESC, id DESC
             LIMIT ?`
          )
          .all(broadcasterUserId, capped) as Array<Record<string, unknown>>)
      : (this.db
          .prepare('SELECT * FROM stream_reports ORDER BY ended_at DESC, id DESC LIMIT ?')
          .all(capped) as Array<Record<string, unknown>>);
    return rows.map((r) => this.mapStreamReportRow(r));
  }

  getStreamReportById(reportId: number): StreamReportRecord | null {
    const row = this.db
      .prepare('SELECT * FROM stream_reports WHERE id = ?')
      .get(reportId) as Record<string, unknown> | undefined;
    return row ? this.mapStreamReportRow(row) : null;
  }

  deleteStreamReport(reportId: number): boolean {
    const res = this.db.prepare('DELETE FROM stream_reports WHERE id = ?').run(reportId);
    return res.changes > 0;
  }

  exportStreamReportText(
    reportId: number,
    options?: { scope?: 'full' | 'stream' | 'mods'; lang?: 'ar' | 'en' }
  ): { filename: string; text: string } | null {
    const report = this.getStreamReportById(reportId);
    if (!report) return null;

    const scope = options?.scope ?? 'full';
    const isAr = (options?.lang ?? 'ar') === 'ar';

    const fmtDuration = (minutes: number): string => {
      const total = Math.max(0, Math.round(minutes));
      const h = Math.floor(total / 60);
      const m = total % 60;
      if (isAr) {
        if (h === 0) return `${m} دقيقة`;
        if (m === 0) return `${h} ساعة`;
        return `${h} ساعة و ${m} دقيقة`;
      }
      if (h === 0) return `${m}m`;
      if (m === 0) return `${h}h`;
      return `${h}h ${m}m`;
    };

    const fmtStamp = (iso: string): string => {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return iso;
      return d.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
    };

    const lines: string[] = [];
    const titleLabel = report.streamTitle || (isAr ? `بث #${report.id}` : `Stream #${report.id}`);

    if (scope === 'full' || scope === 'stream') {
      if (isAr) {
        lines.push(`📊 تقرير البث #${report.id} — ${titleLabel}`);
        if (report.channelSlug) lines.push(`القناة: kick.com/${report.channelSlug}`);
        if (report.categoryName) lines.push(`التصنيف: ${report.categoryName}`);
        lines.push(`البداية: ${fmtStamp(report.startedAt)}`);
        lines.push(`النهاية: ${fmtStamp(report.endedAt)}`);
        lines.push(`المدة: ${fmtDuration(report.durationMinutes)}`);
        lines.push('──────────────────────────');
        lines.push(`👁️ ذروة المشاهدين: ${report.peakViewers.toLocaleString('en-US')}`);
        lines.push(`📈 متوسط المشاهدين: ${report.avgViewers.toLocaleString('en-US')}`);
        lines.push(`💬 إجمالي رسائل الشات: ${report.totalMessages.toLocaleString('en-US')}`);
        lines.push(`👥 المشاركون في الشات: ${report.uniqueChatters.toLocaleString('en-US')}`);
        lines.push(
          `🛡️ الإجراءات الإشرافية: ${report.totalModActions} (تايم أوت: ${report.timeoutsCount} | بان: ${report.bansCount} | حذف: ${report.deletesCount} | فك حظر: ${report.unbansCount})`
        );
      } else {
        lines.push(`📊 Stream Report #${report.id} — ${titleLabel}`);
        if (report.channelSlug) lines.push(`Channel: kick.com/${report.channelSlug}`);
        if (report.categoryName) lines.push(`Category: ${report.categoryName}`);
        lines.push(`Started: ${fmtStamp(report.startedAt)}`);
        lines.push(`Ended: ${fmtStamp(report.endedAt)}`);
        lines.push(`Duration: ${fmtDuration(report.durationMinutes)}`);
        lines.push('──────────────────────────');
        lines.push(`👁️ Peak Viewers: ${report.peakViewers.toLocaleString('en-US')}`);
        lines.push(`📈 Avg Viewers: ${report.avgViewers.toLocaleString('en-US')}`);
        lines.push(`💬 Total Chat Messages: ${report.totalMessages.toLocaleString('en-US')}`);
        lines.push(`👥 Unique Chatters: ${report.uniqueChatters.toLocaleString('en-US')}`);
        lines.push(
          `🛡️ Moderation Actions: ${report.totalModActions} (Timeouts: ${report.timeoutsCount} | Bans: ${report.bansCount} | Deletes: ${report.deletesCount} | Unbans: ${report.unbansCount})`
        );
      }
    }

    if (scope === 'full') {
      lines.push('');
    }

    if (scope === 'full' || scope === 'mods') {
      const present = report.attendees
        .filter((a) => a.attended)
        .sort((a, b) => b.attendedMinutes - a.attendedMinutes || b.totalModActions - a.totalModActions);
      const absent = report.attendees.filter((a) => !a.attended);

      if (isAr) {
        lines.push(`📋 تقرير المشرفين وكشف الحضور — ${titleLabel}`);
        lines.push(
          `الحاضرون: ${report.presentModsCount} / ${report.totalTrackedMods} | الغائبون: ${report.absentModsCount} | متوسط الحضور: ${report.avgAttendancePercent}%`
        );
        lines.push('──────────────────────────');
        if (present.length > 0) {
          lines.push('✅ الحاضرون:');
          present.forEach((m, idx) => {
            const name = m.displayName ? `${m.displayName} (@${m.username})` : `@${m.username}`;
            lines.push(
              `${idx + 1}. ${name} — ${fmtDuration(m.attendedMinutes)} (${m.attendancePercent}%) | رسائل: ${m.messagesCount} | تايم: ${m.timeoutsCount} | بان: ${m.bansCount} | حذف: ${m.deletesCount}`
            );
          });
        } else {
          lines.push('✅ الحاضرون: لا يوجد مشرفون حاضرون في هذا البث.');
        }
        if (absent.length > 0) {
          lines.push('');
          lines.push(`❌ الغائبون (${absent.length}):`);
          lines.push(absent.map((m) => `@${m.username}`).join(' ، '));
        }
      } else {
        lines.push(`📋 Moderators Attendance & Actions Report — ${titleLabel}`);
        lines.push(
          `Present: ${report.presentModsCount}/${report.totalTrackedMods} | Absent: ${report.absentModsCount} | Avg Attendance: ${report.avgAttendancePercent}%`
        );
        lines.push('──────────────────────────');
        if (present.length > 0) {
          lines.push('✅ Present Moderators:');
          present.forEach((m, idx) => {
            const name = m.displayName ? `${m.displayName} (@${m.username})` : `@${m.username}`;
            lines.push(
              `${idx + 1}. ${name} — ${fmtDuration(m.attendedMinutes)} (${m.attendancePercent}%) | Msgs: ${m.messagesCount} | TO: ${m.timeoutsCount} | Bans: ${m.bansCount} | Del: ${m.deletesCount}`
            );
          });
        } else {
          lines.push('✅ Present Moderators: None recorded.');
        }
        if (absent.length > 0) {
          lines.push('');
          lines.push(`❌ Absent (${absent.length}):`);
          lines.push(absent.map((m) => `@${m.username}`).join(', '));
        }
      }
    }

    const scopeSuffix = scope === 'full' ? 'full' : scope === 'stream' ? 'stream' : 'moderators';
    const filename = `stream-report-${report.id}-${scopeSuffix}-${report.startedAt.slice(0, 10)}.txt`;
    return { filename, text: lines.join('\n') };
  }

  exportStreamReportCsv(reportId: number): { filename: string; csv: string } | null {
    const report = this.getStreamReportById(reportId);
    if (!report) return null;

    const esc = (v: unknown) => {
      const raw = String(v ?? '');
      const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const lines: string[] = [
      ['Section', 'Stream Title', 'Category', 'Started At', 'Ended At', 'Duration (min)', 'Peak Viewers', 'Avg Viewers', 'Messages', 'Unique Chatters', 'Bans', 'Timeouts', 'Deletes', 'Unbans', 'Present Mods', 'Absent Mods', 'Avg Attendance %'].map(esc).join(','),
      [
        'STREAM_SUMMARY',
        report.streamTitle || `Stream #${report.id}`,
        report.categoryName || '',
        report.startedAt,
        report.endedAt,
        report.durationMinutes,
        report.peakViewers,
        report.avgViewers,
        report.totalMessages,
        report.uniqueChatters,
        report.bansCount,
        report.timeoutsCount,
        report.deletesCount,
        report.unbansCount,
        report.presentModsCount,
        report.absentModsCount,
        report.avgAttendancePercent,
      ].map(esc).join(','),
      '',
      ['Moderator', 'Kick User ID', 'Attended', 'Attended Minutes', 'Attendance %', 'Messages', 'Bans', 'Timeouts', 'Deleted Messages', 'Unbans', 'Total Actions', 'First Seen', 'Last Seen'].map(esc).join(','),
      ...report.attendees.map((a) =>
        [
          a.username,
          a.kickUserId,
          a.attended ? 'PRESENT' : 'ABSENT',
          a.attendedMinutes,
          a.attendancePercent,
          a.messagesCount,
          a.bansCount,
          a.timeoutsCount,
          a.deletesCount,
          a.unbansCount,
          a.totalModActions,
          a.firstSeenAt ?? '',
          a.lastSeenAt ?? '',
        ].map(esc).join(',')
      ),
    ];

    const safeDate = report.startedAt.slice(0, 10);
    return {
      filename: `stream-report-${report.id}-${safeDate}.csv`,
      csv: `\uFEFF${lines.join('\n')}`,
    };
  }

  listStreamSessions(broadcasterUserId?: string, limit = 15): StreamSessionSummary[] {
    const rows = broadcasterUserId
      ? (this.db
          .prepare(
            `SELECT * FROM stream_sessions
             WHERE broadcaster_user_id = ?
             ORDER BY started_at DESC, id DESC
             LIMIT ?`
          )
          .all(broadcasterUserId, Math.min(Math.max(limit, 1), 50)) as StreamSessionRow[])
      : (this.db
          .prepare('SELECT * FROM stream_sessions ORDER BY started_at DESC, id DESC LIMIT ?')
          .all(Math.min(Math.max(limit, 1), 50)) as StreamSessionRow[]);

    const nowMs = Date.now();
    return rows.map((r) => this.mapStreamSession(r, nowMs));
  }

  getStreamSessionReport(sessionId: number): {
    session: StreamSessionSummary;
    attendees: StreamAttendanceRow[];
    summary: {
      totalTrackedMods: number;
      presentModsCount: number;
      absentModsCount: number;
      avgAttendancePercent: number;
    };
  } | null {
    const sessionRow = this.db.prepare('SELECT * FROM stream_sessions WHERE id = ?').get(sessionId) as
      | StreamSessionRow
      | undefined;
    if (!sessionRow) return null;

    const nowMs = Date.now();
    const session = this.mapStreamSession(sessionRow, nowMs);
    const isLive = session.status === 'LIVE';

    const allMods = this.db
      .prepare('SELECT * FROM moderators WHERE broadcaster_user_id = ? ORDER BY username ASC')
      .all(session.broadcasterUserId) as ModeratorRow[];

    const attRows = this.db
      .prepare('SELECT * FROM moderator_stream_attendance WHERE stream_session_id = ?')
      .all(sessionId) as AttendanceDbRow[];
    const attMap = new Map<number, AttendanceDbRow>();
    for (const a of attRows) attMap.set(a.moderator_id, a);

    const attendees: StreamAttendanceRow[] = allMods.map((mod) => {
      const att = attMap.get(mod.id);
      if (!att) {
        return {
          moderatorId: mod.id,
          kickUserId: mod.kick_user_id,
          username: mod.username,
          displayName: mod.display_name,
          avatarUrl: mod.avatar_url,
          attended: false,
          firstSeenAt: null,
          lastSeenAt: null,
          attendedMinutes: 0,
          attendancePercent: 0,
          messagesCount: 0,
          bansCount: 0,
          timeoutsCount: 0,
          deletesCount: 0,
          unbansCount: 0,
          totalModActions: 0,
        };
      }

      const attendedMinutes = computeEffectiveAttendedMinutes(att, session.durationMinutes, isLive, nowMs);
      const attendancePercent = Math.min(100, Math.round((attendedMinutes / Math.max(1, session.durationMinutes)) * 100));
      return {
        moderatorId: mod.id,
        kickUserId: mod.kick_user_id,
        username: mod.username,
        displayName: mod.display_name,
        avatarUrl: mod.avatar_url,
        attended: true,
        firstSeenAt: att.first_seen_at,
        lastSeenAt: att.last_seen_at,
        attendedMinutes,
        attendancePercent,
        messagesCount: att.messages_count,
        bansCount: att.bans_count,
        timeoutsCount: att.timeouts_count,
        deletesCount: att.deletes_count,
        unbansCount: att.unbans_count,
        totalModActions: att.bans_count + att.timeouts_count + att.deletes_count + att.unbans_count,
      };
    });

    attendees.sort((a, b) => {
      if (a.attended !== b.attended) return a.attended ? -1 : 1;
      if (b.attendedMinutes !== a.attendedMinutes) return b.attendedMinutes - a.attendedMinutes;
      return b.messagesCount + b.totalModActions - (a.messagesCount + a.totalModActions);
    });

    const presentModsCount = attendees.filter((a) => a.attended).length;
    const avgAttendancePercent =
      presentModsCount > 0
        ? Math.round(
            attendees.filter((a) => a.attended).reduce((sum, a) => sum + a.attendancePercent, 0) / presentModsCount
          )
        : 0;

    return {
      session,
      attendees,
      summary: {
        totalTrackedMods: attendees.length,
        presentModsCount,
        absentModsCount: Math.max(0, attendees.length - presentModsCount),
        avgAttendancePercent,
      },
    };
  }

  getModeratorAttendanceHistory(moderatorId: number, limit = 25): ModeratorAttendanceHistoryEntry[] {
    const rows = this.db
      .prepare(
        `SELECT a.*, s.stream_title, s.category_name, s.started_at, s.ended_at, s.duration_minutes, s.status
         FROM moderator_stream_attendance a
         JOIN stream_sessions s ON s.id = a.stream_session_id
         WHERE a.moderator_id = ?
         ORDER BY s.started_at DESC, s.id DESC
         LIMIT ?`
      )
      .all(moderatorId, Math.min(Math.max(limit, 1), 100)) as Array<
      AttendanceDbRow & {
        stream_title: string | null;
        category_name: string | null;
        started_at: string;
        ended_at: string | null;
        duration_minutes: number | null;
        status: 'LIVE' | 'ENDED';
      }
    >;

    const nowMs = Date.now();
    return rows.map((r) => {
      const streamDurationMinutes = computeStreamDurationMinutes(r, nowMs);
      const attendedMinutes = computeEffectiveAttendedMinutes(r, streamDurationMinutes, r.status === 'LIVE', nowMs);
      const attendancePercent = Math.min(100, Math.round((attendedMinutes / Math.max(1, streamDurationMinutes)) * 100));
      return {
        streamSessionId: r.stream_session_id,
        streamTitle: r.stream_title,
        categoryName: r.category_name,
        startedAt: r.started_at,
        endedAt: r.ended_at,
        status: r.status,
        streamDurationMinutes,
        firstSeenAt: r.first_seen_at,
        lastSeenAt: r.last_seen_at,
        attendedMinutes,
        attendancePercent,
        messagesCount: r.messages_count,
        bansCount: r.bans_count,
        timeoutsCount: r.timeouts_count,
        deletesCount: r.deletes_count,
        unbansCount: r.unbans_count,
      };
    });
  }

  private mapStreamSession(row: StreamSessionRow, nowMs = Date.now()): StreamSessionSummary {
    const durationMinutes = computeStreamDurationMinutes(row, nowMs);
    const agg = this.db
      .prepare(
        `SELECT COUNT(*) AS mods_count,
                COALESCE(SUM(messages_count), 0) AS msgs,
                COALESCE(SUM(bans_count + timeouts_count + deletes_count + unbans_count), 0) AS actions
         FROM moderator_stream_attendance
         WHERE stream_session_id = ?`
      )
      .get(row.id) as { mods_count: number; msgs: number; actions: number };

    return {
      id: row.id,
      broadcasterUserId: row.broadcaster_user_id,
      channelSlug: row.channel_slug,
      streamTitle: row.stream_title,
      categoryName: row.category_name,
      startedAt: row.started_at,
      endedAt: row.ended_at,
      durationMinutes,
      status: row.status,
      source: row.source,
      attendedModeratorsCount: agg.mods_count,
      totalMessages: agg.msgs,
      totalModActions: agg.actions,
    };
  }

  private buildEnrichedSummaries(
    rows: ModeratorRow[],
    activeMin: number,
    inactiveAlertMin: number,
    nowMs = Date.now()
  ): ModeratorSummary[] {
    if (rows.length === 0) return [];

    const broadcasterIds = Array.from(new Set(rows.map((r) => r.broadcaster_user_id)));
    const activeSessionByBroadcaster = new Map<string, StreamSessionRow>();
    const lastEndedSessionByBroadcaster = new Map<string, StreamSessionRow>();
    const explicitlyOfflineByBroadcaster = new Map<string, boolean>();
    const totalStreamsByBroadcaster = new Map<string, number>();

    for (const bid of broadcasterIds) {
      const live = this.db
        .prepare(
          `SELECT * FROM stream_sessions
           WHERE broadcaster_user_id = ? AND status = 'LIVE'
           ORDER BY started_at DESC, id DESC LIMIT 1`
        )
        .get(bid) as StreamSessionRow | undefined;
      if (live) {
        activeSessionByBroadcaster.set(bid, live);
        explicitlyOfflineByBroadcaster.set(bid, false);
      } else {
        explicitlyOfflineByBroadcaster.set(bid, this.isChannelExplicitlyOffline(bid));
        const lastEnded = this.db
          .prepare(
            `SELECT * FROM stream_sessions
             WHERE broadcaster_user_id = ? AND status = 'ENDED'
             ORDER BY ended_at DESC, id DESC LIMIT 1`
          )
          .get(bid) as StreamSessionRow | undefined;
        if (lastEnded) lastEndedSessionByBroadcaster.set(bid, lastEnded);
      }

      const countRow = this.db
        .prepare('SELECT COUNT(*) AS count FROM stream_sessions WHERE broadcaster_user_id = ?')
        .get(bid) as { count: number };
      totalStreamsByBroadcaster.set(bid, countRow.count);
    }

    const rawSummaries: ModeratorSummary[] = rows.map((row) => {
      const activeSession = activeSessionByBroadcaster.get(row.broadcaster_user_id);
      const isChannelOffline = !activeSession && (explicitlyOfflineByBroadcaster.get(row.broadcaster_user_id) ?? false);
      const lastEnded = lastEndedSessionByBroadcaster.get(row.broadcaster_user_id);

      const rawComputed = computeModeratorStatus(row.last_activity_at, activeMin, inactiveAlertMin, nowMs);
      const computed = isChannelOffline
        ? {
            status: 'STREAM_OFFLINE' as ModeratorActivityStatus,
            minutesSinceLastActivity: rawComputed.minutesSinceLastActivity,
          }
        : rawComputed;
      const totalStreamsCount = totalStreamsByBroadcaster.get(row.broadcaster_user_id) ?? 0;

      let currentStreamAttendedMinutes: number | null = null;
      let currentStreamAttendancePercent: number | null = null;
      let currentStreamMessages = 0;
      let currentStreamModActions = 0;
      let currentStreamFirstSeenAt: string | null = null;

      const contextSession = activeSession ?? lastEnded ?? null;
      const latestStreamScope: 'LIVE' | 'LAST_ENDED' | 'NONE' = activeSession
        ? 'LIVE'
        : lastEnded
          ? 'LAST_ENDED'
          : 'NONE';
      let latestStreamDurationMinutes: number | null = null;
      let latestStreamAttended = false;
      let latestStreamAttendedMinutes = 0;
      let latestStreamAttendancePercent = 0;
      let latestStreamMessages = 0;
      let latestStreamBans = 0;
      let latestStreamTimeouts = 0;
      let latestStreamDeletes = 0;
      let latestStreamUnbans = 0;
      let latestStreamModActions = 0;

      if (contextSession) {
        const isCtxLive = contextSession.status === 'LIVE';
        const ctxDur = computeStreamDurationMinutes(contextSession, nowMs);
        latestStreamDurationMinutes = Math.round(ctxDur * 10) / 10;
        const ctxAtt = this.db
          .prepare('SELECT * FROM moderator_stream_attendance WHERE stream_session_id = ? AND moderator_id = ?')
          .get(contextSession.id, row.id) as AttendanceDbRow | undefined;

        if (ctxAtt) {
          latestStreamAttended = true;
          latestStreamAttendedMinutes = computeEffectiveAttendedMinutes(ctxAtt, ctxDur, isCtxLive, nowMs);
          latestStreamAttendancePercent = Math.min(
            100,
            Math.round((latestStreamAttendedMinutes / Math.max(1, ctxDur)) * 100)
          );
          latestStreamMessages = ctxAtt.messages_count;
          latestStreamBans = ctxAtt.bans_count;
          latestStreamTimeouts = ctxAtt.timeouts_count;
          latestStreamDeletes = ctxAtt.deletes_count;
          latestStreamUnbans = ctxAtt.unbans_count;
          latestStreamModActions =
            ctxAtt.bans_count + ctxAtt.timeouts_count + ctxAtt.deletes_count + ctxAtt.unbans_count;
        }

        if (activeSession) {
          currentStreamAttendedMinutes = latestStreamAttendedMinutes;
          currentStreamAttendancePercent = latestStreamAttendancePercent;
          currentStreamMessages = latestStreamMessages;
          currentStreamModActions = latestStreamModActions;
          currentStreamFirstSeenAt = ctxAtt?.first_seen_at ?? null;
        }
      }

      const allAtt = this.db
        .prepare(
          `SELECT a.active_minutes, a.last_seen_at, a.bans_count, a.timeouts_count, a.deletes_count, a.unbans_count,
                  s.started_at, s.ended_at, s.duration_minutes, s.status
           FROM moderator_stream_attendance a
           JOIN stream_sessions s ON s.id = a.stream_session_id
           WHERE a.moderator_id = ?`
        )
        .all(row.id) as Array<{
        active_minutes: number;
        last_seen_at: string;
        bans_count: number;
        timeouts_count: number;
        deletes_count: number;
        unbans_count: number;
        started_at: string;
        ended_at: string | null;
        duration_minutes: number | null;
        status: 'LIVE' | 'ENDED';
      }>;

      const streamsAttendedCount = allAtt.length;
      let totalAttendedMinutes = 0;
      let pctSum = 0;
      let attBansSum = 0;
      let attTimeoutsSum = 0;
      let attDeletesSum = 0;
      let attUnbansSum = 0;

      for (const a of allAtt) {
        const dur = computeStreamDurationMinutes(a, nowMs);
        const eff = computeEffectiveAttendedMinutes(a, dur, a.status === 'LIVE', nowMs);
        totalAttendedMinutes += eff;
        pctSum += Math.min(100, (eff / Math.max(1, dur)) * 100);
        attBansSum += a.bans_count;
        attTimeoutsSum += a.timeouts_count;
        attDeletesSum += a.deletes_count;
        attUnbansSum += a.unbans_count;
      }

      const lifetimeActAgg = this.db
        .prepare(
          `SELECT
             SUM(CASE WHEN activity_type = 'BAN' THEN 1 ELSE 0 END) AS bans,
             SUM(CASE WHEN activity_type = 'TIMEOUT' THEN 1 ELSE 0 END) AS timeouts,
             SUM(CASE WHEN activity_type = 'DELETE_MESSAGE' THEN 1 ELSE 0 END) AS deletes,
             SUM(CASE WHEN activity_type = 'UNBAN' THEN 1 ELSE 0 END) AS unbans
           FROM moderator_activities
           WHERE moderator_id = ?`
        )
        .get(row.id) as {
        bans: number | null;
        timeouts: number | null;
        deletes: number | null;
        unbans: number | null;
      };

      const lifetimeBansCount = Math.max(attBansSum, Number(lifetimeActAgg.bans || 0));
      const lifetimeTimeoutsCount = Math.max(attTimeoutsSum, Number(lifetimeActAgg.timeouts || 0));
      const lifetimeDeletesCount = Math.max(attDeletesSum, Number(lifetimeActAgg.deletes || 0));
      const lifetimeUnbansCount = Math.max(attUnbansSum, Number(lifetimeActAgg.unbans || 0));

      totalAttendedMinutes = Math.round(totalAttendedMinutes * 10) / 10;
      const totalAttendedHours = Math.round((totalAttendedMinutes / 60) * 100) / 100;
      const avgAttendancePercent =
        totalStreamsCount > 0
          ? Math.round(pctSum / totalStreamsCount)
          : streamsAttendedCount > 0
            ? Math.round(pctSum / streamsAttendedCount)
            : 0;

      const attendancePart = (avgAttendancePercent / 100) * 45;
      const presencePart =
        computed.status === 'ACTIVE'
          ? 25
          : computed.status === 'INACTIVE'
            ? 14
            : computed.status === 'NO_RECENT_ACTIVITY'
              ? 5
              : 0;
      const engagementRaw = Math.min(1, (row.chat_message_count * 0.5 + row.moderation_action_count * 4) / 60);
      const engagementPart = engagementRaw * 30;
      const performanceScore = Math.min(100, Math.round(attendancePart + presencePart + engagementPart));

      return {
        id: row.id,
        broadcasterUserId: row.broadcaster_user_id,
        kickUserId: row.kick_user_id,
        username: row.username,
        displayName: row.display_name,
        avatarUrl: row.avatar_url,
        lastActivityAt: row.last_activity_at,
        lastActivityType: row.last_activity_type,
        chatMessageCount: row.chat_message_count,
        moderationActionCount: row.moderation_action_count,
        inactivityAlertActive: isChannelOffline
          ? false
          : row.inactivity_alert_active === 1 || computed.status === 'NO_RECENT_ACTIVITY',
        inactivityAlertedAt: row.inactivity_alerted_at,
        notes: row.notes,
        status: computed.status,
        minutesSinceLastActivity: computed.minutesSinceLastActivity,
        currentStreamAttendedMinutes,
        currentStreamAttendancePercent,
        currentStreamMessages,
        currentStreamModActions,
        currentStreamFirstSeenAt,
        streamsAttendedCount,
        totalStreamsCount,
        avgAttendancePercent,
        totalAttendedMinutes,
        totalAttendedHours,
        lifetimeBansCount,
        lifetimeTimeoutsCount,
        lifetimeDeletesCount,
        lifetimeUnbansCount,
        latestStreamScope,
        latestStreamTitle: contextSession?.stream_title ?? null,
        latestStreamStartedAt: contextSession?.started_at ?? null,
        latestStreamEndedAt: contextSession?.ended_at ?? null,
        latestStreamDurationMinutes,
        latestStreamAttended,
        latestStreamAttendedMinutes,
        latestStreamAttendancePercent,
        latestStreamMessages,
        latestStreamBans,
        latestStreamTimeouts,
        latestStreamDeletes,
        latestStreamUnbans,
        latestStreamModActions,
        performanceScore,
        rank: 0,
      };
    });

    const rankedOrder = [...rawSummaries].sort((a, b) => {
      if (b.performanceScore !== a.performanceScore) return b.performanceScore - a.performanceScore;
      if (b.totalAttendedMinutes !== a.totalAttendedMinutes) return b.totalAttendedMinutes - a.totalAttendedMinutes;
      return b.moderationActionCount + b.chatMessageCount - (a.moderationActionCount + a.chatMessageCount);
    });
    const rankMap = new Map<number, number>();
    rankedOrder.forEach((m, idx) => rankMap.set(m.id, idx + 1));

    for (const m of rawSummaries) {
      m.rank = rankMap.get(m.id) ?? 0;
    }

    return rawSummaries;
  }

  private toSingleSummary(row: ModeratorRow, activeMin: number, inactiveAlertMin: number): ModeratorSummary {
    return this.buildEnrichedSummaries([row], activeMin, inactiveAlertMin)[0];
  }

  list(params: {
    broadcasterUserId?: string;
    search?: string;
    status?: ModeratorActivityStatus | 'ALL';
    sortBy?: 'activity' | 'score' | 'attendance' | 'actions';
  }): ModeratorSummary[] {
    const cfg = this.settings.getAll();
    const conditions: string[] = [];
    const values: unknown[] = [];

    if (params.broadcasterUserId) {
      conditions.push('broadcaster_user_id = ?');
      values.push(params.broadcasterUserId);
    }
    if (params.search) {
      conditions.push('(username LIKE ? OR display_name LIKE ? OR kick_user_id LIKE ?)');
      const like = `%${params.search}%`;
      values.push(like, like, like);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = this.db
      .prepare(`SELECT * FROM moderators ${whereClause} ORDER BY last_activity_at DESC NULLS LAST, username ASC`)
      .all(...values) as ModeratorRow[];

    let summaries = this.buildEnrichedSummaries(rows, cfg.moderatorActiveMinutes, cfg.moderatorInactiveAlertMinutes);

    if (params.status && params.status !== 'ALL') {
      summaries = summaries.filter((s) => s.status === params.status);
    }

    if (params.sortBy === 'score') {
      summaries.sort((a, b) => a.rank - b.rank);
    } else if (params.sortBy === 'attendance') {
      summaries.sort(
        (a, b) =>
          (b.currentStreamAttendedMinutes ?? b.totalAttendedMinutes) -
          (a.currentStreamAttendedMinutes ?? a.totalAttendedMinutes)
      );
    } else if (params.sortBy === 'actions') {
      summaries.sort(
        (a, b) => b.moderationActionCount + b.chatMessageCount - (a.moderationActionCount + a.chatMessageCount)
      );
    }

    return summaries;
  }

  getAnalyticsSummary(params: {
    broadcasterUserId?: string;
    range?: '7d' | '30d' | 'all';
    nowMs?: number;
  }): ModeratorAnalyticsSummary {
    const range = params.range ?? '30d';
    const nowMs = params.nowMs ?? Date.now();
    const cutoffIso =
      range === '7d'
        ? new Date(nowMs - 7 * 86_400_000).toISOString()
        : range === '30d'
          ? new Date(nowMs - 30 * 86_400_000).toISOString()
          : null;

    const baseSummaries = this.list({
      broadcasterUserId: params.broadcasterUserId,
      sortBy: 'score',
    });

    const actConditions: string[] = [];
    const actValues: unknown[] = [];
    if (params.broadcasterUserId) {
      actConditions.push('broadcaster_user_id = ?');
      actValues.push(params.broadcasterUserId);
    }
    if (cutoffIso) {
      actConditions.push('occurred_at >= ?');
      actValues.push(cutoffIso);
    }
    const actWhere = actConditions.length > 0 ? `WHERE ${actConditions.join(' AND ')}` : '';

    const activityAggRows = this.db
      .prepare(
        `SELECT moderator_id, activity_type, COUNT(*) AS cnt
         FROM moderator_activities
         ${actWhere}
         GROUP BY moderator_id, activity_type`
      )
      .all(...actValues) as Array<{ moderator_id: number; activity_type: string; cnt: number }>;

    const countsByMod = new Map<
      number,
      { del: number; ban: number; timeout: number; unban: number; chat: number }
    >();
    for (const r of activityAggRows) {
      const entry = countsByMod.get(r.moderator_id) ?? { del: 0, ban: 0, timeout: 0, unban: 0, chat: 0 };
      if (r.activity_type === 'DELETE_MESSAGE') entry.del += r.cnt;
      else if (r.activity_type === 'BAN') entry.ban += r.cnt;
      else if (r.activity_type === 'TIMEOUT') entry.timeout += r.cnt;
      else if (r.activity_type === 'UNBAN') entry.unban += r.cnt;
      else if (r.activity_type === 'CHAT_MESSAGE') entry.chat += r.cnt;
      countsByMod.set(r.moderator_id, entry);
    }

    const attConditions: string[] = [];
    const attValues: unknown[] = [];
    if (params.broadcasterUserId) {
      attConditions.push('s.broadcaster_user_id = ?');
      attValues.push(params.broadcasterUserId);
    }
    if (cutoffIso) {
      attConditions.push('s.started_at >= ?');
      attValues.push(cutoffIso);
    }
    const attWhere = attConditions.length > 0 ? `WHERE ${attConditions.join(' AND ')}` : '';

    const attRows = this.db
      .prepare(
        `SELECT a.moderator_id, a.active_minutes, a.last_seen_at,
                s.started_at, s.ended_at, s.duration_minutes, s.status
         FROM moderator_stream_attendance a
         JOIN stream_sessions s ON s.id = a.stream_session_id
         ${attWhere}`
      )
      .all(...attValues) as Array<{
      moderator_id: number;
      active_minutes: number;
      last_seen_at: string;
      started_at: string;
      ended_at: string | null;
      duration_minutes: number | null;
      status: 'LIVE' | 'ENDED';
    }>;

    const totalSessionsInRange = (
      this.db
        .prepare(`SELECT COUNT(*) AS cnt FROM stream_sessions s ${attWhere}`)
        .get(...attValues) as { cnt: number }
    ).cnt;

    const timeByMod = new Map<number, { mins: number; streams: number; pctSum: number }>();
    const monitoringMinutesByDay = new Map<string, number>();

    for (const row of attRows) {
      const streamDur = computeStreamDurationMinutes(row, nowMs);
      const effMins = computeEffectiveAttendedMinutes(row, streamDur, row.status === 'LIVE', nowMs);
      const cur = timeByMod.get(row.moderator_id) ?? { mins: 0, streams: 0, pctSum: 0 };
      cur.mins += effMins;
      cur.streams += 1;
      cur.pctSum += Math.min(100, (effMins / Math.max(1, streamDur)) * 100);
      timeByMod.set(row.moderator_id, cur);

      const dayKey = row.started_at.slice(0, 10);
      monitoringMinutesByDay.set(dayKey, (monitoringMinutesByDay.get(dayKey) ?? 0) + effMins);
    }

    const moderators: ModeratorAnalyticsItem[] = baseSummaries.map((m) => {
      const counts = countsByMod.get(m.id) ?? { del: 0, ban: 0, timeout: 0, unban: 0, chat: 0 };
      const tInfo = timeByMod.get(m.id) ?? { mins: 0, streams: 0, pctSum: 0 };
      const monitoringMinutes = Math.round(tInfo.mins * 10) / 10;
      const monitoringHours = Math.round((monitoringMinutes / 60) * 100) / 100;
      const totalModActions = counts.del + counts.ban + counts.timeout + counts.unban;
      const avgAttendancePercent =
        totalSessionsInRange > 0
          ? Math.round(tInfo.pctSum / totalSessionsInRange)
          : tInfo.streams > 0
            ? Math.round(tInfo.pctSum / tInfo.streams)
            : 0;

      return {
        moderatorId: m.id,
        kickUserId: m.kickUserId,
        username: m.username,
        displayName: m.displayName,
        avatarUrl: m.avatarUrl,
        status: m.status,
        deletedMessagesCount: counts.del,
        bansCount: counts.ban,
        timeoutsCount: counts.timeout,
        unbansCount: counts.unban,
        chatMessagesCount: counts.chat,
        totalModActions,
        monitoringMinutes,
        monitoringHours,
        streamsAttended: tInfo.streams,
        avgAttendancePercent,
        performanceScore: m.performanceScore,
        rank: m.rank,
      };
    });

    const trendDays = range === '7d' ? 7 : range === '30d' ? 30 : 14;
    const trendStartMs = nowMs - (trendDays - 1) * 86_400_000;
    const trendStartIso = new Date(trendStartMs).toISOString().slice(0, 10);

    const trendMap = new Map<string, ModeratorDailyTrendPoint>();
    for (let i = 0; i < trendDays; i++) {
      const day = new Date(trendStartMs + i * 86_400_000).toISOString().slice(0, 10);
      trendMap.set(day, {
        date: day,
        deletedMessages: 0,
        bans: 0,
        timeouts: 0,
        unbans: 0,
        chatMessages: 0,
        monitoringMinutes: Math.round((monitoringMinutesByDay.get(day) ?? 0) * 10) / 10,
      });
    }

    const dailyActConditions = ['substr(occurred_at, 1, 10) >= ?'];
    const dailyActValues: unknown[] = [trendStartIso];
    if (params.broadcasterUserId) {
      dailyActConditions.push('broadcaster_user_id = ?');
      dailyActValues.push(params.broadcasterUserId);
    }

    const dailyRows = this.db
      .prepare(
        `SELECT substr(occurred_at, 1, 10) AS day, activity_type, COUNT(*) AS cnt
         FROM moderator_activities
         WHERE ${dailyActConditions.join(' AND ')}
         GROUP BY day, activity_type
         ORDER BY day ASC`
      )
      .all(...dailyActValues) as Array<{ day: string; activity_type: string; cnt: number }>;

    for (const r of dailyRows) {
      const bucket = trendMap.get(r.day);
      if (!bucket) continue;
      if (r.activity_type === 'DELETE_MESSAGE') bucket.deletedMessages += r.cnt;
      else if (r.activity_type === 'BAN') bucket.bans += r.cnt;
      else if (r.activity_type === 'TIMEOUT') bucket.timeouts += r.cnt;
      else if (r.activity_type === 'UNBAN') bucket.unbans += r.cnt;
      else if (r.activity_type === 'CHAT_MESSAGE') bucket.chatMessages += r.cnt;
    }

    const dailyTrend = Array.from(trendMap.values());

    const deletedMessages = moderators.reduce((s, m) => s + m.deletedMessagesCount, 0);
    const bans = moderators.reduce((s, m) => s + m.bansCount, 0);
    const timeouts = moderators.reduce((s, m) => s + m.timeoutsCount, 0);
    const unbans = moderators.reduce((s, m) => s + m.unbansCount, 0);
    const chatMessages = moderators.reduce((s, m) => s + m.chatMessagesCount, 0);
    const totalMonitoringMinutes = Math.round(moderators.reduce((s, m) => s + m.monitoringMinutes, 0) * 10) / 10;

    return {
      range,
      moderators,
      dailyTrend,
      totals: {
        moderatorsCount: moderators.length,
        deletedMessages,
        bans,
        timeouts,
        unbans,
        chatMessages,
        totalModActions: deletedMessages + bans + timeouts + unbans,
        totalMonitoringMinutes,
        totalMonitoringHours: Math.round((totalMonitoringMinutes / 60) * 100) / 100,
        streamsRecorded: totalSessionsInRange,
      },
    };
  }

  upsertModerator(params: {
    broadcasterUserId: string;
    kickUserId: string;
    username: string;
    displayName?: string | null;
    avatarUrl?: string | null;
    notes?: string | null;
  }): ModeratorSummary {
    const cfg = this.settings.getAll();
    this.db
      .prepare(
        `INSERT INTO moderators (broadcaster_user_id, kick_user_id, username, display_name, avatar_url, notes)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(broadcaster_user_id, kick_user_id) DO UPDATE SET
           username = excluded.username,
           display_name = COALESCE(excluded.display_name, moderators.display_name),
           avatar_url = COALESCE(excluded.avatar_url, moderators.avatar_url),
           notes = COALESCE(excluded.notes, moderators.notes),
           updated_at = datetime('now')`
      )
      .run(
        params.broadcasterUserId,
        params.kickUserId,
        params.username.trim(),
        params.displayName ?? null,
        params.avatarUrl ?? null,
        params.notes ?? null
      );

    const row = this.db
      .prepare('SELECT * FROM moderators WHERE broadcaster_user_id = ? AND kick_user_id = ?')
      .get(params.broadcasterUserId, params.kickUserId) as ModeratorRow;

    const summary = this.toSingleSummary(row, cfg.moderatorActiveMinutes, cfg.moderatorInactiveAlertMinutes);
    this.realtime.emit('moderator:activity', summary);
    return summary;
  }

  recordObservedActivity(params: {
    broadcasterUserId: string;
    kickUserId: string;
    username: string;
    avatarUrl?: string | null;
    activityType: 'CHAT_MESSAGE' | 'BAN' | 'TIMEOUT' | 'UNBAN' | 'DELETE_MESSAGE' | 'STREAM_MODE';
    summary: string;
    occurredAt?: string;
    sourceEventId?: string | null;
    metadata?: Record<string, unknown>;
  }): ModeratorSummary | null {

    if (this.isChannelExplicitlyOffline(params.broadcasterUserId)) {
      return null;
    }

    const cfg = this.settings.getAll();
    const occurredAt = toCanonicalUtcIso(params.occurredAt, Date.now());
    const isChat = params.activityType === 'CHAT_MESSAGE';

    const tx = this.db.transaction(() => {

      const existingMatch = this.isTrackedModerator(
        params.broadcasterUserId,
        params.kickUserId,
        params.username
      );

      const resolvedKickId = existingMatch ? existingMatch.kick_user_id : params.kickUserId;

      this.db
        .prepare(
          `INSERT INTO moderators (
             broadcaster_user_id, kick_user_id, username, avatar_url, last_activity_at, last_activity_type,
             chat_message_count, moderation_action_count, inactivity_alert_active
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
           ON CONFLICT(broadcaster_user_id, kick_user_id) DO UPDATE SET
             username = excluded.username,
             avatar_url = COALESCE(excluded.avatar_url, moderators.avatar_url),
             last_activity_at = excluded.last_activity_at,
             last_activity_type = excluded.last_activity_type,
             chat_message_count = moderators.chat_message_count + ?,
             moderation_action_count = moderators.moderation_action_count + ?,
             inactivity_alert_active = 0,
             updated_at = datetime('now')`
        )
        .run(
          params.broadcasterUserId,
          resolvedKickId,
          params.username.trim(),
          params.avatarUrl ?? null,
          occurredAt,
          params.activityType,
          isChat ? 1 : 0,
          isChat ? 0 : 1,
          isChat ? 1 : 0,
          isChat ? 0 : 1
        );

      const mod = this.db
        .prepare('SELECT * FROM moderators WHERE broadcaster_user_id = ? AND kick_user_id = ?')
        .get(params.broadcasterUserId, resolvedKickId) as ModeratorRow;

      this.db
        .prepare(
          `INSERT INTO moderator_activities (
             moderator_id, broadcaster_user_id, activity_type, summary, metadata_json, source_event_id, occurred_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          mod.id,
          params.broadcasterUserId,
          params.activityType,
          params.summary,
          params.metadata ? JSON.stringify(params.metadata) : null,
          params.sourceEventId ?? null,
          occurredAt
        );

      let activeSession = this.db
        .prepare(
          `SELECT * FROM stream_sessions
           WHERE broadcaster_user_id = ? AND status = 'LIVE'
           ORDER BY started_at DESC, id DESC LIMIT 1`
        )
        .get(params.broadcasterUserId) as StreamSessionRow | undefined;

      if (!activeSession) {
        const ch = this.db
          .prepare(
            'SELECT slug, stream_title, category_name, is_live, stream_started_at FROM target_channels WHERE broadcaster_user_id = ? LIMIT 1'
          )
          .get(params.broadcasterUserId) as
          | {
              slug: string;
              stream_title: string | null;
              category_name: string | null;
              is_live: number;
              stream_started_at: string | null;
            }
          | undefined;
        if (ch && ch.is_live === 1) {
          const ins = this.db
            .prepare(
              `INSERT INTO stream_sessions (
                 broadcaster_user_id, channel_slug, stream_title, category_name, started_at, status, source
               ) VALUES (?, ?, ?, ?, ?, 'LIVE', 'webhook')`
            )
            .run(
              params.broadcasterUserId,
              ch.slug,
              ch.stream_title,
              ch.category_name,
              ch.stream_started_at || occurredAt
            );
          activeSession = this.db
            .prepare('SELECT * FROM stream_sessions WHERE id = ?')
            .get(Number(ins.lastInsertRowid)) as StreamSessionRow;
        }
      }

      if (activeSession) {
        this.recordStreamAttendanceTick(activeSession.id, mod.id, params.broadcasterUserId, params.activityType, occurredAt);
      }

      return mod;
    });

    const row = tx();
    const summary = this.toSingleSummary(row, cfg.moderatorActiveMinutes, cfg.moderatorInactiveAlertMinutes);
    this.realtime.emit('moderator:activity', summary);
    return summary;
  }

  private recordStreamAttendanceTick(
    streamSessionId: number,
    moderatorId: number,
    broadcasterUserId: string,
    activityType: 'CHAT_MESSAGE' | 'BAN' | 'TIMEOUT' | 'UNBAN' | 'DELETE_MESSAGE' | 'STREAM_MODE',
    occurredAt: string
  ): void {
    const existing = this.db
      .prepare('SELECT * FROM moderator_stream_attendance WHERE stream_session_id = ? AND moderator_id = ?')
      .get(streamSessionId, moderatorId) as AttendanceDbRow | undefined;

    const msgInc = activityType === 'CHAT_MESSAGE' ? 1 : 0;
    const banInc = activityType === 'BAN' ? 1 : 0;
    const timeoutInc = activityType === 'TIMEOUT' ? 1 : 0;
    const delInc = activityType === 'DELETE_MESSAGE' ? 1 : 0;
    const unbanInc = activityType === 'UNBAN' ? 1 : 0;

    if (!existing) {
      this.db
        .prepare(
          `INSERT INTO moderator_stream_attendance (
             stream_session_id, moderator_id, broadcaster_user_id, first_seen_at, last_seen_at,
             active_minutes, messages_count, bans_count, timeouts_count, deletes_count, unbans_count
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          streamSessionId,
          moderatorId,
          broadcasterUserId,
          occurredAt,
          occurredAt,
          INITIAL_PRESENCE_CREDIT_MINUTES,
          msgInc,
          banInc,
          timeoutInc,
          delInc,
          unbanInc
        );
      return;
    }

    const prevMs = parseIsoMs(existing.last_seen_at);
    const currMs = parseIsoMs(occurredAt);
    let deltaMinutes = 0;
    let nextLastSeen = existing.last_seen_at;

    if (!Number.isNaN(prevMs) && !Number.isNaN(currMs) && currMs > prevMs) {
      const gapMin = (currMs - prevMs) / 60_000;
      deltaMinutes = gapMin <= CONTINUOUS_PRESENCE_GAP_MINUTES ? gapMin : RETURN_PRESENCE_CREDIT_MINUTES;
      nextLastSeen = occurredAt;
    }

    const nextActiveMinutes = Math.round((existing.active_minutes + deltaMinutes) * 100) / 100;
    this.db
      .prepare(
        `UPDATE moderator_stream_attendance
         SET last_seen_at = ?,
             active_minutes = ?,
             messages_count = messages_count + ?,
             bans_count = bans_count + ?,
             timeouts_count = timeouts_count + ?,
             deletes_count = deletes_count + ?,
             unbans_count = unbans_count + ?
         WHERE id = ?`
      )
      .run(nextLastSeen, nextActiveMinutes, msgInc, banInc, timeoutInc, delInc, unbanInc, existing.id);
  }

  getActivityHistory(moderatorId: number, limit = 50) {
    const rows = this.db
      .prepare(
        `SELECT id, moderator_id, broadcaster_user_id, activity_type, summary, metadata_json, source_event_id, occurred_at
         FROM moderator_activities
         WHERE moderator_id = ?
         ORDER BY occurred_at DESC, id DESC
         LIMIT ?`
      )
      .all(moderatorId, Math.min(Math.max(limit, 1), 200)) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      ...r,
      metadata: r.metadata_json ? safeParse(String(r.metadata_json)) : null,
    }));
  }

  deleteModerator(id: number): boolean {
    const res = this.db.prepare('DELETE FROM moderators WHERE id = ?').run(id);
    return res.changes > 0;
  }

  evaluateInactivityAlerts(): ModeratorSummary[] {
    const cfg = this.settings.getAll();
    const rows = this.db
      .prepare('SELECT * FROM moderators WHERE last_activity_at IS NOT NULL')
      .all() as ModeratorRow[];

    const newlyAlerted: ModeratorSummary[] = [];
    for (const row of rows) {

      if (this.isChannelExplicitlyOffline(row.broadcaster_user_id)) {
        continue;
      }

      const computed = computeModeratorStatus(
        row.last_activity_at,
        cfg.moderatorActiveMinutes,
        cfg.moderatorInactiveAlertMinutes
      );
      if (computed.status === 'NO_RECENT_ACTIVITY' && row.inactivity_alert_active === 0) {
        const nowIso = new Date().toISOString();
        this.db
          .prepare(
            `UPDATE moderators
             SET inactivity_alert_active = 1, inactivity_alerted_at = ?, updated_at = datetime('now')
             WHERE id = ?`
          )
          .run(nowIso, row.id);

        const updated = this.toSingleSummary(
          { ...row, inactivity_alert_active: 1, inactivity_alerted_at: nowIso },
          cfg.moderatorActiveMinutes,
          cfg.moderatorInactiveAlertMinutes
        );
        newlyAlerted.push(updated);
        this.realtime.emit('moderator:alert', updated);
      }
    }
    return newlyAlerted;
  }

  getTopModeratorsForCurrentStream(
    broadcasterUserId: string,
    limit = 5,
    nowMs = Date.now()
  ): TopModeratorsSummary {
    const cfg = this.settings.getAll();

    const liveSession = this.db
      .prepare(
        `SELECT * FROM stream_sessions
         WHERE broadcaster_user_id = ? AND status = 'LIVE'
         ORDER BY started_at DESC, id DESC LIMIT 1`
      )
      .get(broadcasterUserId) as StreamSessionRow | undefined;

    const lastEndedSession = !liveSession
      ? (this.db
          .prepare(
            `SELECT * FROM stream_sessions
             WHERE broadcaster_user_id = ?
             ORDER BY started_at DESC, id DESC LIMIT 1`
          )
          .get(broadcasterUserId) as StreamSessionRow | undefined)
      : undefined;

    const session = liveSession ?? lastEndedSession ?? null;
    const scope: TopModeratorsScope = liveSession
      ? 'LIVE_STREAM'
      : lastEndedSession
        ? 'LAST_STREAM'
        : 'RECENT_24H';

    const windowStartIso = session
      ? session.started_at
      : new Date(nowMs - 24 * 60 * 60_000).toISOString();
    const windowEndIso = session?.ended_at ?? new Date(nowMs).toISOString();
    const windowStartMs = parseIsoMs(windowStartIso);
    const windowEndMs = parseIsoMs(windowEndIso);
    const durationMinutes = session
      ? computeStreamDurationMinutes(session, nowMs)
      : 24 * 60;

    const modRows = this.db
      .prepare('SELECT * FROM moderators WHERE broadcaster_user_id = ?')
      .all(broadcasterUserId) as ModeratorRow[];

    const modById = new Map<number, ModeratorRow>();
    const modByKickId = new Map<string, ModeratorRow>();
    const modByUsername = new Map<string, ModeratorRow>();
    for (const m of modRows) {
      modById.set(m.id, m);
      modByKickId.set(m.kick_user_id, m);
      modByUsername.set(m.username.toLowerCase(), m);
    }

    const attendanceByModId = new Map<number, AttendanceDbRow>();
    if (session) {
      const attRows = this.db
        .prepare('SELECT * FROM moderator_stream_attendance WHERE stream_session_id = ?')
        .all(session.id) as AttendanceDbRow[];
      for (const a of attRows) {
        attendanceByModId.set(a.moderator_id, a);
      }
    }

    interface ModEventAgg {
      bans: number;
      timeouts: number;
      deletes: number;
      unbans: number;
      lastAt: string | null;
    }
    const successEventsByModId = new Map<number, ModEventAgg>();
    const ensureAgg = (modId: number): ModEventAgg => {
      let cur = successEventsByModId.get(modId);
      if (!cur) {
        cur = { bans: 0, timeouts: 0, deletes: 0, unbans: 0, lastAt: null };
        successEventsByModId.set(modId, cur);
      }
      return cur;
    };

    const eventRows = this.db
      .prepare(
        `SELECT moderator_kick_id, moderator_username, action_type, occurred_at
         FROM moderation_events
         WHERE broadcaster_user_id = ? AND UPPER(result) = 'SUCCESS'`
      )
      .all(broadcasterUserId) as Array<{
      moderator_kick_id: string | null;
      moderator_username: string | null;
      action_type: string;
      occurred_at: string;
    }>;

    for (const ev of eventRows) {
      const evMs = parseIsoMs(ev.occurred_at);
      if (Number.isNaN(evMs)) continue;
      if (!Number.isNaN(windowStartMs) && evMs < windowStartMs - 1000) continue;
      if (!Number.isNaN(windowEndMs) && evMs > windowEndMs + 1000) continue;

      const mod =
        (ev.moderator_kick_id ? modByKickId.get(ev.moderator_kick_id) : undefined) ??
        (ev.moderator_username ? modByUsername.get(ev.moderator_username.toLowerCase()) : undefined);
      if (!mod) continue;

      const agg = ensureAgg(mod.id);
      const act = ev.action_type.toUpperCase();
      if (act === 'BAN') agg.bans += 1;
      else if (act === 'TIMEOUT') agg.timeouts += 1;
      else if (act === 'DELETE_MESSAGE') agg.deletes += 1;
      else if (act === 'UNBAN') agg.unbans += 1;
      else agg.deletes += 1;

      if (!agg.lastAt || parseIsoMs(ev.occurred_at) > parseIsoMs(agg.lastAt)) {
        agg.lastAt = ev.occurred_at;
      }
    }

    const activityCountsByModId = new Map<number, { total: number; chat: number; lastAt: string | null }>();
    const actRows = this.db
      .prepare(
        `SELECT moderator_id, activity_type, occurred_at
         FROM moderator_activities
         WHERE broadcaster_user_id = ?`
      )
      .all(broadcasterUserId) as Array<{
      moderator_id: number;
      activity_type: string;
      occurred_at: string;
    }>;

    for (const act of actRows) {
      const actMs = parseIsoMs(act.occurred_at);
      if (Number.isNaN(actMs)) continue;
      if (!Number.isNaN(windowStartMs) && actMs < windowStartMs - 1000) continue;
      if (!Number.isNaN(windowEndMs) && actMs > windowEndMs + 1000) continue;

      let entry = activityCountsByModId.get(act.moderator_id);
      if (!entry) {
        entry = { total: 0, chat: 0, lastAt: null };
        activityCountsByModId.set(act.moderator_id, entry);
      }
      entry.total += 1;
      if (act.activity_type.toUpperCase() === 'CHAT_MESSAGE') {
        entry.chat += 1;
      }
      if (!entry.lastAt || actMs > parseIsoMs(entry.lastAt)) {
        entry.lastAt = act.occurred_at;
      }
    }

    const frequencyDivisorHours = Math.max(durationMinutes / 60, 0.25);
    const isLive = session?.status === 'LIVE';
    const rankedRaw: Omit<TopModeratorEntry, 'rank'>[] = [];

    for (const mod of modRows) {
      const att = attendanceByModId.get(mod.id);
      const evAgg = successEventsByModId.get(mod.id);
      const actAgg = activityCountsByModId.get(mod.id);

      const bansCount = Math.max(evAgg?.bans ?? 0, att?.bans_count ?? 0);
      const timeoutsCount = Math.max(evAgg?.timeouts ?? 0, att?.timeouts_count ?? 0);
      const deletesCount = Math.max(evAgg?.deletes ?? 0, att?.deletes_count ?? 0);
      const unbansCount = Math.max(evAgg?.unbans ?? 0, att?.unbans_count ?? 0);
      const successfulInterventions = bansCount + timeoutsCount + deletesCount + unbansCount;

      const messagesCount = Math.max(att?.messages_count ?? 0, actAgg?.chat ?? 0);
      const totalActivities = Math.max(messagesCount + successfulInterventions, actAgg?.total ?? 0);

      if (totalActivities === 0 && successfulInterventions === 0) continue;

      const activityFrequencyPerHour =
        Math.round((totalActivities / frequencyDivisorHours) * 10) / 10;

      const attendedMinutes =
        session && att
          ? computeEffectiveAttendedMinutes(att, durationMinutes, isLive, nowMs)
          : 0;
      const attendancePercent =
        session && att
          ? Math.min(100, Math.round((attendedMinutes / Math.max(1, durationMinutes)) * 100))
          : 0;

      const isChannelOffline = !liveSession && this.isChannelExplicitlyOffline(broadcasterUserId);
      const computedStatus = isChannelOffline
        ? { status: 'STREAM_OFFLINE' as ModeratorActivityStatus, minutesSinceLastActivity: null }
        : computeModeratorStatus(
            mod.last_activity_at,
            cfg.moderatorActiveMinutes,
            cfg.moderatorInactiveAlertMinutes,
            nowMs
          );

      const rankingScore =
        Math.round((successfulInterventions * 10 + activityFrequencyPerHour * 2 + totalActivities) * 10) / 10;

      const latestWindowActivity =
        [att?.last_seen_at, evAgg?.lastAt, actAgg?.lastAt, mod.last_activity_at]
          .filter((v): v is string => Boolean(v))
          .sort((a, b) => parseIsoMs(b) - parseIsoMs(a))[0] ?? null;

      rankedRaw.push({
        moderatorId: mod.id,
        kickUserId: mod.kick_user_id,
        username: mod.username,
        displayName: mod.display_name,
        avatarUrl: mod.avatar_url,
        status: computedStatus.status,
        successfulInterventions,
        bansCount,
        timeoutsCount,
        deletesCount,
        unbansCount,
        messagesCount,
        totalActivities,
        activityFrequencyPerHour,
        attendedMinutes,
        attendancePercent,
        lastActivityAt: latestWindowActivity,
        rankingScore,
      });
    }

    rankedRaw.sort((a, b) => {
      if (b.rankingScore !== a.rankingScore) return b.rankingScore - a.rankingScore;
      if (b.successfulInterventions !== a.successfulInterventions) {
        return b.successfulInterventions - a.successfulInterventions;
      }
      if (b.activityFrequencyPerHour !== a.activityFrequencyPerHour) {
        return b.activityFrequencyPerHour - a.activityFrequencyPerHour;
      }
      if (b.totalActivities !== a.totalActivities) {
        return b.totalActivities - a.totalActivities;
      }
      return parseIsoMs(b.lastActivityAt) - parseIsoMs(a.lastActivityAt);
    });

    const totalStreamInterventions = rankedRaw.reduce((sum, m) => sum + m.successfulInterventions, 0);
    const totalStreamActivities = rankedRaw.reduce((sum, m) => sum + m.totalActivities, 0);
    const cappedLimit = Math.min(Math.max(limit, 1), 20);

    const moderators: TopModeratorEntry[] = rankedRaw.slice(0, cappedLimit).map((item, idx) => ({
      ...item,
      rank: idx + 1,
    }));

    return {
      scope,
      streamSessionId: session?.id ?? null,
      streamTitle: session?.stream_title ?? null,
      startedAt: session?.started_at ?? null,
      durationMinutes: Math.round(durationMinutes * 10) / 10,
      totalStreamInterventions,
      totalStreamActivities,
      activeModeratorsInStream: rankedRaw.length,
      moderators,
    };
  }

  getModeratorProfile(
    moderatorId: number,
    days = 14
  ): {
    days: number;
    moderator: ModeratorSummary;
    activitySeries: Array<{
      date: string;
      label: string;
      moderationActions: number;
      chatMessages: number;
      timeouts: number;
      bans: number;
      deletes: number;
      unbans: number;
      activeHours: number;
      totalEvents: number;
    }>;
    weeklyHeatmap: {
      cells: Array<{
        dayOfWeek: number;
        hour: number;
        totalEvents: number;
        moderationActions: number;
        chatMessages: number;
      }>;
      maxCellCount: number;
      peakDayOfWeek: number | null;
      peakHour: number | null;
      peakWindowCount: number;
      activeSlotsCount: number;
    };
    attendanceHistory: ModeratorAttendanceHistoryEntry[];
    activities: Array<{
      id: number;
      activity_type: string;
      summary: string;
      occurred_at: string;
      metadata: unknown;
    }>;
    recentModerationActions: Array<{
      id: number;
      actionType: string;
      targetUsername: string | null;
      durationMinutes: number | null;
      reason: string | null;
      occurredAt: string;
    }>;
  } | null {
    const rawMod = this.db.prepare('SELECT * FROM moderators WHERE id = ?').get(moderatorId) as
      | ModeratorRow
      | undefined;
    if (!rawMod) return null;

    const clampedDays = Math.min(90, Math.max(1, Math.round(Number(days) || 14)));
    const allMods = this.list({ broadcasterUserId: rawMod.broadcaster_user_id, sortBy: 'score' });
    const enriched = allMods.find((m) => m.id === moderatorId);
    if (!enriched) return null;

    const attendanceHistory = this.getModeratorAttendanceHistory(moderatorId, 40);
    const rawActivities = this.getActivityHistory(moderatorId, 60) as Array<Record<string, unknown>>;
    const activities = rawActivities.map((a) => ({
      id: Number(a.id),
      activity_type: String(a.activity_type ?? ''),
      summary: String(a.summary ?? ''),
      occurred_at: String(a.occurred_at ?? ''),
      metadata: a.metadata ?? null,
    }));

    const modActionsRows = this.db
      .prepare(
        `SELECT id, action_type, target_username, duration_minutes, reason, occurred_at
         FROM moderation_events
         WHERE broadcaster_user_id = ?
           AND result = 'SUCCESS'
           AND (
             moderator_kick_id = ?
             OR LOWER(COALESCE(moderator_username, '')) = LOWER(?)
           )
         ORDER BY occurred_at DESC, id DESC
         LIMIT 50`
      )
      .all(rawMod.broadcaster_user_id, rawMod.kick_user_id, rawMod.username) as Array<{
      id: number;
      action_type: string;
      target_username: string | null;
      duration_minutes: number | null;
      reason: string | null;
      occurred_at: string;
    }>;

    const todayUtc = new Date();
    todayUtc.setUTCHours(0, 0, 0, 0);
    const startUtc = new Date(todayUtc.getTime() - (clampedDays - 1) * 86_400_000);
    const startDateKey = startUtc.toISOString().slice(0, 10);

    const activityDailyRows = this.db
      .prepare(
        `SELECT substr(replace(occurred_at, ' ', 'T'), 1, 10) AS day_key,
                SUM(CASE WHEN activity_type = 'CHAT_MESSAGE' THEN 1 ELSE 0 END) AS chat_messages,
                SUM(CASE WHEN activity_type = 'TIMEOUT' THEN 1 ELSE 0 END) AS timeouts,
                SUM(CASE WHEN activity_type = 'BAN' THEN 1 ELSE 0 END) AS bans,
                SUM(CASE WHEN activity_type = 'DELETE_MESSAGE' THEN 1 ELSE 0 END) AS deletes,
                SUM(CASE WHEN activity_type = 'UNBAN' THEN 1 ELSE 0 END) AS unbans,
                SUM(CASE WHEN activity_type IN ('TIMEOUT', 'BAN', 'DELETE_MESSAGE', 'UNBAN', 'STREAM_MODE') THEN 1 ELSE 0 END) AS mod_actions
         FROM moderator_activities
         WHERE moderator_id = ?
           AND substr(replace(occurred_at, ' ', 'T'), 1, 10) >= ?
         GROUP BY day_key`
      )
      .all(moderatorId, startDateKey) as Array<{
      day_key: string;
      chat_messages: number;
      timeouts: number;
      bans: number;
      deletes: number;
      unbans: number;
      mod_actions: number;
    }>;

    const fullAttendanceForSeries = this.getModeratorAttendanceHistory(moderatorId, 200);
    const minutesByDay = new Map<string, number>();
    for (const entry of fullAttendanceForSeries) {
      const dayKey = entry.startedAt.replace(' ', 'T').slice(0, 10);
      if (dayKey >= startDateKey) {
        minutesByDay.set(dayKey, (minutesByDay.get(dayKey) ?? 0) + Number(entry.attendedMinutes || 0));
      }
    }

    const activityByDay = new Map(activityDailyRows.map((r) => [r.day_key, r]));

    const activitySeries: Array<{
      date: string;
      label: string;
      moderationActions: number;
      chatMessages: number;
      timeouts: number;
      bans: number;
      deletes: number;
      unbans: number;
      activeHours: number;
      totalEvents: number;
    }> = [];

    for (let i = 0; i < clampedDays; i += 1) {
      const d = new Date(startUtc.getTime() + i * 86_400_000);
      const dateKey = d.toISOString().slice(0, 10);
      const act = activityByDay.get(dateKey);
      const mins = minutesByDay.get(dateKey) ?? 0;
      const chatMessages = Number(act?.chat_messages || 0);
      const moderationActions = Number(act?.mod_actions || 0);
      activitySeries.push({
        date: dateKey,
        label: dateKey.slice(5),
        moderationActions,
        chatMessages,
        timeouts: Number(act?.timeouts || 0),
        bans: Number(act?.bans || 0),
        deletes: Number(act?.deletes || 0),
        unbans: Number(act?.unbans || 0),
        activeHours: Math.round((mins / 60) * 100) / 100,
        totalEvents: chatMessages + moderationActions,
      });
    }

    const heatmapRows = this.db
      .prepare(
        `SELECT CAST(strftime('%w', replace(occurred_at, ' ', 'T')) AS INTEGER) AS day_of_week,
                CAST(strftime('%H', replace(occurred_at, ' ', 'T')) AS INTEGER) AS hour_of_day,
                SUM(CASE WHEN activity_type = 'CHAT_MESSAGE' THEN 1 ELSE 0 END) AS chat_messages,
                SUM(CASE WHEN activity_type IN ('TIMEOUT', 'BAN', 'DELETE_MESSAGE', 'UNBAN', 'STREAM_MODE') THEN 1 ELSE 0 END) AS mod_actions,
                COUNT(*) AS total_events
         FROM moderator_activities
         WHERE moderator_id = ?
           AND substr(replace(occurred_at, ' ', 'T'), 1, 10) >= ?
         GROUP BY day_of_week, hour_of_day
         ORDER BY day_of_week ASC, hour_of_day ASC`
      )
      .all(moderatorId, startDateKey) as Array<{
      day_of_week: number | null;
      hour_of_day: number | null;
      chat_messages: number;
      mod_actions: number;
      total_events: number;
    }>;

    const heatmapCells: Array<{
      dayOfWeek: number;
      hour: number;
      totalEvents: number;
      moderationActions: number;
      chatMessages: number;
    }> = [];
    let maxCellCount = 0;
    let peakDayOfWeek: number | null = null;
    let peakHour: number | null = null;

    for (const r of heatmapRows) {
      if (r.day_of_week == null || r.hour_of_day == null) continue;
      const dayOfWeek = Math.max(0, Math.min(6, Number(r.day_of_week)));
      const hour = Math.max(0, Math.min(23, Number(r.hour_of_day)));
      const moderationActions = Number(r.mod_actions || 0);
      const chatMessages = Number(r.chat_messages || 0);
      const totalEvents = Number(r.total_events || 0);
      if (totalEvents <= 0) continue;
      heatmapCells.push({
        dayOfWeek,
        hour,
        totalEvents,
        moderationActions,
        chatMessages,
      });
      if (totalEvents > maxCellCount) {
        maxCellCount = totalEvents;
        peakDayOfWeek = dayOfWeek;
        peakHour = hour;
      }
    }

    return {
      days: clampedDays,
      moderator: enriched,
      activitySeries,
      weeklyHeatmap: {
        cells: heatmapCells,
        maxCellCount,
        peakDayOfWeek,
        peakHour,
        peakWindowCount: maxCellCount,
        activeSlotsCount: heatmapCells.length,
      },
      attendanceHistory,
      activities,
      recentModerationActions: modActionsRows.map((r) => ({
        id: r.id,
        actionType: r.action_type,
        targetUsername: r.target_username,
        durationMinutes: r.duration_minutes,
        reason: r.reason,
        occurredAt: r.occurred_at,
      })),
    };
  }

  exportAllModeratorsCsv(broadcasterUserId?: string): string {
    const mods = this.list({ broadcasterUserId, sortBy: 'score' });
    const esc = (v: unknown) => {
      const raw = String(v ?? '');
      const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const headers = [
      'Rank',
      'Username',
      'Display Name',
      'Kick User ID',
      'Status',
      'Score',
      'Streams Attended',
      'Total Streams',
      'Avg Attendance %',
      'Total Attended Hours',
      'Total Attended Minutes',
      'Lifetime Timeouts',
      'Lifetime Bans',
      'Lifetime Deleted Messages',
      'Lifetime Unbans',
      'Lifetime Total Mod Actions',
      'Lifetime Chat Messages',
      'Latest Stream Scope',
      'Latest Stream Attended',
      'Latest Stream Minutes',
      'Latest Stream %',
      'Latest Stream Timeouts',
      'Latest Stream Bans',
      'Latest Stream Deletes',
      'Latest Stream Messages',
      'Last Activity At',
    ];
    const lines = [
      headers.map(esc).join(','),
      ...mods.map((m) =>
        [
          m.rank,
          m.username,
          m.displayName ?? '',
          m.kickUserId,
          m.status,
          m.performanceScore,
          m.streamsAttendedCount,
          m.totalStreamsCount,
          m.avgAttendancePercent,
          m.totalAttendedHours,
          m.totalAttendedMinutes,
          m.lifetimeTimeoutsCount,
          m.lifetimeBansCount,
          m.lifetimeDeletesCount,
          m.lifetimeUnbansCount,
          m.moderationActionCount,
          m.chatMessageCount,
          m.latestStreamScope,
          m.latestStreamAttended ? 'YES' : 'NO',
          m.latestStreamAttendedMinutes,
          m.latestStreamAttendancePercent,
          m.latestStreamTimeouts,
          m.latestStreamBans,
          m.latestStreamDeletes,
          m.latestStreamMessages,
          m.lastActivityAt ?? '',
        ]
          .map(esc)
          .join(',')
      ),
    ];
    return `\uFEFF${lines.join('\n')}`;
  }

  exportSingleModeratorCsv(moderatorId: number): { filename: string; csv: string } | null {
    const profile = this.getModeratorProfile(moderatorId);
    if (!profile) return null;

    const m = profile.moderator;
    const esc = (v: unknown) => {
      const raw = String(v ?? '');
      const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const lines: string[] = [
      ['Section', 'Username', 'Kick User ID', 'Rank', 'Score', 'Streams Attended', 'Total Streams', 'Avg Attendance %', 'Total Hours', 'Total Minutes', 'Lifetime Timeouts', 'Lifetime Bans', 'Lifetime Deletes', 'Lifetime Unbans', 'Lifetime Chat Messages'].map(esc).join(','),
      [
        'MODERATOR_PROFILE',
        m.username,
        m.kickUserId,
        m.rank,
        m.performanceScore,
        m.streamsAttendedCount,
        m.totalStreamsCount,
        m.avgAttendancePercent,
        m.totalAttendedHours,
        m.totalAttendedMinutes,
        m.lifetimeTimeoutsCount,
        m.lifetimeBansCount,
        m.lifetimeDeletesCount,
        m.lifetimeUnbansCount,
        m.chatMessageCount,
      ]
        .map(esc)
        .join(','),
      '',
      ['Stream ID', 'Stream Title', 'Status', 'Started At', 'Stream Duration (min)', 'Attended (min)', 'Attendance %', 'Messages', 'Timeouts', 'Bans', 'Deletes', 'Unbans', 'First Seen', 'Last Seen'].map(esc).join(','),
      ...profile.attendanceHistory.map((h) =>
        [
          h.streamSessionId,
          h.streamTitle ?? `Stream #${h.streamSessionId}`,
          h.status,
          h.startedAt,
          h.streamDurationMinutes,
          h.attendedMinutes,
          h.attendancePercent,
          h.messagesCount,
          h.timeoutsCount,
          h.bansCount,
          h.deletesCount,
          h.unbansCount,
          h.firstSeenAt,
          h.lastSeenAt,
        ]
          .map(esc)
          .join(',')
      ),
    ];

    const safeName = m.username.replace(/[^a-zA-Z0-9_-]/g, '_');
    return {
      filename: `moderator-${safeName}-stats.csv`,
      csv: `\uFEFF${lines.join('\n')}`,
    };
  }
}

function safeParse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}
