import bcrypt from 'bcryptjs';
import type Database from 'better-sqlite3';
import type { AppConfig } from '../config/env.ts';
import { randomToken, sha256Hex } from '../utils/crypto.ts';
import { resolveUserPermissions, type PermissionKey, type UserRole } from './permissions.ts';
import type { AuditService } from '../services/auditService.ts';

export interface AuthUser {
  id: number;
  username: string;
  displayName: string;
  role: UserRole;
  isActive: boolean;
  lastLoginAt: string | null;
  permissions: PermissionKey[];
}

export interface SessionContext {
  sessionId: string;
  csrfToken: string;
  expiresAt: string;
  user: AuthUser;
}

interface UserRow {
  id: number;
  username: string;
  display_name: string;
  password_hash: string;
  role: UserRole;
  is_active: number;
  last_login_at: string | null;
}

export class AuthService {
  private readonly bcryptRounds: number;
  private readonly dummyPasswordHash: string;

  constructor(
    private readonly db: Database.Database,
    private readonly config: AppConfig,
    private readonly audit: AuditService
  ) {
    this.bcryptRounds = config.nodeEnv === 'test' ? 6 : 12;
    this.dummyPasswordHash = bcrypt.hashSync('invalid-placeholder-password', this.bcryptRounds);
  }

  hasAnyOwner(): boolean {
    const row = this.db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'OWNER'").get() as { count: number };
    return row.count > 0;
  }

