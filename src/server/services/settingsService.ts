import type Database from 'better-sqlite3';

export interface SystemSettings {
  moderatorActiveMinutes: number;
  moderatorInactiveAlertMinutes: number;
  defaultLanguage: 'ar' | 'en';
  categoryCacheTtlMinutes: number;
  webhookReplayWindowSeconds: number;
}

const DEFAULTS: SystemSettings = {
  moderatorActiveMinutes: 5,
  moderatorInactiveAlertMinutes: 30,
  defaultLanguage: 'ar',
  categoryCacheTtlMinutes: 60,
  webhookReplayWindowSeconds: 300,
};

export class SettingsService {
  constructor(private readonly db: Database.Database) {}

  getAll(): SystemSettings {
    const rows = this.db.prepare('SELECT key, value_json FROM settings').all() as Array<{
      key: string;
      value_json: string;
    }>;

    const map = new Map<string, unknown>();
    for (const row of rows) {
      try {
        map.set(row.key, JSON.parse(row.value_json));
      } catch {

      }
    }

    return {
      moderatorActiveMinutes: toPositiveInt(map.get('moderator_active_minutes'), DEFAULTS.moderatorActiveMinutes),
      moderatorInactiveAlertMinutes: toPositiveInt(
        map.get('moderator_inactive_alert_minutes'),
        DEFAULTS.moderatorInactiveAlertMinutes
      ),
      defaultLanguage: map.get('default_language') === 'en' ? 'en' : 'ar',
      categoryCacheTtlMinutes: toPositiveInt(map.get('category_cache_ttl_minutes'), DEFAULTS.categoryCacheTtlMinutes),
      webhookReplayWindowSeconds: toPositiveInt(
        map.get('webhook_replay_window_seconds'),
        DEFAULTS.webhookReplayWindowSeconds
      ),
    };
  }

  update(partial: Partial<SystemSettings>, updatedBy?: number): SystemSettings {
    const entries: Array<[string, unknown]> = [];
    if (partial.moderatorActiveMinutes !== undefined) {
      entries.push(['moderator_active_minutes', partial.moderatorActiveMinutes]);
    }
    if (partial.moderatorInactiveAlertMinutes !== undefined) {
      entries.push(['moderator_inactive_alert_minutes', partial.moderatorInactiveAlertMinutes]);
    }
    if (partial.defaultLanguage !== undefined) {
      entries.push(['default_language', partial.defaultLanguage]);
    }
    if (partial.categoryCacheTtlMinutes !== undefined) {
      entries.push(['category_cache_ttl_minutes', partial.categoryCacheTtlMinutes]);
    }
    if (partial.webhookReplayWindowSeconds !== undefined) {
      entries.push(['webhook_replay_window_seconds', partial.webhookReplayWindowSeconds]);
    }

    const stmt = this.db.prepare(
      `INSERT INTO settings (key, value_json, updated_by, updated_at)
       VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET
         value_json = excluded.value_json,
         updated_by = excluded.updated_by,
         updated_at = datetime('now')`
    );

    const tx = this.db.transaction(() => {
      for (const [key, val] of entries) {
        stmt.run(key, JSON.stringify(val), updatedBy ?? null);
      }
    });
    tx();

    return this.getAll();
  }
}

function toPositiveInt(val: unknown, fallback: number): number {
  const num = Number(val);
  return Number.isFinite(num) && num >= 1 ? Math.floor(num) : fallback;
}
