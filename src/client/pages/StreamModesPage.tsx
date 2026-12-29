import React, { useCallback, useEffect, useState } from 'react';
import { Pencil, Play, Plus, RefreshCw, Search, Square, Trash2, X } from 'lucide-react';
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

interface StreamModeItem {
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
}

interface ModeHistoryItem {
  id: number;
  streamModeId: number | null;
  modeName: string;
  broadcasterUserId: string;
  status: 'ACTIVE' | 'ENDED' | 'EXPIRED' | 'FAILED';
  startedAt: string;
  scheduledEndAt: string | null;
  endedAt: string | null;
  actionResults: Array<{ step: string; status: string; message: string }>;
  remainingSeconds: number | null;
}

interface CategoryItem {
  categoryId: string;
  name: string;
  thumbnailUrl?: string | null;
  viewerCount?: number | null;
}

export function StreamModesPage({
  canManage,
  canActivate,
  prefillCategory,
  onClearPrefill,
  onToast,
  refreshSignal,
}: {
  canManage: boolean;
  canActivate: boolean;
  prefillCategory: CategoryItem | null;
  onClearPrefill: () => void;
  onToast: (tone: 'success' | 'error' | 'warning' | 'info', msg: string) => void;
  refreshSignal: number;
}) {
  const { t, formatDateTime } = useI18n();
  const [modes, setModes] = useState<StreamModeItem[]>([]);
  const [activeMode, setActiveMode] = useState<ModeHistoryItem | null>(null);
  const [history, setHistory] = useState<ModeHistoryItem[]>([]);
  const [cachedCategories, setCachedCategories] = useState<CategoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | 'end' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [categoryName, setCategoryName] = useState('');
  const [catQuery, setCatQuery] = useState('');
  const [catSearching, setCatSearching] = useState(false);
  const [catSearchResults, setCatSearchResults] = useState<CategoryItem[]>([]);
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [autoEnd, setAutoEnd] = useState(true);
  const [autoChatMessage, setAutoChatMessage] = useState('');
  const [isEnabled, setIsEnabled] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [modesRes, catRes] = await Promise.all([
        apiRequest<{ modes: StreamModeItem[]; activeMode: ModeHistoryItem | null; history: ModeHistoryItem[] }>(
          '/api/stream-modes'
        ),
        apiRequest<{ categories: CategoryItem[] }>('/api/categories?source=cache&limit=50').catch(() => ({
          categories: [],
        })),
      ]);
      setModes(modesRes.modes);
      setActiveMode(modesRes.activeMode);
      setHistory(modesRes.history);
      setCachedCategories(catRes.categories);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load stream modes');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshSignal]);

  useEffect(() => {
    if (!activeMode?.scheduledEndAt) return;
    const timer = setInterval(() => setTick((v) => v + 1), 1000);
    return () => clearInterval(timer);
  }, [activeMode?.scheduledEndAt]);

  useEffect(() => {
    if (prefillCategory && canManage) {
      setEditingId(null);
      setName('');
      setDescription('');
      setCategoryId(prefillCategory.categoryId);
      setCategoryName(prefillCategory.name);
      setCatQuery('');
      setCatSearchResults([]);
      setDurationMinutes(60);
      setAutoEnd(true);
      setAutoChatMessage('');
      setIsEnabled(true);
      setModalOpen(true);
      onClearPrefill();
    }
  }, [prefillCategory, canManage, onClearPrefill]);

  const liveRemainingSec = React.useMemo(() => {
    void tick;
    if (!activeMode?.scheduledEndAt) return null;
    return Math.max(0, Math.floor((Date.parse(activeMode.scheduledEndAt) - Date.now()) / 1000));
  }, [activeMode?.scheduledEndAt, tick]);

  const openCreate = () => {
    setEditingId(null);
    setName('');
    setDescription('');
    setCategoryId('');
    setCategoryName('');
    setCatQuery('');
    setCatSearchResults([]);
    setDurationMinutes(60);
    setAutoEnd(true);
    setAutoChatMessage('');
    setIsEnabled(true);
    setModalOpen(true);
  };

  const openEdit = (m: StreamModeItem) => {
    setEditingId(m.id);
    setName(m.name);
    setDescription(m.description);
    setCategoryId(m.categoryId ?? '');
    setCategoryName(m.categoryName ?? '');
    setCatQuery('');
    setCatSearchResults([]);
    setDurationMinutes(m.durationMinutes);
    setAutoEnd(m.autoEnd);
    setAutoChatMessage(m.autoChatMessage);
    setIsEnabled(m.isEnabled);
    setModalOpen(true);
  };

  const handleInlineCategorySearch = async () => {
    setCatSearching(true);
    try {
      const qs = new URLSearchParams({ source: 'live', limit: '12' });
      if (catQuery.trim()) qs.set('q', catQuery.trim());
      const res = await apiRequest<{ categories: CategoryItem[] }>(`/api/categories?${qs.toString()}`);
      setCatSearchResults(res.categories);
      if (res.categories.length > 0) {
        setCachedCategories((prev) => {
          const seen = new Set(prev.map((c) => c.categoryId));
          return [...res.categories.filter((c) => !seen.has(c.categoryId)), ...prev];
        });
      }
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Live category search failed');
    } finally {
      setCatSearching(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        name,
        description,
        categoryId: categoryId || null,
        categoryName: categoryName || null,
        durationMinutes: Number(durationMinutes) || 60,
        autoEnd,
        autoChatMessage,
        isEnabled,
      };
      if (editingId) {
        await apiRequest(`/api/stream-modes/${editingId}`, { method: 'PATCH', body: payload });
        onToast('success', 'Stream mode updated');
      } else {
        await apiRequest('/api/stream-modes', { method: 'POST', body: payload });
        onToast('success', 'Stream mode created');
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (m: StreamModeItem) => {
    try {
      await apiRequest(`/api/stream-modes/${m.id}`, { method: 'DELETE' });
      onToast('info', `Deleted mode "${m.name}"`);
      await load();
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Delete failed');
    }
  };

  const handleActivate = async (m: StreamModeItem) => {
    setBusyId(m.id);
    setError(null);
    try {
      const res = await apiRequest<{ activeMode: ModeHistoryItem }>(`/api/stream-modes/${m.id}/activate`, {
        method: 'POST',
      });
      setActiveMode(res.activeMode);
      const failedCategory = res.activeMode.actionResults.find(
        (s) => s.step === 'UPDATE_CATEGORY' && s.status === 'FAILED'
      );
      const otherFailed = res.activeMode.actionResults.find((s) => s.status === 'FAILED');
      if (failedCategory) {
        setError(failedCategory.message);
        onToast('error', failedCategory.message);
      } else if (otherFailed) {
        onToast('warning', `${otherFailed.step}: ${otherFailed.message}`);
      } else {
        onToast('success', `Mode "${m.name}" activated successfully`);
      }
      await load();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Mode activation failed';
      setError(msg);
      onToast('error', msg);
    } finally {
      setBusyId(null);
    }
  };

  const handleEndActive = async () => {
    setBusyId('end');
    try {
      await apiRequest('/api/stream-modes/active/end', { method: 'POST' });
      onToast('info', 'Active stream mode ended');
      await load();
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Failed to end active mode');
    } finally {
      setBusyId(null);
    }
  };

  const formatCountdown = (sec: number | null) => {
    if (sec == null) return '—';
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return h > 0
      ? `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
      : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  return (
    <div>
      <PageHeader
        title={t.modes.title}
        subtitle={t.modes.subtitle}
        actions={
          <>
            <button type="button" onClick={load} className={btnSecondary}>
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{t.refresh}</span>
            </button>
            {canManage && (
              <button type="button" onClick={openCreate} className={btnPrimary}>
                <Plus className="w-3.5 h-3.5" />
                <span>{t.modes.newModeBtn}</span>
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

      {loading ? (
        <LoadingBlock label={t.loading} />
      ) : (
        <div className="space-y-6">

          {activeMode && (
            <SectionPanel
              title={`${t.overview.activeModeCard}: ${activeMode.modeName}`}
              action={
                canActivate ? (
                  <button type="button" disabled={busyId === 'end'} onClick={handleEndActive} className={btnDanger}>
                    <Square className="w-3.5 h-3.5" />
                    <span>{t.modes.endActiveBtn}</span>
                  </button>
                ) : null
              }
            >
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs mb-4">
                <div>
                  <div className="text-[#A89C8E]">{t.modes.remaining}</div>
                  <div className="mt-1 font-mono tabular-nums text-2xl font-semibold text-[#D4A373]">
                    {formatCountdown(liveRemainingSec)}
                  </div>
                </div>
                <div>
                  <div className="text-[#A89C8E]">Started</div>
                  <div className="mt-1 font-mono tabular-nums text-[#F5F0E8]">{formatDateTime(activeMode.startedAt)}</div>
                </div>
                <div>
                  <div className="text-[#A89C8E]">Scheduled End</div>
                  <div className="mt-1 font-mono tabular-nums text-[#F5F0E8]">
                    {formatDateTime(activeMode.scheduledEndAt)}
                  </div>
                </div>
              </div>

              <div className="border-t border-[#2B241D] pt-3 space-y-2">
                <div className="text-xs font-medium text-[#A89C8E]">{t.modes.stepResults}</div>
                {activeMode.actionResults.map((step, idx) => (
                  <div key={idx} className="flex flex-wrap items-center justify-between gap-2 text-xs py-1">
                    <span className="font-mono text-[#A89C8E]">{step.step}</span>
                    <span className="text-[#A89C8E] flex-1 mx-3 truncate">{step.message}</span>
                    <StatusText
                      tone={
                        step.status === 'SUCCESS'
                          ? 'positive'
                          : step.status === 'FAILED'
                            ? 'danger'
                            : step.status === 'UNSUPPORTED'
                              ? 'warning'
                              : 'neutral'
                      }
                      label={step.status}
                    />
                  </div>
                ))}
              </div>
            </SectionPanel>
          )}

          <SectionPanel title={t.modes.title}>
            {modes.length === 0 ? (
              <EmptyState title={t.noData} />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[#2B241D] text-[#A89C8E]">
                      <th className="py-2.5 text-start font-medium">{t.modes.name}</th>
                      <th className="py-2.5 text-start font-medium">{t.target.category}</th>
                      <th className="py-2.5 text-end font-medium">{t.logs.duration}</th>
                      <th className="py-2.5 text-start font-medium">{t.status}</th>
                      <th className="py-2.5 text-end font-medium">{t.actions}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#221D18]">
                    {modes.map((m) => (
                      <tr key={m.id} className="hover:bg-[#1B1714]/60">
                        <td className="py-3">
                          <div className="font-medium text-[#F5F0E8]">{m.name}</div>
                          {m.description && <div className="text-[11px] text-[#84786B] truncate max-w-xs">{m.description}</div>}
                        </td>
                        <td className="py-3 text-[#A89C8E]">
                          {m.categoryName || m.categoryId || '—'}
                        </td>
                        <td className="py-3 text-end font-mono tabular-nums text-[#A89C8E]">
                          {m.durationMinutes}m {m.autoEnd ? '· Auto' : ''}
                        </td>
                        <td className="py-3">
                          <StatusText tone={m.isEnabled ? 'positive' : 'neutral'} label={m.isEnabled ? t.enabled : t.disabled} />
                        </td>
                        <td className="py-3 text-end">
                          <div className="inline-flex items-center gap-1.5">
                            {canActivate && (
                              <button
                                type="button"
                                disabled={!m.isEnabled || busyId === m.id}
                                onClick={() => handleActivate(m)}
                                className={btnPrimary}
                              >
                                <Play className="w-3.5 h-3.5" />
                                <span>{busyId === m.id ? t.loading : t.modes.activateBtn}</span>
                              </button>
                            )}
                            {canManage && (
                              <>
                                <button type="button" onClick={() => openEdit(m)} className={btnSecondary}>
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button type="button" onClick={() => handleDelete(m)} className={btnDanger}>
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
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

          <SectionPanel title={t.modes.historyTitle}>
            {history.length === 0 ? (
              <EmptyState title={t.noData} />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[#2B241D] text-[#A89C8E]">
                      <th className="py-2 text-start font-medium">{t.modes.name}</th>
                      <th className="py-2 text-start font-medium">{t.status}</th>
                      <th className="py-2 text-start font-medium">{t.modes.stepResults}</th>
                      <th className="py-2 text-end font-medium">{t.logs.timestamp}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#221D18]">
                    {history.map((h) => (
                      <tr key={h.id} className="hover:bg-[#1B1714]/60">
                        <td className="py-2.5 font-medium text-[#F5F0E8]">{h.modeName}</td>
                        <td className="py-2.5">
                          <StatusText
                            tone={h.status === 'ACTIVE' ? 'positive' : h.status === 'FAILED' ? 'danger' : 'neutral'}
                            label={h.status}
                          />
                        </td>
                        <td className="py-2.5 font-mono text-[11px] text-[#A89C8E]">
                          {h.actionResults.map((r) => `${r.step}:${r.status}`).join(' · ')}
                        </td>
                        <td className="py-2.5 text-end font-mono tabular-nums text-[#A89C8E]">
                          {formatDateTime(h.startedAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SectionPanel>
        </div>
      )}

      <Modal
        open={modalOpen}
        title={editingId ? t.modes.editModeTitle : t.modes.createModeTitle}
        onClose={() => setModalOpen(false)}
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleSave} className="space-y-4 text-xs">
          <div>
            <label className="block text-[#A89C8E] mb-1">{t.modes.name}</label>
            <input type="text" required value={name} onChange={(e) => setName(e.target.value)} className={inputBase} />
          </div>
          <div>
            <label className="block text-[#A89C8E] mb-1">{t.modes.description}</label>
            <input type="text" value={description} onChange={(e) => setDescription(e.target.value)} className={inputBase} />
          </div>

          <div className="p-3 rounded-lg bg-[#090807] border border-[#2B241D] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[#A89C8E] font-medium">{t.modes.category}</label>
              {categoryId && (
                <button
                  type="button"
                  onClick={() => {
                    setCategoryId('');
                    setCategoryName('');
                  }}
                  className="inline-flex items-center gap-1 text-[11px] text-[#A89C8E] hover:text-[#F5F0E8] cursor-pointer"
                >
                  <X className="w-3 h-3" />
                  <span>{t.modes.clearCategoryBtn}</span>
                </button>
              )}
            </div>

            {categoryId && (
              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-md bg-[#D4A373]/10 border border-[#D4A373]/30">
                <span className="text-[#F5F0E8] font-medium truncate">
                  {t.modes.selectedCategoryLabel}: {categoryName || categoryId}
                </span>
                <span className="font-mono tabular-nums text-[11px] text-[#D4A373]">ID: {categoryId}</span>
              </div>
            )}

            <div className="flex gap-2">
              <input
                type="text"
                value={catQuery}
                onChange={(e) => setCatQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleInlineCategorySearch();
                  }
                }}
                placeholder={t.modes.searchCategoryLivePlaceholder}
                className={inputBase}
              />
              <button
                type="button"
                disabled={catSearching}
                onClick={handleInlineCategorySearch}
                className={btnSecondary}
              >
                <Search className="w-3.5 h-3.5" />
                <span>{catSearching ? t.loading : t.modes.searchCategoryBtn}</span>
              </button>
            </div>

            {catSearchResults.length > 0 && (
              <div className="max-h-36 overflow-y-auto divide-y divide-[#221D18] rounded-md border border-[#2B241D] bg-[#161412]">
                {catSearchResults.map((cat) => (
                  <button
                    key={cat.categoryId}
                    type="button"
                    onClick={() => {
                      setCategoryId(cat.categoryId);
                      setCategoryName(cat.name);
                      setCatSearchResults([]);
                    }}
                    className="w-full flex items-center justify-between gap-2 px-3 py-2 text-start hover:bg-[#1B1714] cursor-pointer"
                  >
                    <span className="text-[#F5F0E8] truncate">{cat.name}</span>
                    <span className="font-mono tabular-nums text-[11px] text-[#A89C8E] shrink-0">
                      #{cat.categoryId}
                    </span>
                  </button>
                ))}
              </div>
            )}

            <select
              value={categoryId}
              onChange={(e) => {
                const val = e.target.value;
                setCategoryId(val);
                const found = cachedCategories.find((c) => c.categoryId === val);
                setCategoryName(found ? found.name : '');
              }}
              className={inputBase}
            >
              <option value="">{t.modes.selectCategoryPlaceholder}</option>
              {categoryId && !cachedCategories.some((c) => c.categoryId === categoryId) && (
                <option value={categoryId}>
                  {categoryName || categoryId} ({categoryId})
                </option>
              )}
              {cachedCategories.map((c) => (
                <option key={c.categoryId} value={c.categoryId}>
                  {c.name} ({c.categoryId})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[#A89C8E] mb-1">{t.modes.durationMinutes}</label>
            <input
              type="number"
              min={1}
              max={1440}
              required
              value={durationMinutes}
              onChange={(e) => setDurationMinutes(Number(e.target.value))}
              className={inputBase}
            />
          </div>
          <div>
            <label className="block text-[#A89C8E] mb-1">{t.modes.autoChatMessage}</label>
            <textarea
              rows={2}
              maxLength={500}
              value={autoChatMessage}
              onChange={(e) => setAutoChatMessage(e.target.value)}
              className={inputBase}
            />
          </div>
          <div className="flex flex-wrap items-center gap-6 pt-1">
            <label className="inline-flex items-center gap-2 text-[#A89C8E] cursor-pointer">
              <input
                type="checkbox"
                checked={autoEnd}
                onChange={(e) => setAutoEnd(e.target.checked)}
                className="accent-[#D4A373]"
              />
              <span>{t.modes.autoEnd}</span>
            </label>
            <label className="inline-flex items-center gap-2 text-[#A89C8E] cursor-pointer">
              <input
                type="checkbox"
                checked={isEnabled}
                onChange={(e) => setIsEnabled(e.target.checked)}
                className="accent-[#D4A373]"
              />
              <span>{t.enabled}</span>
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className={btnSecondary}>
              {t.cancel}
            </button>
            <button type="submit" disabled={saving} className={btnPrimary}>
              {saving ? t.loading : t.save}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
