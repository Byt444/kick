import { Router } from 'express';
import { z } from 'zod';
import type { AppServices } from './context.ts';
import {
  ALL_PERMISSIONS,
  ROLE_DEFAULT_PERMISSIONS,
  canManageTargetUser,
  resolveUserPermissions,
  type PermissionKey,
  type UserRole,
} from '../auth/permissions.ts';
import { getClientIp, requireAuth, requireCsrf, requirePermission, requireRole } from '../middleware/security.ts';

const createUserSchema = z.object({
  username: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9._-]+$/),
  displayName: z.string().trim().min(2).max(80),
  password: z.string().min(8).max(128),
  role: z.enum(['OWNER', 'ADMIN', 'MODERATOR', 'VIEWER']),
  isActive: z.boolean().optional().default(true),
});

const updateUserSchema = z.object({
  displayName: z.string().trim().min(2).max(80).optional(),
  role: z.enum(['OWNER', 'ADMIN', 'MODERATOR', 'VIEWER']).optional(),
  isActive: z.boolean().optional(),
  permissionOverrides: z
    .array(
      z.object({
        key: z.enum(ALL_PERMISSIONS),
        allowed: z.boolean(),
      })
    )
    .optional(),
});

const resetPasswordSchema = z.object({
  newPassword: z.string().min(8).max(128),
});

