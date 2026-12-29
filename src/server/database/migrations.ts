import type Database from 'better-sqlite3';

export interface Migration {
  version: number;
  name: string;
  up: string;
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial_schema',
    up: `
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('OWNER', 'ADMIN', 'MODERATOR', 'VIEWER')),
        is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
        last_login_at TEXT,
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        csrf_token TEXT NOT NULL,
        ip_address TEXT,
        user_agent TEXT,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        last_seen_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

      CREATE TABLE IF NOT EXISTS permissions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        permission_key TEXT NOT NULL,
        allowed INTEGER NOT NULL CHECK (allowed IN (0, 1)),
        updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(user_id, permission_key)
      );
      CREATE INDEX IF NOT EXISTS idx_permissions_user_id ON permissions(user_id);

      CREATE TABLE IF NOT EXISTS oauth_accounts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        provider TEXT NOT NULL DEFAULT 'kick' UNIQUE,
        kick_user_id TEXT NOT NULL,
        kick_username TEXT NOT NULL,
        kick_email TEXT,
        profile_picture TEXT,
        access_token_encrypted TEXT NOT NULL,
        refresh_token_encrypted TEXT,
        token_type TEXT NOT NULL DEFAULT 'Bearer',
        scopes TEXT NOT NULL DEFAULT '',
        expires_at TEXT,
        connected_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        connected_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS target_channels (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        broadcaster_user_id TEXT NOT NULL UNIQUE,
        slug TEXT NOT NULL,
        channel_name TEXT NOT NULL,
        stream_title TEXT,
        category_id TEXT,
        category_name TEXT,
        is_live INTEGER NOT NULL DEFAULT 0 CHECK (is_live IN (0, 1)),
        viewer_count INTEGER,
        banner_picture TEXT,
        is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
        selected_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        last_synced_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_target_channels_active ON target_channels(is_active);
      CREATE INDEX IF NOT EXISTS idx_target_channels_slug ON target_channels(slug);

      CREATE TABLE IF NOT EXISTS moderators (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        broadcaster_user_id TEXT NOT NULL,
        kick_user_id TEXT NOT NULL,
        username TEXT NOT NULL,
        display_name TEXT,
        avatar_url TEXT,
        last_activity_at TEXT,
        last_activity_type TEXT,
        chat_message_count INTEGER NOT NULL DEFAULT 0,
        moderation_action_count INTEGER NOT NULL DEFAULT 0,
        inactivity_alert_active INTEGER NOT NULL DEFAULT 0 CHECK (inactivity_alert_active IN (0, 1)),
        inactivity_alerted_at TEXT,
        notes TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(broadcaster_user_id, kick_user_id)
      );
      CREATE INDEX IF NOT EXISTS idx_moderators_broadcaster ON moderators(broadcaster_user_id);
      CREATE INDEX IF NOT EXISTS idx_moderators_last_activity ON moderators(last_activity_at);

      CREATE TABLE IF NOT EXISTS moderator_activities (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        moderator_id INTEGER NOT NULL REFERENCES moderators(id) ON DELETE CASCADE,
        broadcaster_user_id TEXT NOT NULL,
        activity_type TEXT NOT NULL,
        summary TEXT NOT NULL,
        metadata_json TEXT,
        source_event_id TEXT,
        occurred_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_mod_activities_mod_id ON moderator_activities(moderator_id, occurred_at DESC);
      CREATE INDEX IF NOT EXISTS idx_mod_activities_broadcaster ON moderator_activities(broadcaster_user_id, occurred_at DESC);

      CREATE TABLE IF NOT EXISTS moderation_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id TEXT UNIQUE,
        broadcaster_user_id TEXT NOT NULL,
        channel_slug TEXT,
        moderator_kick_id TEXT,
        moderator_username TEXT,
        target_kick_id TEXT,
        target_username TEXT,
        action_type TEXT NOT NULL,
        reason TEXT,
        duration_minutes INTEGER,
        result TEXT NOT NULL DEFAULT 'SUCCESS',
        source TEXT NOT NULL DEFAULT 'webhook',
        raw_payload_json TEXT,
        occurred_at TEXT NOT NULL DEFAULT (datetime('now')),
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_mod_events_broadcaster_time ON moderation_events(broadcaster_user_id, occurred_at DESC);
      CREATE INDEX IF NOT EXISTS idx_mod_events_action_type ON moderation_events(action_type);
      CREATE INDEX IF NOT EXISTS idx_mod_events_target ON moderation_events(target_username);
      CREATE INDEX IF NOT EXISTS idx_mod_events_moderator ON moderation_events(moderator_username);

      CREATE TABLE IF NOT EXISTS chat_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        message_id TEXT NOT NULL UNIQUE,
        broadcaster_user_id TEXT NOT NULL,
        sender_kick_id TEXT NOT NULL,
        sender_username TEXT NOT NULL,
        sender_color TEXT,
        is_moderator INTEGER NOT NULL DEFAULT 0 CHECK (is_moderator IN (0, 1)),
        is_broadcaster INTEGER NOT NULL DEFAULT 0 CHECK (is_broadcaster IN (0, 1)),
        badges_json TEXT,
        content TEXT NOT NULL,
        is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
        deleted_by TEXT,
        deleted_at TEXT,
        source TEXT NOT NULL DEFAULT 'webhook',
        sent_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_chat_messages_broadcaster_time ON chat_messages(broadcaster_user_id, sent_at DESC);
      CREATE INDEX IF NOT EXISTS idx_chat_messages_sender ON chat_messages(sender_kick_id);

      CREATE TABLE IF NOT EXISTS stream_modes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        description TEXT DEFAULT '',
        category_id TEXT,
        category_name TEXT,
        duration_minutes INTEGER NOT NULL DEFAULT 60 CHECK (duration_minutes >= 1 AND duration_minutes <= 1440),
        auto_end INTEGER NOT NULL DEFAULT 1 CHECK (auto_end IN (0, 1)),
        auto_chat_message TEXT DEFAULT '',
        pinned_message TEXT DEFAULT '',
        is_enabled INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0, 1)),
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS mode_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        stream_mode_id INTEGER REFERENCES stream_modes(id) ON DELETE SET NULL,
        mode_name TEXT NOT NULL,
        broadcaster_user_id TEXT NOT NULL,
        activated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        ended_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'ENDED', 'EXPIRED', 'FAILED')),
        started_at TEXT NOT NULL DEFAULT (datetime('now')),
        scheduled_end_at TEXT,
        ended_at TEXT,
        action_results_json TEXT NOT NULL DEFAULT '[]'
      );
      CREATE INDEX IF NOT EXISTS idx_mode_history_status ON mode_history(status);
      CREATE INDEX IF NOT EXISTS idx_mode_history_started ON mode_history(started_at DESC);

      CREATE TABLE IF NOT EXISTS polls (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        broadcaster_user_id TEXT NOT NULL,
        external_poll_id TEXT,
        question TEXT NOT NULL,
        choices_json TEXT NOT NULL DEFAULT '[]',
        duration_seconds INTEGER NOT NULL DEFAULT 60,
        status TEXT NOT NULL DEFAULT 'UNSUPPORTED',
        api_support_note TEXT,
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        ended_at TEXT
      );

      CREATE TABLE IF NOT EXISTS predictions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        broadcaster_user_id TEXT NOT NULL,
        external_prediction_id TEXT,
        title TEXT NOT NULL,
        outcomes_json TEXT NOT NULL DEFAULT '[]',
        duration_seconds INTEGER NOT NULL DEFAULT 120,
        status TEXT NOT NULL DEFAULT 'UNSUPPORTED',
        api_support_note TEXT,
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        ended_at TEXT
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        actor_username TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        action TEXT NOT NULL,
        resource_type TEXT NOT NULL,
        resource_id TEXT,
        details_json TEXT,
        ip_address TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON audit_logs(actor_username);

      CREATE TABLE IF NOT EXISTS webhook_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id TEXT NOT NULL UNIQUE,
        event_type TEXT NOT NULL,
        event_version TEXT,
        signature_verified INTEGER NOT NULL CHECK (signature_verified IN (0, 1)),
        event_timestamp TEXT,
        payload_json TEXT NOT NULL,
        processing_status TEXT NOT NULL DEFAULT 'PROCESSED',
        error_message TEXT,
        received_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_webhook_events_type ON webhook_events(event_type, received_at DESC);

      CREATE TABLE IF NOT EXISTS category_cache (
        category_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        thumbnail_url TEXT,
        tags_json TEXT DEFAULT '[]',
        cached_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_category_cache_name ON category_cache(name);

      CREATE TABLE IF NOT EXISTS oauth_states (
        state TEXT PRIMARY KEY,
        code_verifier TEXT NOT NULL,
        redirect_uri TEXT NOT NULL,
        initiated_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_oauth_states_expires ON oauth_states(expires_at);
    `,
  },
  {
    version: 2,
    name: 'seed_default_settings',
    up: `
      INSERT OR IGNORE INTO settings (key, value_json) VALUES
        ('moderator_active_minutes', '5'),
        ('moderator_inactive_alert_minutes', '30'),
        ('default_language', '"ar"'),
        ('category_cache_ttl_minutes', '60'),
        ('webhook_replay_window_seconds', '300');
    `,
  },
  {
    version: 3,
    name: 'add_category_viewer_count',
    up: `
      ALTER TABLE category_cache ADD COLUMN viewer_count INTEGER;
    `,
  },
  {
    version: 4,
    name: 'add_automod_tables',
    up: `
      CREATE TABLE IF NOT EXISTS automod_word_rules (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        pattern TEXT NOT NULL,
        match_mode TEXT NOT NULL DEFAULT 'CONTAINS' CHECK (match_mode IN ('CONTAINS', 'EXACT_WORD', 'REGEX')),
        action TEXT NOT NULL DEFAULT 'TIMEOUT' CHECK (action IN ('DELETE', 'TIMEOUT', 'BAN')),
        duration_minutes INTEGER DEFAULT 10,
        delete_message INTEGER NOT NULL DEFAULT 1 CHECK (delete_message IN (0, 1)),
        reason TEXT,
        warning_reply TEXT,
        is_enabled INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0, 1)),
        trigger_count INTEGER NOT NULL DEFAULT 0,
        last_triggered_at TEXT,
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_automod_words_enabled ON automod_word_rules(is_enabled, id);

      CREATE TABLE IF NOT EXISTS automod_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        broadcaster_user_id TEXT NOT NULL,
        message_id TEXT,
        sender_kick_id TEXT NOT NULL,
        sender_username TEXT NOT NULL,
        message_content TEXT NOT NULL,
        rule_type TEXT NOT NULL,
        rule_label TEXT NOT NULL,
        action_taken TEXT NOT NULL,
        duration_minutes INTEGER,
        reason TEXT,
        result TEXT NOT NULL DEFAULT 'SUCCESS',
        error_message TEXT,
        occurred_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_automod_logs_time ON automod_logs(occurred_at DESC);
    `,
  },
  {
    version: 5,
    name: 'upgrade_automod_rule_kinds',
    up: `
      ALTER TABLE automod_word_rules ADD COLUMN rule_kind TEXT NOT NULL DEFAULT 'WORD';
      CREATE INDEX IF NOT EXISTS idx_automod_words_kind ON automod_word_rules(rule_kind, is_enabled, id);
    `,
  },
  {
    version: 6,
    name: 'add_stream_attendance_system',
    up: `
      CREATE TABLE IF NOT EXISTS stream_sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        broadcaster_user_id TEXT NOT NULL,
        channel_slug TEXT,
        stream_title TEXT,
        category_name TEXT,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        duration_minutes REAL,
        status TEXT NOT NULL DEFAULT 'LIVE' CHECK (status IN ('LIVE', 'ENDED')),
        source TEXT NOT NULL DEFAULT 'webhook',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_stream_sessions_broadcaster ON stream_sessions(broadcaster_user_id, status, started_at DESC);

      CREATE TABLE IF NOT EXISTS moderator_stream_attendance (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        stream_session_id INTEGER NOT NULL REFERENCES stream_sessions(id) ON DELETE CASCADE,
        moderator_id INTEGER NOT NULL REFERENCES moderators(id) ON DELETE CASCADE,
        broadcaster_user_id TEXT NOT NULL,
        first_seen_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        active_minutes REAL NOT NULL DEFAULT 0,
        messages_count INTEGER NOT NULL DEFAULT 0,
        bans_count INTEGER NOT NULL DEFAULT 0,
        timeouts_count INTEGER NOT NULL DEFAULT 0,
        deletes_count INTEGER NOT NULL DEFAULT 0,
        unbans_count INTEGER NOT NULL DEFAULT 0,
        UNIQUE(stream_session_id, moderator_id)
      );
      CREATE INDEX IF NOT EXISTS idx_mod_attendance_session ON moderator_stream_attendance(stream_session_id, active_minutes DESC);
      CREATE INDEX IF NOT EXISTS idx_mod_attendance_mod ON moderator_stream_attendance(moderator_id, stream_session_id DESC);
    `,
  },
  {
    version: 7,
    name: 'add_target_channel_stream_started_at',
    up: `
      ALTER TABLE target_channels ADD COLUMN stream_started_at TEXT;
    `,
  },
  {
    version: 8,
    name: 'add_stream_telemetry_samples',
    up: `
      CREATE TABLE IF NOT EXISTS stream_telemetry_samples (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        broadcaster_user_id TEXT NOT NULL,
        stream_session_id INTEGER REFERENCES stream_sessions(id) ON DELETE SET NULL,
        viewer_count INTEGER NOT NULL DEFAULT 0,
        active_chatters_10m INTEGER NOT NULL DEFAULT 0,
        messages_per_minute REAL NOT NULL DEFAULT 0,
        active_moderators INTEGER NOT NULL DEFAULT 0,
        is_live INTEGER NOT NULL DEFAULT 0 CHECK (is_live IN (0, 1)),
        sampled_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_telemetry_broadcaster_time ON stream_telemetry_samples(broadcaster_user_id, sampled_at DESC);
      CREATE INDEX IF NOT EXISTS idx_telemetry_session_time ON stream_telemetry_samples(stream_session_id, sampled_at ASC);
    `,
  },
  {
    version: 9,
    name: 'add_target_channel_chatroom_id',
    up: `
      ALTER TABLE target_channels ADD COLUMN chatroom_id TEXT;
      ALTER TABLE target_channels ADD COLUMN kick_channel_id TEXT;
    `,
  },
  {
    version: 10,
    name: 'add_stream_reports',
    up: `
      CREATE TABLE IF NOT EXISTS stream_reports (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        stream_session_id INTEGER UNIQUE REFERENCES stream_sessions(id) ON DELETE SET NULL,
        broadcaster_user_id TEXT NOT NULL,
        channel_slug TEXT,
        stream_title TEXT,
        category_name TEXT,
        started_at TEXT NOT NULL,
        ended_at TEXT NOT NULL,
        duration_minutes REAL NOT NULL DEFAULT 1,
        peak_viewers INTEGER NOT NULL DEFAULT 0,
        avg_viewers INTEGER NOT NULL DEFAULT 0,
        total_messages INTEGER NOT NULL DEFAULT 0,
        unique_chatters INTEGER NOT NULL DEFAULT 0,
        total_mod_actions INTEGER NOT NULL DEFAULT 0,
        bans_count INTEGER NOT NULL DEFAULT 0,
        timeouts_count INTEGER NOT NULL DEFAULT 0,
        deletes_count INTEGER NOT NULL DEFAULT 0,
        unbans_count INTEGER NOT NULL DEFAULT 0,
        total_tracked_mods INTEGER NOT NULL DEFAULT 0,
        present_mods_count INTEGER NOT NULL DEFAULT 0,
        absent_mods_count INTEGER NOT NULL DEFAULT 0,
        avg_attendance_percent INTEGER NOT NULL DEFAULT 0,
        attendees_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_stream_reports_broadcaster ON stream_reports(broadcaster_user_id, ended_at DESC, id DESC);
    `,
  },
];

export function runMigrations(db: Database.Database): number[] {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const appliedRows = db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>;
  const appliedVersions = new Set(appliedRows.map((r) => r.version));
  const newlyApplied: number[] = [];

  for (const migration of MIGRATIONS) {
    if (appliedVersions.has(migration.version)) continue;

    const applyTx = db.transaction(() => {
      db.exec(migration.up);
      db.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)').run(
        migration.version,
        migration.name
      );
    });
    applyTx();
    newlyApplied.push(migration.version);
  }

  return newlyApplied;
}
