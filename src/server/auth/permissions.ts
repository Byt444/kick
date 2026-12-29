import type Database from 'better-sqlite3';

export type UserRole = 'OWNER' | 'ADMIN' | 'MODERATOR' | 'VIEWER';

export const ALL_PERMISSIONS = [
  'dashboard:view',
  'kick:connect',
  'kick:disconnect',
  'channel:view',
  'channel:select',
  'channel:webhooks',
  'moderators:view',
  'moderators:manage',
  'logs:view',
  'logs:export',
  'chat:view',
  'chat:send',
  'chat:delete',
  'moderation:ban',
  'moderation:timeout',
  'moderation:unban',
  'modes:view',
  'modes:manage',
  'modes:activate',
  'categories:view',
  'categories:sync',
  'users:view',
  'users:manage',
  'users:reset_password',
  'settings:view',
  'settings:manage',
  'audit:view',
] as const;

export type PermissionKey = (typeof ALL_PERMISSIONS)[number];

export const ROLE_DEFAULT_PERMISSIONS: Record<UserRole, readonly PermissionKey[]> = {
  OWNER: [...ALL_PERMISSIONS],
  ADMIN: [
    'dashboard:view',
    'kick:connect',
    'kick:disconnect',
    'channel:view',
    'channel:select',
    'channel:webhooks',
    'moderators:view',
    'moderators:manage',
    'logs:view',
    'logs:export',
    'chat:view',
    'chat:send',
    'chat:delete',
    'moderation:ban',
    'moderation:timeout',
    'moderation:unban',
    'modes:view',
    'modes:manage',
    'modes:activate',
    'categories:view',
    'categories:sync',
    'users:view',
    'users:manage',
    'settings:view',
    'settings:manage',
    'audit:view',
  ],
  MODERATOR: [
    'dashboard:view',
    'channel:view',
    'moderators:view',
    'logs:view',
    'logs:export',
    'chat:view',
    'chat:send',
    'chat:delete',
    'moderation:ban',
    'moderation:timeout',
    'moderation:unban',
    'modes:view',
    'modes:activate',
    'categories:view',
    'settings:view',
  ],
  VIEWER: [
    'dashboard:view',
    'channel:view',
    'moderators:view',
    'logs:view',
    'chat:view',
    'modes:view',
    'categories:view',
  ],
};

export const ROLE_RANK: Record<UserRole, number> = {
  OWNER: 4,
  ADMIN: 3,
  MODERATOR: 2,
  VIEWER: 1,
};

export function resolveUserPermissions(db: Database.Database, userId: number, role: UserRole): Set<PermissionKey> {
  if (role === 'OWNER') {
    return new Set(ALL_PERMISSIONS);
  }

  const effective = new Set<PermissionKey>(ROLE_DEFAULT_PERMISSIONS[role]);
  const overrides = db
    .prepare('SELECT permission_key, allowed FROM permissions WHERE user_id = ?')
    .all(userId) as Array<{ permission_key: string; allowed: number }>;

  for (const row of overrides) {
    if ((ALL_PERMISSIONS as readonly string[]).includes(row.permission_key)) {
      const key = row.permission_key as PermissionKey;

      if (row.allowed === 1) {
        effective.add(key);
      } else {
        effective.delete(key);
      }
    }
  }
  return effective;
}

export function canManageTargetUser(actorRole: UserRole, targetRole: UserRole): boolean {
  if (actorRole === 'OWNER') return true;
  if (actorRole === 'ADMIN') {

    return targetRole === 'MODERATOR' || targetRole === 'VIEWER';
  }
  return false;
}
