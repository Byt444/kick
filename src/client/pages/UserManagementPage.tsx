import React, { useCallback, useEffect, useState } from 'react';
import { KeyRound, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useI18n } from '../i18n/translations.ts';
import { apiRequest, ApiError } from '../services/api.ts';
import {
  btnDanger,
  btnPrimary,
  btnSecondary,
  EmptyState,
  ErrorBanner,
  inputBase,
  LoadingBlock,
  Modal,
  PageHeader,
  SectionPanel,
  StatusText,
} from '../components/UiPrimitives.tsx';
import type { ClientUser } from '../layouts/DashboardLayout.tsx';

interface UserRecord {
  id: number;
  username: string;
  displayName: string;
  role: 'OWNER' | 'ADMIN' | 'MODERATOR' | 'VIEWER';
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  effectivePermissions: string[];
  permissionOverrides: Array<{ key: string; allowed: boolean }>;
}

export function UserManagementPage({
  currentUser,
  onToast,
}: {
  currentUser: ClientUser;
  onToast: (tone: 'success' | 'error' | 'warning' | 'info', msg: string) => void;
}) {
  const { t, formatDateTime } = useI18n();
  const [users, setUsers] = useState<UserRecord[]>([]);
  const [allPermissions, setAllPermissions] = useState<string[]>([]);
  const [roleDefaults, setRoleDefaults] = useState<Record<string, string[]>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<'ADMIN' | 'MODERATOR' | 'VIEWER'>('MODERATOR');
  const [saving, setSaving] = useState(false);

  const [editingUser, setEditingUser] = useState<UserRecord | null>(null);
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editRole, setEditRole] = useState<'OWNER' | 'ADMIN' | 'MODERATOR' | 'VIEWER'>('MODERATOR');
  const [editActive, setEditActive] = useState(true);
  const [editPerms, setEditPerms] = useState<Set<string>>(new Set());

  const [resetTarget, setResetTarget] = useState<UserRecord | null>(null);
  const [resetPwd, setResetPwd] = useState('');

  const canManage = currentUser.role === 'OWNER' || currentUser.permissions.includes('users:manage');
  const isOwner = currentUser.role === 'OWNER';

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiRequest<{
        allPermissions: string[];
        roleDefaults: Record<string, string[]>;
        users: UserRecord[];
      }>('/api/users');
      setUsers(res.users);
      setAllPermissions(res.allPermissions);
      setRoleDefaults(res.roleDefaults);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load users');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/api/users', {
        method: 'POST',
        body: {
          username: newUsername,
          displayName: newDisplayName || newUsername,
          password: newPassword,
          role: newRole,
        },
      });
      onToast('success', `Created user @${newUsername}`);
      setCreateOpen(false);
      setNewUsername('');
      setNewDisplayName('');
      setNewPassword('');
      await load();
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Failed to create user');
    } finally {
      setSaving(false);
    }
  };

  const openEdit = (u: UserRecord) => {
    setEditingUser(u);
    setEditDisplayName(u.displayName);
    setEditRole(u.role);
    setEditActive(u.isActive);
    setEditPerms(new Set(u.effectivePermissions));
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setSaving(true);
    try {
      const defaults = new Set(roleDefaults[editRole] ?? []);
      const overrides: Array<{ key: string; allowed: boolean }> = [];
      if (editRole !== 'OWNER') {
        for (const perm of allPermissions) {
          const isChecked = editPerms.has(perm);
          const isDefault = defaults.has(perm);
          if (isChecked !== isDefault) {
            overrides.push({ key: perm, allowed: isChecked });
          }
        }
      }

      await apiRequest(`/api/users/${editingUser.id}`, {
        method: 'PATCH',
        body: {
          displayName: editDisplayName,
          role: editRole,
          isActive: editActive,
          permissionOverrides: editRole !== 'OWNER' ? overrides : undefined,
        },
      });
      onToast('success', `Updated @${editingUser.username}`);
      setEditingUser(null);
      await load();
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Update failed');
    } finally {
      setSaving(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setSaving(true);
    try {
      await apiRequest(`/api/users/${resetTarget.id}/reset-password`, {
        method: 'POST',
        body: { newPassword: resetPwd },
      });
      onToast('success', `Password reset for @${resetTarget.username}. Active sessions revoked.`);
      setResetTarget(null);
      setResetPwd('');
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Password reset failed');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (u: UserRecord) => {
    try {
      await apiRequest(`/api/users/${u.id}`, { method: 'DELETE' });
      onToast('info', `Deleted @${u.username}`);
      await load();
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Delete failed');
    }
  };

  return (
    <div>
      <PageHeader
        title={t.users.title}
        subtitle={t.users.subtitle}
        actions={
          <>
            <button type="button" onClick={load} className={btnSecondary}>
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{t.refresh}</span>
            </button>
            {canManage && (
              <button type="button" onClick={() => setCreateOpen(true)} className={btnPrimary}>
                <Plus className="w-3.5 h-3.5" />
                <span>{t.users.addUserBtn}</span>
              </button>
            )}
          </>
        }
      />

      {error && (
        <div className="mb-5">
          <ErrorBanner message={error} onRetry={load} retryLabel={t.retry} />
        </div>
      )}

      <SectionPanel>
        {loading ? (
          <LoadingBlock label={t.loading} />
        ) : users.length === 0 ? (
          <EmptyState title={t.noData} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#2B241D] text-[#A89C8E]">
                  <th className="py-2.5 text-start font-medium">{t.auth.username}</th>
                  <th className="py-2.5 text-start font-medium">{t.users.role}</th>
                  <th className="py-2.5 text-start font-medium">{t.status}</th>
                  <th className="py-2.5 text-start font-medium">{t.users.lastLogin}</th>
                  <th className="py-2.5 text-end font-medium">{t.actions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#221D18]">
                {users.map((u) => (
                  <tr key={u.id} className="hover:bg-[#1B1714]/60">
                    <td className="py-3">
                      <div className="font-medium text-[#F5F0E8]">{u.displayName}</div>
                      <div className="font-mono text-[11px] text-[#A89C8E]">@{u.username}</div>
                    </td>
                    <td className="py-3 font-mono text-[#D4A373]">
                      {t.roles[u.role] || u.role} · {u.role}
                    </td>
                    <td className="py-3">
                      <StatusText tone={u.isActive ? 'positive' : 'danger'} label={u.isActive ? t.enabled : t.disabled} />
                    </td>
                    <td className="py-3 font-mono tabular-nums text-[#A89C8E]">{formatDateTime(u.lastLoginAt)}</td>
                    <td className="py-3 text-end">
                      <div className="inline-flex items-center gap-1.5">
                        {canManage && (isOwner || (u.role !== 'OWNER' && u.role !== 'ADMIN')) && (
                          <button type="button" onClick={() => openEdit(u)} className={btnSecondary} title={t.edit}>
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {isOwner && (
                          <button
                            type="button"
                            onClick={() => {
                              setResetTarget(u);
                              setResetPwd('');
                            }}
                            className={btnSecondary}
                            title={t.users.resetPasswordBtn}
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canManage && u.id !== currentUser.id && u.role !== 'OWNER' && (isOwner || u.role !== 'ADMIN') && (
                          <button type="button" onClick={() => handleDelete(u)} className={btnDanger} title={t.delete}>
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionPanel>

      <Modal open={createOpen} title={t.users.createTitle} onClose={() => setCreateOpen(false)}>
        <form onSubmit={handleCreate} className="space-y-4 text-xs">
          <div>
            <label className="block text-[#A89C8E] mb-1">{t.auth.username}</label>
            <input type="text" required value={newUsername} onChange={(e) => setNewUsername(e.target.value)} className={inputBase} />
          </div>
          <div>
            <label className="block text-[#A89C8E] mb-1">{t.auth.displayName}</label>
            <input type="text" required value={newDisplayName} onChange={(e) => setNewDisplayName(e.target.value)} className={inputBase} />
          </div>
          <div>
            <label className="block text-[#A89C8E] mb-1">{t.auth.password}</label>
            <input type="password" required minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className={inputBase} />
          </div>
          <div>
            <label className="block text-[#A89C8E] mb-1">{t.users.role}</label>
            <select
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as 'ADMIN' | 'MODERATOR' | 'VIEWER')}
              className={inputBase}
            >
              {isOwner && <option value="ADMIN">ADMIN</option>}
              <option value="MODERATOR">MODERATOR</option>
              <option value="VIEWER">VIEWER</option>
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCreateOpen(false)} className={btnSecondary}>
              {t.cancel}
            </button>
            <button type="submit" disabled={saving} className={btnPrimary}>
              {saving ? t.loading : t.create}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(editingUser)}
        title={`${t.users.editTitle}${editingUser ? ` — @${editingUser.username}` : ''}`}
        onClose={() => setEditingUser(null)}
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSaveEdit} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[#A89C8E] mb-1">{t.auth.displayName}</label>
              <input
                type="text"
                required
                value={editDisplayName}
                onChange={(e) => setEditDisplayName(e.target.value)}
                className={inputBase}
              />
            </div>
            <div>
              <label className="block text-[#A89C8E] mb-1">{t.users.role}</label>
              <select
                value={editRole}
                disabled={editingUser?.role === 'OWNER'}
                onChange={(e) => {
                  const nextRole = e.target.value as 'OWNER' | 'ADMIN' | 'MODERATOR' | 'VIEWER';
                  setEditRole(nextRole);
                  setEditPerms(new Set(roleDefaults[nextRole] ?? []));
                }}
                className={inputBase}
              >
                {editingUser?.role === 'OWNER' && <option value="OWNER">OWNER</option>}
                {isOwner && <option value="ADMIN">ADMIN</option>}
                <option value="MODERATOR">MODERATOR</option>
                <option value="VIEWER">VIEWER</option>
              </select>
            </div>
          </div>

          <label className="inline-flex items-center gap-2 text-[#A89C8E] cursor-pointer">
            <input
              type="checkbox"
              checked={editActive}
              disabled={editingUser?.id === currentUser.id}
              onChange={(e) => setEditActive(e.target.checked)}
              className="accent-[#D4A373]"
            />
            <span>{t.users.active}</span>
          </label>

          {editRole !== 'OWNER' && (
            <div className="pt-2 border-t border-[#2B241D]">
              <div className="text-[#A89C8E] mb-2">{t.users.permissionOverrides}</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-60 overflow-y-auto p-2.5 rounded-md bg-[#090807] border border-[#2B241D]">
                {allPermissions.map((perm) => (
                  <label key={perm} className="inline-flex items-center gap-2 font-mono text-[11px] text-[#A89C8E] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editPerms.has(perm)}
                      className="accent-[#D4A373]"
                      onChange={(e) => {
                        const next = new Set(editPerms);
                        if (e.target.checked) next.add(perm);
                        else next.delete(perm);
                        setEditPerms(next);
                      }}
                    />
                    <span>{perm}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setEditingUser(null)} className={btnSecondary}>
              {t.cancel}
            </button>
            <button type="submit" disabled={saving} className={btnPrimary}>
              {saving ? t.loading : t.save}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(resetTarget)}
        title={`${t.users.resetPasswordTitle}${resetTarget ? ` — @${resetTarget.username}` : ''}`}
        onClose={() => setResetTarget(null)}
      >
        <form onSubmit={handleResetPassword} className="space-y-4 text-xs">
          <div>
            <label className="block text-[#A89C8E] mb-1">{t.users.newPassword}</label>
            <input
              type="password"
              required
              minLength={8}
              value={resetPwd}
              onChange={(e) => setResetPwd(e.target.value)}
              className={inputBase}
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setResetTarget(null)} className={btnSecondary}>
              {t.cancel}
            </button>
            <button type="submit" disabled={saving} className={btnDanger}>
              {saving ? t.loading : t.users.resetPasswordBtn}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
