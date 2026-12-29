import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  Clock,
  Eye,
  Radio,
  RefreshCw,
  SlidersHorizontal,
  Tag,
} from 'lucide-react';
import { useI18n, type PageId } from '../i18n/translations.ts';
import { apiRequest } from '../services/api.ts';
import type { ActiveChannelSummary } from '../layouts/DashboardLayout.tsx';

interface LiveStatusResponse {
  hasActiveChannel: boolean;
  status: ActiveChannelSummary | null;
  cached: boolean;
  stale: boolean;
  error?: string;
  syncedAt: string | null;
}

const POLL_INTERVAL_MS = 30_000;

export function parseUtcTimestampMs(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (/(Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
    const ms = Date.parse(trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T'));
    return Number.isNaN(ms) ? null : ms;
  }

  const normalized =
    /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(trimmed)
      ? `${trimmed.replace(' ', 'T')}Z`
      : trimmed;
  const ms = Date.parse(normalized);
  return Number.isNaN(ms) ? null : ms;
}

export function formatUptime(startedAt: string | null | undefined, nowMs: number): string {
  const startMs = parseUtcTimestampMs(startedAt);
  if (startMs === null) return '—';
  const elapsedSec = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  const hours = Math.floor(elapsedSec / 3600);
  const minutes = Math.floor((elapsedSec % 3600) / 60);
  const seconds = elapsedSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

export function HeaderStreamStatusWidget({
  activeChannel,
  onChannelUpdated,
  onNavigate,
  refreshSignal = 0,
}: {
  activeChannel: ActiveChannelSummary | null;
  onChannelUpdated?: (channel: ActiveChannelSummary) => void;
  onNavigate: (page: PageId) => void;
  refreshSignal?: number;
}) {
  const { t, lang, formatDateTime } = useI18n();
  const [liveStatus, setLiveStatus] = useState<ActiveChannelSummary | null>(activeChannel);
  const [syncing, setSyncing] = useState(false);
  const [stale, setStale] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncedAt, setSyncedAt] = useState<string | null>(activeChannel?.lastSyncedAt ?? null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [popoverOpen, setPopoverOpen] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const inFlightRef = useRef(false);

  useEffect(() => {
    setLiveStatus(activeChannel);
    if (activeChannel?.lastSyncedAt) {
      setSyncedAt(activeChannel.lastSyncedAt);
    }
  }, [activeChannel]);

  const fetchLiveStatus = useCallback(
    async (force = false) => {
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      setSyncing(true);
      try {
        const res = await apiRequest<LiveStatusResponse>(
          `/api/target-channel/live-status${force ? '?force=1' : ''}`
        );
        if (res.hasActiveChannel && res.status) {
          setLiveStatus(res.status);
          setStale(Boolean(res.stale));
          setSyncError(res.error ?? null);
          setSyncedAt(res.syncedAt ?? res.status.lastSyncedAt ?? new Date().toISOString());
          onChannelUpdated?.(res.status);
        } else if (!res.hasActiveChannel) {
          setLiveStatus(null);
          setStale(false);
          setSyncError(null);
        }
      } catch (err) {
        setStale(true);
        setSyncError(err instanceof Error ? err.message : 'Live status refresh failed');
      } finally {
        setSyncing(false);
        inFlightRef.current = false;
      }
    },
    [onChannelUpdated]
  );

  useEffect(() => {
    if (!activeChannel?.broadcasterUserId) return;

    fetchLiveStatus(false);

    const intervalId = window.setInterval(() => {
      if (!document.hidden) {
        fetchLiveStatus(false);
      }
    }, POLL_INTERVAL_MS);

    const handleVisibility = () => {
      if (!document.hidden) {
        fetchLiveStatus(false);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [activeChannel?.broadcasterUserId, fetchLiveStatus]);

  useEffect(() => {
    if (refreshSignal > 0 && activeChannel?.broadcasterUserId) {
      fetchLiveStatus(false);
    }
  }, [refreshSignal, activeChannel?.broadcasterUserId, fetchLiveStatus]);

  useEffect(() => {
    if (!liveStatus?.isLive || !liveStatus?.streamStartedAt) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [liveStatus?.isLive, liveStatus?.streamStartedAt]);

  useEffect(() => {
    if (!popoverOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setPopoverOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPopoverOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [popoverOpen]);

  if (!liveStatus) {
    return (
      <button
        type="button"
        onClick={() => onNavigate('target-channel')}
        className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#171411] border border-[#2F2922] hover:border-[#52402D] text-xs text-[#E5BC92] hover:text-[#F5D6B5] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Radio className="w-3.5 h-3.5 shrink-0" />
        <span>{t.noTargetSelected}</span>
      </button>
    );
  }

  const numberLocale = lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US';
  const formattedViewers =
    liveStatus.viewerCount != null
      ? new Intl.NumberFormat(numberLocale).format(liveStatus.viewerCount)
      : liveStatus.isLive
        ? '0'
        : '—';
  const uptimeDisplay = liveStatus.isLive ? formatUptime(liveStatus.streamStartedAt, nowMs) : '—';
  const streamTitle = liveStatus.streamTitle?.trim() || t.streamWidget.noTitle;

  return (
    <div ref={containerRef} className="relative flex items-center min-w-0 max-w-full">
      <div
        className={`flex items-center min-w-0 rounded-lg bg-[#171411] border transition-colors ${
          liveStatus.isLive
            ? 'border-[#2E3A32] hover:border-[#3F5346]'
            : 'border-[#2F2922] hover:border-[#493E33]'
        }`}
      >

        <button
          type="button"
          onClick={() => setPopoverOpen((v) => !v)}
          title={`${liveStatus.channelName} — ${streamTitle}`}
          aria-expanded={popoverOpen}
          className="flex items-center gap-2.5 px-2.5 sm:px-3 py-1.5 text-xs min-w-0 text-start cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4A373]/40 rounded-s-lg"
        >

          <span className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                liveStatus.isLive ? 'bg-[#34D399]' : 'bg-[#78716C]'
              }`}
              aria-hidden="true"
            />
            <span
              className={`font-semibold tracking-tight ${
                liveStatus.isLive ? 'text-[#34D399]' : 'text-[#9A8F83]'
              }`}
            >
              {liveStatus.isLive ? t.live : t.offline}
            </span>
            <span aria-hidden="true" className="text-[#4F443A] hidden sm:inline">
              ·
            </span>
            <span className="hidden sm:inline font-medium text-[#E5BC92] max-w-[100px] truncate">
              {liveStatus.channelName}
            </span>
          </span>

          <span aria-hidden="true" className="w-px h-3.5 bg-[#2E2822] shrink-0" />

          <span
            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            title={t.streamWidget.viewers}
          >
            <Eye className={`w-3.5 h-3.5 shrink-0 ${liveStatus.isLive ? 'text-[#D4A373]' : 'text-[#7D7369]'}`} />
            <span className="font-mono tabular-nums font-semibold text-[#FAF6F0]">{formattedViewers}</span>
          </span>

          <span aria-hidden="true" className="w-px h-3.5 bg-[#2E2822] shrink-0" />

          <span
            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            title={t.streamWidget.uptime}
          >
            <Clock className={`w-3.5 h-3.5 shrink-0 ${liveStatus.isLive ? 'text-[#34D399]' : 'text-[#7D7369]'}`} />
            <span className="font-mono tabular-nums text-[#E4DDD4]">{uptimeDisplay}</span>
          </span>

          <span aria-hidden="true" className="hidden md:block w-px h-3.5 bg-[#2E2822] shrink-0" />
          <span className="hidden md:block text-[#DED7CD] truncate max-w-[140px] lg:max-w-[200px] xl:max-w-[280px]">
            {streamTitle}
          </span>

          {stale && (
            <AlertTriangle
              className="w-3.5 h-3.5 text-[#FBBF24] shrink-0"
              aria-label={t.streamWidget.staleNotice}
            />
          )}

          <ChevronDown
            className={`w-3.5 h-3.5 text-[#8C8073] shrink-0 transition-transform duration-150 ${
              popoverOpen ? 'rotate-180 text-[#E5BC92]' : ''
            }`}
          />
        </button>

        <button
          type="button"
          onClick={() => fetchLiveStatus(true)}
          disabled={syncing}
          title={t.streamWidget.syncNow}
          aria-label={t.streamWidget.syncNow}
          className="px-2 py-1.5 border-s border-[#2E2822] text-[#A89C8E] hover:text-[#F2CFA8] hover:bg-[#221D18] transition-colors rounded-e-lg shrink-0 disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin text-[#E5BC92]' : ''}`} />
        </button>
      </div>

      {popoverOpen && (
        <div className="absolute top-[calc(100%+8px)] end-0 w-[320px] sm:w-[370px] rounded-xl bg-[#161412] border border-[#342D26] shadow-2xl shadow-black/60 z-50 overflow-hidden">

          <div className="px-4 py-3 bg-[#1C1916] border-b border-[#2B251F] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  liveStatus.isLive ? 'bg-[#34D399]' : 'bg-[#78716C]'
                }`}
              />
              <span className="text-xs font-semibold text-[#FAF6F0] truncate">
                {liveStatus.channelName}
              </span>
              <span className="text-[11px] font-mono text-[#9A8F83] truncate">
                @{liveStatus.slug}
              </span>
            </div>
            <span
              className={`text-[11px] font-semibold shrink-0 ${
                liveStatus.isLive ? 'text-[#34D399]' : 'text-[#9A8F83]'
              }`}
            >
              {liveStatus.isLive ? t.live : t.offline}
            </span>
          </div>

          <div className="p-4 space-y-3.5">

            <div>
              <div className="text-[11px] font-medium text-[#9A8F83] mb-1">
                {t.streamWidget.streamTitle}
              </div>
              <p className="text-[13px] font-medium text-[#FAF6F0] leading-relaxed break-words">
                {streamTitle}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-2.5 border-t border-[#26211C]">
              <div>
                <div className="flex items-center gap-1.5 text-[11px] text-[#9A8F83]">
                  <Eye className="w-3.5 h-3.5 text-[#D4A373]" />
                  <span>{t.streamWidget.viewers}</span>
                </div>
                <div className="mt-1 font-mono tabular-nums text-base font-semibold text-[#FAF6F0]">
                  {formattedViewers}
                </div>
              </div>
              <div>
                <div className="flex items-center gap-1.5 text-[11px] text-[#9A8F83]">
                  <Clock className="w-3.5 h-3.5 text-[#34D399]" />
                  <span>{t.streamWidget.uptime}</span>
                </div>
                <div className="mt-1 font-mono tabular-nums text-base font-semibold text-[#FAF6F0]">
                  {uptimeDisplay}
                </div>
              </div>
            </div>

            <div className="pt-2.5 border-t border-[#26211C] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#A89C8E]">
              <span className="inline-flex items-center gap-1.5 truncate">
                <Tag className="w-3 h-3 text-[#D4A373] shrink-0" />
                <span className="truncate">{liveStatus.categoryName || t.unknown}</span>
              </span>
              {syncedAt && (
                <span className="font-mono tabular-nums text-[#8C8073] shrink-0">
                  {t.streamWidget.lastSynced}: {formatDateTime(syncedAt)}
                </span>
              )}
            </div>

            {stale && (
              <div className="px-3 py-2 rounded-lg bg-[#241B11] border border-[#5B441C] text-[11px] text-[#FCD34D] flex items-start gap-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span className="break-words">{syncError || t.streamWidget.staleNotice}</span>
              </div>
            )}

            <div className="pt-2.5 border-t border-[#26211C] flex items-center justify-between gap-2">
              <button
                type="button"
                disabled={syncing}
                onClick={() => fetchLiveStatus(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#221D18] hover:bg-[#2C2620] text-[#F4EFE8] border border-[#383028] transition-colors disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                <span>{t.streamWidget.syncNow}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setPopoverOpen(false);
                  onNavigate('target-channel');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#1A1714] hover:bg-[#24201B] text-[#E5BC92] border border-[#342D26] transition-colors cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>{t.streamWidget.manageChannel}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
