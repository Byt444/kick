import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, DownloadCloud, Eye, FolderKanban, Hash, Link2, RefreshCw, Search, Sliders } from 'lucide-react';
import { useI18n, type PageId } from '../i18n/translations.ts';
import { apiRequest, ApiError } from '../services/api.ts';
import {
  btnPrimary,
  btnSecondary,
  EmptyState,
  ErrorBanner,
  inputBase,
  LoadingBlock,
  PageHeader,
  SectionPanel,
  StatusText,
} from '../components/UiPrimitives.tsx';

interface CategoryRecord {
  categoryId: string;
  name: string;
  thumbnailUrl: string | null;
  tags: string[];
  viewerCount?: number | null;
}

interface CategoriesResponse {
  categories: CategoryRecord[];
  nextCursor: string | null;
  apiVersion?: 'v2' | 'v1';
  fromCache: boolean;
  cachedCount: number;
  kickApiReady: boolean;
}

export function CategoriesPage({
  canSync,
  canApply = true,
  onAssignToMode,
  onChannelChanged,
  onNavigate,
  onToast,
}: {
  canSync: boolean;
  canApply?: boolean;
  onAssignToMode: (cat: { categoryId: string; name: string }) => void;
  onChannelChanged?: () => void;
  onNavigate: (page: PageId) => void;
  onToast: (tone: 'success' | 'error' | 'warning' | 'info', msg: string) => void;
}) {
  const { t, lang } = useI18n();
  const isAr = lang === 'ar';
  const [query, setQuery] = useState('');
  const [lookupId, setLookupId] = useState('');
  const [categories, setCategories] = useState<CategoryRecord[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [fromCache, setFromCache] = useState(true);
  const [apiVersion, setApiVersion] = useState<'v2' | 'v1' | null>(null);
  const [cachedCount, setCachedCount] = useState(0);
  const [kickApiReady, setKickApiReady] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [lookingUpId, setLookingUpId] = useState(false);
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadCategories = useCallback(
    async (source: 'auto' | 'cache' | 'live', q: string, cursor?: string, append = false) => {
      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const qs = new URLSearchParams({ source, limit: '30' });
        if (q.trim()) qs.set('q', q.trim());
        if (cursor) qs.set('cursor', cursor);

        const res = await apiRequest<CategoriesResponse>(`/api/categories?${qs.toString()}`);
        setCategories((prev) => {
          if (!append) return res.categories;
          const seen = new Set(prev.map((c) => c.categoryId));
          return [...prev, ...res.categories.filter((c) => !seen.has(c.categoryId))];
        });
        setNextCursor(res.nextCursor ?? null);
        setFromCache(res.fromCache);
        setApiVersion(res.apiVersion ?? null);
        setCachedCount(res.cachedCount ?? 0);
        setKickApiReady(res.kickApiReady);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Failed to fetch categories from Kick API');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    []
  );

  useEffect(() => {
    loadCategories('auto', '');
  }, [loadCategories]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    loadCategories('live', query);
  };

  const handleLookupById = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = lookupId.trim();
    if (!id) return;
    setLookingUpId(true);
    setError(null);
    try {
      const res = await apiRequest<{ category: CategoryRecord }>(`/api/categories/${encodeURIComponent(id)}`);
      setCategories((prev) => [res.category, ...prev.filter((c) => c.categoryId !== res.category.categoryId)]);
      setFromCache(false);
      setCachedCount((c) => Math.max(c, 1));
      onToast('success', `${res.category.name} (#${res.category.categoryId})`);
      setLookupId('');
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Category lookup failed';
      setError(msg);
      onToast('error', msg);
    } finally {
      setLookingUpId(false);
    }
  };

  const handleSyncFromKick = async () => {
    setSyncing(true);
    setError(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        syncedCount: number;
        nextCursor: string | null;
        categories: CategoryRecord[];
      }>('/api/categories/sync', {
        method: 'POST',
        body: { pages: 2 },
      });
      setCategories(res.categories);
      setNextCursor(res.nextCursor);
      setFromCache(false);
      setApiVersion('v2');
      setCachedCount((prev) => Math.max(prev, res.syncedCount));
      onToast('success', `${t.categories.fromLive}: ${res.syncedCount}`);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Failed to sync categories from Kick API';
      setError(msg);
      onToast('error', msg);
    } finally {
      setSyncing(false);
    }
  };

  const handleApplyCategory = async (cat: CategoryRecord) => {
    setApplyingId(cat.categoryId);
    setError(null);
    try {
      await apiRequest('/api/target-channel/metadata', {
        method: 'PATCH',
        body: {
          categoryId: cat.categoryId,
          categoryName: cat.name,
        },
      });
      onToast(
        'success',
        isAr
          ? `تم تغيير تصنيف القناة إلى "${cat.name}" (#${cat.categoryId}) بنجاح!`
          : `Channel category switched to "${cat.name}" (#${cat.categoryId})`
      );
      onChannelChanged?.();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Failed to update channel category';
      setError(msg);
      onToast('error', msg);
    } finally {
      setApplyingId(null);
    }
  };

  return (
    <div>
      <PageHeader
        title={t.categories.title}
        subtitle={t.categories.subtitle}
        actions={
          <>
            <button
              type="button"
              onClick={() => loadCategories('cache', query)}
              disabled={loading}
              className={btnSecondary}
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{t.categories.loadCachedBtn}</span>
            </button>
            {canSync && (
              <button
                type="button"
                onClick={handleSyncFromKick}
                disabled={syncing || !kickApiReady}
                className={btnPrimary}
              >
                <DownloadCloud className="w-3.5 h-3.5" />
                <span>{syncing ? t.categories.syncingBtn : t.categories.syncBtn}</span>
              </button>
            )}
          </>
        }
      />

      {!kickApiReady && (
        <div className="mb-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl bg-[#D4A373]/10 border border-[#D4A373]/35 px-4 py-3 text-xs text-[#F5F0E8]">
          <div className="flex items-start gap-2.5">
            <Link2 className="w-4 h-4 text-[#D4A373] shrink-0 mt-0.5" />
            <span>{t.categories.apiNotConfiguredNotice}</span>
          </div>
          <button type="button" onClick={() => onNavigate('kick-connection')} className={btnSecondary}>
            {t.categories.goToKickConnection}
          </button>
        </div>
      )}

      {error && (
        <div className="mb-5">
          <ErrorBanner message={error} onRetry={() => loadCategories('live', query)} retryLabel={t.retry} />
        </div>
      )}

      <SectionPanel
        title={
          fromCache
            ? `${t.categories.fromCache} · ${t.categories.cachedTotal}: ${cachedCount}`
            : `${t.categories.fromLive}${apiVersion ? ` (${apiVersion.toUpperCase()})` : ''} · ${t.categories.cachedTotal}: ${cachedCount}`
        }
        action={
          <StatusText
            tone={kickApiReady ? 'positive' : 'warning'}
            label={kickApiReady ? 'Kick API Ready' : t.disconnected}
          />
        }
      >

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 mb-5">
          <form onSubmit={handleSearch} className="lg:col-span-8 flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t.categories.searchPlaceholder}
              className={inputBase}
            />
            <button type="submit" disabled={loading || !kickApiReady} className={btnPrimary}>
              <Search className="w-3.5 h-3.5" />
              <span>{t.categories.searchLiveBtn}</span>
            </button>
          </form>

          <form onSubmit={handleLookupById} className="lg:col-span-4 flex gap-2">
            <input
              type="text"
              value={lookupId}
              onChange={(e) => setLookupId(e.target.value)}
              placeholder={t.categories.lookupIdPlaceholder}
              className={`${inputBase} font-mono tabular-nums`}
            />
            <button type="submit" disabled={lookingUpId || !lookupId.trim() || !kickApiReady} className={btnSecondary}>
              <Hash className="w-3.5 h-3.5" />
              <span>{t.categories.lookupIdBtn}</span>
            </button>
          </form>
        </div>

        <p className="text-[11px] text-[#A89C8E] mb-4">{t.categories.liveSearchHint}</p>

        {loading ? (
          <LoadingBlock label={t.loading} />
        ) : categories.length === 0 ? (
          <EmptyState title={t.noData} description={t.categories.subtitle} />
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {categories.map((cat) => (
                <div
                  key={cat.categoryId}
                  className="flex items-center justify-between gap-3 p-3.5 rounded-lg bg-[#090807] border border-[#2B241D] hover:border-[#D4A373]/45 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {cat.thumbnailUrl ? (
                      <img
                        src={cat.thumbnailUrl}
                        alt={cat.name}
                        referrerPolicy="no-referrer"
                        className="w-12 h-16 rounded object-cover bg-[#1B1714] border border-[#2B241D] shrink-0"
                      />
                    ) : (
                      <div className="w-12 h-16 rounded bg-[#1B1714] border border-[#2B241D] flex items-center justify-center text-[#84786B] shrink-0">
                        <FolderKanban className="w-4 h-4" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-[#F5F0E8] truncate">{cat.name}</div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-mono tabular-nums text-[#A89C8E] mt-1">
                        <span>
                          {t.categories.categoryId}: {cat.categoryId}
                        </span>
                        {cat.viewerCount != null && (
                          <>
                            <span className="text-[#84786B]">·</span>
                            <span className="inline-flex items-center gap-1 text-[#D4A373]">
                              <Eye className="w-3 h-3" />
                              {cat.viewerCount.toLocaleString()} {t.categories.viewers}
                            </span>
                          </>
                        )}
                      </div>
                      {cat.tags && cat.tags.length > 0 && (
                        <div className="text-[11px] text-[#84786B] truncate mt-1">
                          {cat.tags.slice(0, 3).join(' · ')}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-col gap-1.5 shrink-0">
                    {canApply && (
                      <button
                        type="button"
                        disabled={applyingId !== null}
                        onClick={() => handleApplyCategory(cat)}
                        className={btnPrimary}
                        title={isAr ? 'تطبيق التصنيف على القناة الآن' : 'Apply category to channel now'}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>
                          {applyingId === cat.categoryId
                            ? isAr
                              ? '...'
                              : '...'
                            : isAr
                              ? 'تطبيق'
                              : 'Apply'}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onAssignToMode({ categoryId: cat.categoryId, name: cat.name })}
                      className={btnSecondary}
                      title={t.categories.useInMode}
                    >
                      <Sliders className="w-3.5 h-3.5 text-[#D4A373]" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {nextCursor && (
              <div className="mt-5 flex justify-center">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => loadCategories('live', query, nextCursor, true)}
                  className={btnSecondary}
                >
                  {loadingMore ? t.loading : t.categories.loadMoreBtn}
                </button>
              </div>
            )}
          </>
        )}
      </SectionPanel>
    </div>
  );
}
