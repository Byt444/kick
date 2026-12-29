import type Database from 'better-sqlite3';
import type { AuthUser } from '../auth/authService.ts';
import type { KickApiClient } from '../kick/kickApiClient.ts';
import { OFFICIAL_KICK_UNSUPPORTED_CAPABILITIES } from '../kick/kickApiClient.ts';
import type { AuditService } from './auditService.ts';
import type { RealtimeService } from './realtimeService.ts';
import type { ModeratorService } from './moderatorService.ts';

export interface StreamModeRecord {
  id: number;
  name: string;
  description: string;
  categoryId: string | null;
  categoryName: string | null;
  durationMinutes: number;
  autoEnd: boolean;
  autoChatMessage: string;
  pinnedMessage: string;
  isEnabled: boolean;
  createdBy: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface ModeStepResult {
  step: 'UPDATE_CATEGORY' | 'SEND_CHAT_MESSAGE' | 'PIN_MESSAGE';
  status: 'SUCCESS' | 'FAILED' | 'SKIPPED' | 'UNSUPPORTED';
  message: string;
}

export interface ModeHistoryRecord {
  id: number;
  streamModeId: number | null;
  modeName: string;
  broadcasterUserId: string;
  activatedBy: number | null;
  endedBy: number | null;
  status: 'ACTIVE' | 'ENDED' | 'EXPIRED' | 'FAILED';
  startedAt: string;
  scheduledEndAt: string | null;
  endedAt: string | null;
  actionResults: ModeStepResult[];
  remainingSeconds: number | null;
}

export class StreamModeService {
  constructor(
    private readonly db: Database.Database,
    private readonly kickApi: KickApiClient,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
    private readonly moderatorService: ModeratorService
  ) {}

  listModes(): StreamModeRecord[] {
    const rows = this.db.prepare('SELECT * FROM stream_modes ORDER BY id DESC').all() as Array<Record<string, unknown>>;
    return rows.map(mapModeRow);
  }

