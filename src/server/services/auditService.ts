import type Database from 'better-sqlite3';

export interface AuditEntryInput {
  actorUserId?: number | null;
  actorUsername: string;
  actorRole: string;
  action: string;
  resourceType: string;
  resourceId?: string | number | null;
  details?: Record<string, unknown>;
  ipAddress?: string | null;
}

export class AuditService {
  constructor(private readonly db: Database.Database) {}

  record(entry: AuditEntryInput): void {
    this.db
      .prepare(
        `INSERT INTO audit_logs (
          actor_user_id, actor_username, actor_role, action, resource_type, resource_id, details_json, ip_address
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        entry.actorUserId ?? null,
        entry.actorUsername,
        entry.actorRole,
        entry.action,
        entry.resourceType,
        entry.resourceId != null ? String(entry.resourceId) : null,
        entry.details ? JSON.stringify(entry.details) : null,
        entry.ipAddress ?? null
      );
  }

  list(params: {
    search?: string;
    action?: string;
    actor?: string;
    limit?: number;
    offset?: number;
  }) {
    const conditions: string[] = [];
    const values: unknown[] = [];

    if (params.search) {
      conditions.push('(actor_username LIKE ? OR action LIKE ? OR resource_type LIKE ? OR details_json LIKE ?)');
      const like = `%${params.search}%`;
      values.push(like, like, like, like);
    }
    if (params.action) {
      conditions.push('action = ?');
      values.push(params.action);
    }
    if (params.actor) {
      conditions.push('actor_username = ?');
      values.push(params.actor);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = Math.min(Math.max(params.limit ?? 50, 1), 200);
    const offset = Math.max(params.offset ?? 0, 0);

    const totalRow = this.db
      .prepare(`SELECT COUNT(*) AS count FROM audit_logs ${whereClause}`)
      .get(...values) as { count: number };

    const items = this.db
      .prepare(
        `SELECT id, actor_user_id, actor_username, actor_role, action, resource_type, resource_id, details_json, ip_address, created_at
         FROM audit_logs
         ${whereClause}
         ORDER BY id DESC
         LIMIT ? OFFSET ?`
      )
      .all(...values, limit, offset) as Array<Record<string, unknown>>;

    return {
      total: totalRow.count,
      items: items.map((row) => ({
        ...row,
        details: row.details_json ? safeJsonParse(String(row.details_json)) : null,
      })),
    };
  }
}

function safeJsonParse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}