export function createUsersRouter(services: AppServices): Router {
  const router = Router();
  router.use(requireAuth());

  router.get('/', requirePermission('users:view'), (_req, res) => {
    const users = services.db
      .prepare(
        `SELECT id, username, display_name, role, is_active, last_login_at, created_at, updated_at
         FROM users ORDER BY id ASC`
      )
      .all() as Array<{
      id: number;
      username: string;
      display_name: string;
      role: UserRole;
      is_active: number;
      last_login_at: string | null;
      created_at: string;
      updated_at: string;
    }>;

    const overrides = services.db
      .prepare('SELECT user_id, permission_key, allowed FROM permissions')
      .all() as Array<{ user_id: number; permission_key: string; allowed: number }>;

    const overrideMap = new Map<number, Array<{ key: string; allowed: boolean }>>();
    for (const o of overrides) {
      const list = overrideMap.get(o.user_id) ?? [];
      list.push({ key: o.permission_key, allowed: o.allowed === 1 });
      overrideMap.set(o.user_id, list);
    }

    res.json({
      allPermissions: ALL_PERMISSIONS,
      roleDefaults: ROLE_DEFAULT_PERMISSIONS,
      users: users.map((u) => ({
        id: u.id,
        username: u.username,
        displayName: u.display_name,
        role: u.role,
        isActive: u.is_active === 1,
        lastLoginAt: u.last_login_at,
        createdAt: u.created_at,
        updatedAt: u.updated_at,
        effectivePermissions: Array.from(resolveUserPermissions(services.db, u.id, u.role)),
        permissionOverrides: overrideMap.get(u.id) ?? [],
      })),
    });
  });

  router.post('/', requireCsrf(), requirePermission('users:manage'), async (req, res, next) => {
    try {
      const actor = req.sessionContext!.user;
      const body = createUserSchema.parse(req.body);

      if (!canManageTargetUser(actor.role, body.role)) {
        res.status(403).json({
          error: 'Privilege escalation prevented: you cannot create a user with this role.',
          code: 'PRIVILEGE_ESCALATION_BLOCKED',
        });
        return;
      }

      const existing = services.db.prepare('SELECT id FROM users WHERE username = ?').get(body.username);
      if (existing) {
        res.status(409).json({ error: 'Username already exists', code: 'USERNAME_TAKEN' });
        return;
      }

      const hash = await services.auth.hashPassword(body.password);
      const insert = services.db
        .prepare(
          `INSERT INTO users (username, display_name, password_hash, role, is_active, created_by)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(body.username, body.displayName, hash, body.role, body.isActive ? 1 : 0, actor.id);

      const newUserId = Number(insert.lastInsertRowid);
      services.audit.record({
        actorUserId: actor.id,
        actorUsername: actor.username,
        actorRole: actor.role,
        action: 'USER_CREATED',
        resourceType: 'user',
        resourceId: newUserId,
        details: { username: body.username, role: body.role },
        ipAddress: getClientIp(req),
      });

      res.status(201).json({ user: services.auth.getAuthUserById(newUserId) });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/:id', requireCsrf(), requirePermission('users:manage'), (req, res, next) => {
    try {
      const actor = req.sessionContext!.user;
      const targetId = Number(req.params.id);
      if (!Number.isInteger(targetId)) {
        res.status(400).json({ error: 'Invalid user ID', code: 'INVALID_ID' });
        return;
      }

      const target = services.db
        .prepare('SELECT id, username, display_name, role, is_active FROM users WHERE id = ?')
        .get(targetId) as
        | { id: number; username: string; display_name: string; role: UserRole; is_active: number }
        | undefined;

      if (!target) {
        res.status(404).json({ error: 'User not found', code: 'USER_NOT_FOUND' });
        return;
      }

      const body = updateUserSchema.parse(req.body);

      if (target.id === actor.id && body.isActive === false) {
        res.status(400).json({ error: 'You cannot deactivate your own account.', code: 'SELF_DEACTIVATE_FORBIDDEN' });
        return;
      }

      if (target.role === 'OWNER' && actor.role !== 'OWNER') {
        res.status(403).json({
          error: 'Privilege escalation prevented: only an OWNER can modify an OWNER account.',
          code: 'PRIVILEGE_ESCALATION_BLOCKED',
        });
        return;
      }

      if (actor.role !== 'OWNER' && !canManageTargetUser(actor.role, target.role)) {
        res.status(403).json({
          error: 'Privilege escalation prevented: insufficient privilege to manage this account.',
          code: 'PRIVILEGE_ESCALATION_BLOCKED',
        });
        return;
      }

      if (body.role && !canManageTargetUser(actor.role, body.role)) {
        res.status(403).json({
          error: 'Privilege escalation prevented: you cannot assign this role.',
          code: 'PRIVILEGE_ESCALATION_BLOCKED',
        });
        return;
      }

      if (target.role === 'OWNER' && ((body.role && body.role !== 'OWNER') || body.isActive === false)) {
        const ownerCount = (
          services.db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'OWNER' AND is_active = 1").get() as {
            count: number;
          }
        ).count;
        if (ownerCount <= 1) {
          res.status(400).json({
            error: 'Cannot demote or deactivate the last active OWNER account.',
            code: 'LAST_OWNER_PROTECTED',
          });
          return;
        }
      }

      const tx = services.db.transaction(() => {
        services.db
          .prepare(
            `UPDATE users
             SET display_name = ?, role = ?, is_active = ?, updated_at = datetime('now')
             WHERE id = ?`
          )
          .run(
            body.displayName ?? target.display_name,
            body.role ?? target.role,
            body.isActive !== undefined ? (body.isActive ? 1 : 0) : target.is_active,
            target.id
          );

        if (body.isActive === false) {
          services.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id);
        }

        if (body.permissionOverrides && target.role !== 'OWNER') {
          services.db.prepare('DELETE FROM permissions WHERE user_id = ?').run(target.id);
          const actorPerms = new Set(actor.permissions);
          const insertPerm = services.db.prepare(
            'INSERT INTO permissions (user_id, permission_key, allowed, updated_by) VALUES (?, ?, ?, ?)'
          );
          for (const ov of body.permissionOverrides) {

            if (actor.role !== 'OWNER' && ov.allowed && !actorPerms.has(ov.key as PermissionKey)) {
              throw Object.assign(new Error(`Cannot grant permission you do not hold: ${ov.key}`), {
                statusCode: 403,
                code: 'PRIVILEGE_ESCALATION_BLOCKED',
              });
            }
            insertPerm.run(target.id, ov.key, ov.allowed ? 1 : 0, actor.id);
          }
        }
      });
      tx();

      if (body.isActive === false) {
        services.realtime.disconnectUser(target.id);
      }

      services.audit.record({
        actorUserId: actor.id,
        actorUsername: actor.username,
        actorRole: actor.role,
        action: 'USER_UPDATED',
        resourceType: 'user',
        resourceId: target.id,
        details: { targetUsername: target.username, role: body.role ?? target.role, isActive: body.isActive },
        ipAddress: getClientIp(req),
      });

      res.json({ user: services.auth.getAuthUserById(target.id) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/reset-password', requireCsrf(), requireRole('OWNER'), async (req, res, next) => {
    try {
      const targetId = Number(req.params.id);
      if (!Number.isInteger(targetId)) {
        res.status(400).json({ error: 'Invalid user ID', code: 'INVALID_ID' });
        return;
      }
      const body = resetPasswordSchema.parse(req.body);
      await services.auth.resetPassword({
        targetUserId: targetId,
        newPassword: body.newPassword,
        actor: req.sessionContext!.user,
        ipAddress: getClientIp(req),
      });
      services.realtime.disconnectUser(targetId);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/:id', requireCsrf(), requirePermission('users:manage'), (req, res) => {
    const actor = req.sessionContext!.user;
    const targetId = Number(req.params.id);
    if (!Number.isInteger(targetId)) {
      res.status(400).json({ error: 'Invalid user ID', code: 'INVALID_ID' });
      return;
    }
    if (targetId === actor.id) {
      res.status(400).json({ error: 'You cannot delete your own account.', code: 'SELF_DELETE_FORBIDDEN' });
      return;
    }
    const target = services.db.prepare('SELECT id, username, role FROM users WHERE id = ?').get(targetId) as
      | { id: number; username: string; role: UserRole }
      | undefined;
    if (!target) {
      res.status(404).json({ error: 'User not found', code: 'USER_NOT_FOUND' });
      return;
    }
    if (!canManageTargetUser(actor.role, target.role) || target.role === 'OWNER') {
      res.status(403).json({ error: 'Cannot delete this account', code: 'PRIVILEGE_ESCALATION_BLOCKED' });
      return;
    }

    services.db.prepare('DELETE FROM users WHERE id = ?').run(target.id);
    services.realtime.disconnectUser(target.id);
    services.audit.record({
      actorUserId: actor.id,
      actorUsername: actor.username,
      actorRole: actor.role,
      action: 'USER_DELETED',
      resourceType: 'user',
      resourceId: target.id,
      details: { targetUsername: target.username, targetRole: target.role },
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  });

  return router;
}