  getModeById(id: number): StreamModeRecord | null {
    const row = this.db.prepare('SELECT * FROM stream_modes WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? mapModeRow(row) : null;
  }

  createMode(
    input: {
      name: string;
      description?: string;
      categoryId?: string | null;
      categoryName?: string | null;
      durationMinutes: number;
      autoEnd: boolean;
      autoChatMessage?: string;
      pinnedMessage?: string;
      isEnabled?: boolean;
    },
    actor: AuthUser,
    ipAddress?: string
  ): StreamModeRecord {
    const res = this.db
      .prepare(
        `INSERT INTO stream_modes (
           name, description, category_id, category_name, duration_minutes,
           auto_end, auto_chat_message, pinned_message, is_enabled, created_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.name.trim(),
        (input.description ?? '').trim(),
        input.categoryId ?? null,
        input.categoryName ?? null,
        input.durationMinutes,
        input.autoEnd ? 1 : 0,
        (input.autoChatMessage ?? '').trim(),
        (input.pinnedMessage ?? '').trim(),
        input.isEnabled === false ? 0 : 1,
        actor.id
      );

    const mode = this.getModeById(Number(res.lastInsertRowid))!;
    this.audit.record({
      actorUserId: actor.id,
      actorUsername: actor.username,
      actorRole: actor.role,
      action: 'STREAM_MODE_CREATED',
      resourceType: 'stream_mode',
      resourceId: mode.id,
      details: { name: mode.name, categoryId: mode.categoryId, durationMinutes: mode.durationMinutes },
      ipAddress,
    });
    return mode;
  }

  updateMode(
    id: number,
    input: {
      name?: string;
      description?: string;
      categoryId?: string | null;
      categoryName?: string | null;
      durationMinutes?: number;
      autoEnd?: boolean;
      autoChatMessage?: string;
      pinnedMessage?: string;
      isEnabled?: boolean;
    },
    actor: AuthUser,
    ipAddress?: string
  ): StreamModeRecord | null {
    const existing = this.getModeById(id);
    if (!existing) return null;

    this.db
      .prepare(
        `UPDATE stream_modes
         SET name = ?, description = ?, category_id = ?, category_name = ?,
             duration_minutes = ?, auto_end = ?, auto_chat_message = ?,
             pinned_message = ?, is_enabled = ?, updated_at = datetime('now')
         WHERE id = ?`
      )
      .run(
        input.name !== undefined ? input.name.trim() : existing.name,
        input.description !== undefined ? input.description.trim() : existing.description,
        input.categoryId !== undefined ? input.categoryId : existing.categoryId,
        input.categoryName !== undefined ? input.categoryName : existing.categoryName,
        input.durationMinutes !== undefined ? input.durationMinutes : existing.durationMinutes,
        input.autoEnd !== undefined ? (input.autoEnd ? 1 : 0) : existing.autoEnd ? 1 : 0,
        input.autoChatMessage !== undefined ? input.autoChatMessage.trim() : existing.autoChatMessage,
        input.pinnedMessage !== undefined ? input.pinnedMessage.trim() : existing.pinnedMessage,
        input.isEnabled !== undefined ? (input.isEnabled ? 1 : 0) : existing.isEnabled ? 1 : 0,
        id
      );

    const updated = this.getModeById(id)!;
    this.audit.record({
      actorUserId: actor.id,
      actorUsername: actor.username,
      actorRole: actor.role,
      action: 'STREAM_MODE_UPDATED',
      resourceType: 'stream_mode',
      resourceId: id,
      details: { name: updated.name },
      ipAddress,
    });
    return updated;
  }

  deleteMode(id: number, actor: AuthUser, ipAddress?: string): boolean {
    const existing = this.getModeById(id);
    if (!existing) return false;
    this.db.prepare('DELETE FROM stream_modes WHERE id = ?').run(id);
    this.audit.record({
      actorUserId: actor.id,
      actorUsername: actor.username,
      actorRole: actor.role,
      action: 'STREAM_MODE_DELETED',
      resourceType: 'stream_mode',
      resourceId: id,
      details: { name: existing.name },
      ipAddress,
    });
    return true;
  }

  getActiveMode(): ModeHistoryRecord | null {
    const row = this.db
      .prepare("SELECT * FROM mode_history WHERE status = 'ACTIVE' ORDER BY id DESC LIMIT 1")
      .get() as Record<string, unknown> | undefined;
    return row ? mapHistoryRow(row) : null;
  }

  listHistory(limit = 30): ModeHistoryRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM mode_history ORDER BY id DESC LIMIT ?')
      .all(Math.min(Math.max(limit, 1), 100)) as Array<Record<string, unknown>>;
    return rows.map(mapHistoryRow);
  }

  async activateMode(id: number, actor: AuthUser, ipAddress?: string): Promise<ModeHistoryRecord> {
    const mode = this.getModeById(id);
    if (!mode) {
      throw Object.assign(new Error('Stream mode not found'), { statusCode: 404, code: 'MODE_NOT_FOUND' });
    }
    if (!mode.isEnabled) {
      throw Object.assign(new Error('This stream mode is currently disabled'), { statusCode: 400, code: 'MODE_DISABLED' });
    }

    const activeTarget = this.db
      .prepare('SELECT broadcaster_user_id, slug, channel_name FROM target_channels WHERE is_active = 1 LIMIT 1')
      .get() as { broadcaster_user_id: string; slug: string; channel_name: string } | undefined;

    if (!activeTarget) {
      throw Object.assign(new Error('No active Target Channel selected. Select a target channel first.'), {
        statusCode: 400,
        code: 'NO_TARGET_CHANNEL',
      });
    }

    this.db
      .prepare("UPDATE mode_history SET status = 'ENDED', ended_by = ?, ended_at = ? WHERE status = 'ACTIVE'")
      .run(actor.id, new Date().toISOString());

    const stepResults: ModeStepResult[] = [];

    if (mode.categoryId) {
      try {
        await this.kickApi.updateChannelMetadata({
          broadcasterUserId: activeTarget.broadcaster_user_id,
          categoryId: mode.categoryId,
        });
        this.db
          .prepare(
            "UPDATE target_channels SET category_id = ?, category_name = COALESCE(?, category_name), updated_at = datetime('now') WHERE broadcaster_user_id = ?"
          )
          .run(mode.categoryId, mode.categoryName, activeTarget.broadcaster_user_id);
        stepResults.push({
          step: 'UPDATE_CATEGORY',
          status: 'SUCCESS',
          message: `Updated target channel category to ${mode.categoryName || mode.categoryId}`,
        });
      } catch (err) {
        stepResults.push({
          step: 'UPDATE_CATEGORY',
          status: 'FAILED',
          message: err instanceof Error ? err.message : 'Failed to update Kick channel category',
        });
      }
    } else {
      stepResults.push({
        step: 'UPDATE_CATEGORY',
        status: 'SKIPPED',
        message: 'No category configured for this mode',
      });
    }

    if (mode.autoChatMessage) {
      try {
        const sent = await this.kickApi.sendChatMessage({
          broadcasterUserId: activeTarget.broadcaster_user_id,
          content: mode.autoChatMessage,
        });
        stepResults.push({
          step: 'SEND_CHAT_MESSAGE',
          status: 'SUCCESS',
          message: sent.messageId
            ? `Sent chat message (ID: ${sent.messageId})`
            : 'Sent chat message to target channel',
        });
      } catch (err) {
        stepResults.push({
          step: 'SEND_CHAT_MESSAGE',
          status: 'FAILED',
          message: err instanceof Error ? err.message : 'Failed to send Kick chat message',
        });
      }
    } else {
      stepResults.push({
        step: 'SEND_CHAT_MESSAGE',
        status: 'SKIPPED',
        message: 'No automatic chat message configured',
      });
    }

    if (mode.pinnedMessage) {
      stepResults.push({
        step: 'PIN_MESSAGE',
        status: 'UNSUPPORTED',
        message: OFFICIAL_KICK_UNSUPPORTED_CAPABILITIES.pin_messages.reasonEn,
      });
    }

    const startedAt = new Date();
    const scheduledEndAt = mode.autoEnd
      ? new Date(startedAt.getTime() + mode.durationMinutes * 60_000).toISOString()
      : null;

    const insertRes = this.db
      .prepare(
        `INSERT INTO mode_history (
           stream_mode_id, mode_name, broadcaster_user_id, activated_by,
           status, started_at, scheduled_end_at, action_results_json
         ) VALUES (?, ?, ?, ?, 'ACTIVE', ?, ?, ?)`
      )
      .run(
        mode.id,
        mode.name,
        activeTarget.broadcaster_user_id,
        actor.id,
        startedAt.toISOString(),
        scheduledEndAt,
        JSON.stringify(stepResults)
      );

    const record = mapHistoryRow(
      this.db.prepare('SELECT * FROM mode_history WHERE id = ?').get(Number(insertRes.lastInsertRowid)) as Record<
        string,
        unknown
      >
    );

    const oauthRow = this.db
      .prepare("SELECT kick_user_id, kick_username FROM oauth_accounts WHERE provider = 'kick' LIMIT 1")
      .get() as { kick_user_id: string; kick_username: string } | undefined;

    if (oauthRow) {
      this.moderatorService.recordObservedActivity({
        broadcasterUserId: activeTarget.broadcaster_user_id,
        kickUserId: oauthRow.kick_user_id,
        username: oauthRow.kick_username,
        activityType: 'STREAM_MODE',
        summary: `Activated Stream Mode "${mode.name}"`,
        metadata: { modeId: mode.id, stepResults },
      });
    }

    this.audit.record({
      actorUserId: actor.id,
      actorUsername: actor.username,
      actorRole: actor.role,
      action: 'STREAM_MODE_ACTIVATED',
      resourceType: 'stream_mode',
      resourceId: mode.id,
      details: { broadcasterUserId: activeTarget.broadcaster_user_id, stepResults },
      ipAddress,
    });

    this.realtime.emit('stream_mode:changed', { activeMode: record });
    return record;
  }

  endActiveMode(actor: AuthUser, ipAddress?: string): ModeHistoryRecord | null {
    const active = this.getActiveMode();
    if (!active) return null;

    const endedAt = new Date().toISOString();
    this.db
      .prepare("UPDATE mode_history SET status = 'ENDED', ended_by = ?, ended_at = ? WHERE id = ?")
      .run(actor.id, endedAt, active.id);

    const updated = mapHistoryRow(
      this.db.prepare('SELECT * FROM mode_history WHERE id = ?').get(active.id) as Record<string, unknown>
    );

    this.audit.record({
      actorUserId: actor.id,
      actorUsername: actor.username,
      actorRole: actor.role,
      action: 'STREAM_MODE_ENDED',
      resourceType: 'stream_mode',
      resourceId: active.streamModeId ?? active.id,
      details: { modeName: active.modeName },
      ipAddress,
    });

    this.realtime.emit('stream_mode:changed', { activeMode: null, lastEnded: updated });
    return updated;
  }

  expireDueModes(nowMs = Date.now()): ModeHistoryRecord[] {
    const activeRows = this.db
      .prepare("SELECT * FROM mode_history WHERE status = 'ACTIVE' AND scheduled_end_at IS NOT NULL")
      .all() as Array<Record<string, unknown>>;

    const expired: ModeHistoryRecord[] = [];
    for (const row of activeRows) {
      const endTs = new Date(String(row.scheduled_end_at)).getTime();
      if (!Number.isNaN(endTs) && endTs <= nowMs) {
        const nowIso = new Date(nowMs).toISOString();
        this.db
          .prepare("UPDATE mode_history SET status = 'EXPIRED', ended_at = ? WHERE id = ?")
          .run(nowIso, row.id);
        const rec = mapHistoryRow(
          this.db.prepare('SELECT * FROM mode_history WHERE id = ?').get(row.id) as Record<string, unknown>
        );
        expired.push(rec);
        this.realtime.emit('stream_mode:changed', { activeMode: null, lastEnded: rec });
      }
    }
    return expired;
  }
}

function mapModeRow(row: Record<string, unknown>): StreamModeRecord {
  return {
    id: Number(row.id),
    name: String(row.name),
    description: String(row.description ?? ''),
    categoryId: row.category_id != null ? String(row.category_id) : null,
    categoryName: row.category_name != null ? String(row.category_name) : null,
    durationMinutes: Number(row.duration_minutes),
    autoEnd: Number(row.auto_end) === 1,
    autoChatMessage: String(row.auto_chat_message ?? ''),
    pinnedMessage: String(row.pinned_message ?? ''),
    isEnabled: Number(row.is_enabled) === 1,
    createdBy: row.created_by != null ? Number(row.created_by) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapHistoryRow(row: Record<string, unknown>): ModeHistoryRecord {
  let actionResults: ModeStepResult[] = [];
  try {
    actionResults = JSON.parse(String(row.action_results_json ?? '[]')) as ModeStepResult[];
  } catch {
    actionResults = [];
  }

  let remainingSeconds: number | null = null;
  if (row.status === 'ACTIVE' && row.scheduled_end_at) {
    const diff = Math.floor((new Date(String(row.scheduled_end_at)).getTime() - Date.now()) / 1000);
    remainingSeconds = Math.max(0, diff);
  }

  return {
    id: Number(row.id),
    streamModeId: row.stream_mode_id != null ? Number(row.stream_mode_id) : null,
    modeName: String(row.mode_name),
    broadcasterUserId: String(row.broadcaster_user_id),
    activatedBy: row.activated_by != null ? Number(row.activated_by) : null,
    endedBy: row.ended_by != null ? Number(row.ended_by) : null,
    status: String(row.status) as ModeHistoryRecord['status'],
    startedAt: String(row.started_at),
    scheduledEndAt: row.scheduled_end_at != null ? String(row.scheduled_end_at) : null,
    endedAt: row.ended_at != null ? String(row.ended_at) : null,
    actionResults,
    remainingSeconds,
  };
}