  hasAnyUsers(): boolean {
    const row = this.db.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number };
    return row.count > 0;
  }

  async bootstrapOwnerFromEnv(): Promise<{ initialized: boolean; source: 'env' | 'existing' | 'pending_setup' }> {
    if (this.hasAnyOwner()) {
      return { initialized: true, source: 'existing' };
    }

    if (this.config.ownerUsername && this.config.ownerPassword) {
      if (this.config.ownerPassword.length < 8) {
        throw new Error('OWNER_PASSWORD must be at least 8 characters long');
      }
      const passwordHash = await bcrypt.hash(this.config.ownerPassword, this.bcryptRounds);
      this.db
        .prepare(
          `INSERT INTO users (username, display_name, password_hash, role, is_active)
           VALUES (?, ?, ?, 'OWNER', 1)`
        )
        .run(this.config.ownerUsername, this.config.ownerUsername, passwordHash);

      this.audit.record({
        actorUsername: 'system',
        actorRole: 'SYSTEM',
        action: 'OWNER_BOOTSTRAPPED',
        resourceType: 'user',
        details: { username: this.config.ownerUsername, source: 'env' },
      });
      return { initialized: true, source: 'env' };
    }

    return { initialized: false, source: 'pending_setup' };
  }

  async setupInitialOwner(params: {
    username: string;
    displayName: string;
    password: string;
    ipAddress?: string;
  }): Promise<AuthUser> {
    if (this.hasAnyUsers()) {
      throw new AuthError('Initial owner account has already been configured', 403, 'OWNER_ALREADY_EXISTS');
    }
    if (params.password.length < 8) {
      throw new AuthError('Password must be at least 8 characters long', 400, 'WEAK_PASSWORD');
    }

    const passwordHash = await bcrypt.hash(params.password, this.bcryptRounds);
    const insertTx = this.db.transaction(() => {
      if (this.hasAnyUsers()) {
        throw new AuthError('Initial owner account has already been configured', 403, 'OWNER_ALREADY_EXISTS');
      }
      const result = this.db
        .prepare(
          `INSERT INTO users (username, display_name, password_hash, role, is_active)
           VALUES (?, ?, ?, 'OWNER', 1)`
        )
        .run(params.username.trim(), params.displayName.trim(), passwordHash);
      return Number(result.lastInsertRowid);
    });
    const userId = insertTx();
    this.audit.record({
      actorUserId: userId,
      actorUsername: params.username.trim(),
      actorRole: 'OWNER',
      action: 'OWNER_SETUP_COMPLETED',
      resourceType: 'user',
      resourceId: userId,
      ipAddress: params.ipAddress,
    });

    return this.getAuthUserById(userId)!;
  }

  async login(params: {
    username: string;
    password: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<{ rawToken: string; session: SessionContext }> {
    const row = this.db
      .prepare(
        `SELECT id, username, display_name, password_hash, role, is_active, last_login_at
         FROM users WHERE username = ?`
      )
      .get(params.username.trim()) as UserRow | undefined;

    if (!row || row.is_active !== 1) {
      await bcrypt.compare(params.password, this.dummyPasswordHash);
      throw new AuthError('Invalid username or password', 401, 'INVALID_CREDENTIALS');
    }

    const valid = await bcrypt.compare(params.password, row.password_hash);
    if (!valid) {
      this.audit.record({
        actorUserId: row.id,
        actorUsername: row.username,
        actorRole: row.role,
        action: 'LOGIN_FAILED',
        resourceType: 'session',
        ipAddress: params.ipAddress,
      });
      throw new AuthError('Invalid username or password', 401, 'INVALID_CREDENTIALS');
    }

    const now = new Date();
    const expiresAt = new Date(now.getTime() + this.config.sessionTtlHours * 3600 * 1000).toISOString();
    const sessionId = randomToken(16);
    const rawToken = randomToken(32);
    const tokenHash = sha256Hex(rawToken);
    const csrfToken = randomToken(24);

    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO sessions (id, user_id, token_hash, csrf_token, ip_address, user_agent, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          sessionId,
          row.id,
          tokenHash,
          csrfToken,
          params.ipAddress ?? null,
          params.userAgent?.slice(0, 255) ?? null,
          expiresAt
        );

      this.db.prepare("UPDATE users SET last_login_at = datetime('now'), updated_at = datetime('now') WHERE id = ?").run(row.id);
    });
    tx();

    this.audit.record({
      actorUserId: row.id,
      actorUsername: row.username,
      actorRole: row.role,
      action: 'LOGIN_SUCCESS',
      resourceType: 'session',
      resourceId: sessionId,
      ipAddress: params.ipAddress,
    });

    const authUser = this.getAuthUserById(row.id)!;
    return {
      rawToken,
      session: {
        sessionId,
        csrfToken,
        expiresAt,
        user: authUser,
      },
    };
  }

  validateSessionToken(rawToken: string | undefined): SessionContext | null {
    if (!rawToken || rawToken.length < 16) return null;

    const tokenHash = sha256Hex(rawToken);
    const row = this.db
      .prepare(
        `SELECT s.id AS session_id, s.csrf_token, s.expires_at,
                u.id AS user_id, u.username, u.display_name, u.role, u.is_active, u.last_login_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ?`
      )
      .get(tokenHash) as
      | {
          session_id: string;
          csrf_token: string;
          expires_at: string;
          user_id: number;
          username: string;
          display_name: string;
          role: UserRole;
          is_active: number;
          last_login_at: string | null;
        }
      | undefined;

    if (!row) return null;

    if (row.is_active !== 1 || new Date(row.expires_at).getTime() <= Date.now()) {
      this.db.prepare('DELETE FROM sessions WHERE id = ?').run(row.session_id);
      return null;
    }

    this.db.prepare("UPDATE sessions SET last_seen_at = datetime('now') WHERE id = ?").run(row.session_id);

    const permissions = Array.from(resolveUserPermissions(this.db, row.user_id, row.role));
    return {
      sessionId: row.session_id,
      csrfToken: row.csrf_token,
      expiresAt: row.expires_at,
      user: {
        id: row.user_id,
        username: row.username,
        displayName: row.display_name,
        role: row.role,
        isActive: row.is_active === 1,
        lastLoginAt: row.last_login_at,
        permissions,
      },
    };
  }

  logout(sessionId: string, actor?: AuthUser, ipAddress?: string): void {
    this.db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId);
    if (actor) {
      this.audit.record({
        actorUserId: actor.id,
        actorUsername: actor.username,
        actorRole: actor.role,
        action: 'LOGOUT',
        resourceType: 'session',
        resourceId: sessionId,
        ipAddress,
      });
    }
  }

  purgeExpiredSessions(): number {
    const res = this.db
      .prepare("DELETE FROM sessions WHERE replace(expires_at, ' ', 'T') <= ?")
      .run(new Date().toISOString());
    return res.changes;
  }

  async hashPassword(password: string): Promise<string> {
    return bcrypt.hash(password, this.bcryptRounds);
  }

  async resetPassword(params: {
    targetUserId: number;
    newPassword: string;
    actor: AuthUser;
    ipAddress?: string;
  }): Promise<void> {
    if (params.actor.role !== 'OWNER') {
      throw new AuthError('Only the OWNER may reset user passwords', 403, 'OWNER_REQUIRED');
    }
    if (params.newPassword.length < 8) {
      throw new AuthError('Password must be at least 8 characters long', 400, 'WEAK_PASSWORD');
    }

    const target = this.db.prepare('SELECT id, username, role FROM users WHERE id = ?').get(params.targetUserId) as
      | { id: number; username: string; role: UserRole }
      | undefined;

    if (!target) {
      throw new AuthError('User not found', 404, 'USER_NOT_FOUND');
    }

    const hash = await this.hashPassword(params.newPassword);
    const tx = this.db.transaction(() => {
      this.db
        .prepare("UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?")
        .run(hash, target.id);

      this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id);
    });
    tx();

    this.audit.record({
      actorUserId: params.actor.id,
      actorUsername: params.actor.username,
      actorRole: params.actor.role,
      action: 'USER_PASSWORD_RESET',
      resourceType: 'user',
      resourceId: target.id,
      details: { targetUsername: target.username },
      ipAddress: params.ipAddress,
    });
  }

  getAuthUserById(userId: number): AuthUser | null {
    const row = this.db
      .prepare('SELECT id, username, display_name, role, is_active, last_login_at FROM users WHERE id = ?')
      .get(userId) as Omit<UserRow, 'password_hash'> | undefined;

    if (!row) return null;
    const permissions = Array.from(resolveUserPermissions(this.db, row.id, row.role));
    return {
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      role: row.role,
      isActive: row.is_active === 1,
      lastLoginAt: row.last_login_at,
      permissions,
    };
  }
}

export class AuthError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly code: string
  ) {
    super(message);
    this.name = 'AuthError';
  }
}
