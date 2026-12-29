import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Clock,
  Eye,
  FileText,
  Flame,
  Maximize2,
  MessageSquare,
  Minimize2,
  MonitorPlay,
  Play,
  Radio,
  RefreshCw,
  Send,
  Shield,
  Sliders,
  Square,
  Tag,
  Users,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useI18n, type PageId } from '../i18n/translations.ts';
import {
  calculateRelativeStreamDurationMs,
  formatRelativeStreamTimeLabel,
  useAppStreamState,
} from '../state/AppStreamState.tsx';
import { apiRequest, ApiError } from '../services/api.ts';
import type { ActiveChannelSummary } from '../layouts/DashboardLayout.tsx';
import type { ChatMessageItem } from './ChatManagementPage.tsx';
import { formatUptime, parseUtcTimestampMs } from '../components/HeaderStreamStatusWidget.tsx';
import {
  btnDanger,
  btnPrimary,
  btnSecondary,
  EmptyState,
  ErrorBanner,
  inputBase,
  LoadingBlock,
  PageHeader,
  SectionPanel,
  StatMetric,
  StatusText,
} from '../components/UiPrimitives.tsx';
import {
  ChatQuickActionsMenu,
  type ActiveChatModesState,
} from '../components/ChatQuickActionsMenu.tsx';

interface StreamModeItem {
  id: number;
  name: string;
  description: string;
  categoryId: string | null;
  categoryName: string | null;
  durationMinutes: number;
  autoEnd: boolean;
  autoChatMessage: string;
  isEnabled: boolean;
}

interface ActiveModeItem {
  id: number;
  streamModeId: number | null;
  modeName: string;
  status: 'ACTIVE' | 'ENDED' | 'EXPIRED' | 'FAILED';
  startedAt: string;
  scheduledEndAt: string | null;
  remainingSeconds: number | null;
}

interface ViewersSeriesPoint {
  timestamp: string;
  elapsedSeconds?: number;
  elapsedMinutes?: number;
  label: string;
  viewers: number;
  activeChatters: number;
  messagesPerMinute: number;
  activeMods: number;
}

interface ChatActivityPoint {
  bucketStart: string;
  elapsedSeconds?: number;
  elapsedMinutes?: number;
  label: string;
  messages: number;
  uniqueChatters: number;
}

interface TopChatterItem {
  senderKickId: string;
  senderUsername: string;
  senderColor: string | null;
  isModerator: boolean;
  messagesCount: number;
}

interface ModeratorOnDutyItem {
  id: number;
  kickUserId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  status: 'ACTIVE' | 'INACTIVE' | 'NO_RECENT_ACTIVITY' | 'PRESENCE_UNKNOWN' | 'STREAM_OFFLINE';
  minutesSinceLastActivity: number | null;
  currentStreamMessages: number;
  currentStreamModActions: number;
  currentStreamAttendedMinutes: number | null;
  currentStreamAttendancePercent: number | null;
}

interface StreamerRoomResponse {
  hasActiveChannel: boolean;
  channel: ActiveChannelSummary | null;
  streamScope: 'LIVE_STREAM' | 'LAST_STREAM' | 'RECENT_24H' | 'NONE';
  streamStartedAt: string | null;
  streamDurationMinutes: number;
  bucketMinutes?: number;
  metrics: {
    currentViewers: number;
    peakViewers: number;
    avgViewers: number;
    uniqueChattersStream: number;
    activeChatters10m: number;
    totalMessagesStream: number;
    messagesPerMinute: number;
    activeModeratorsNow: number;
    presentModeratorsStream: number;
    totalTrackedModerators: number;
    interventionsStream: number;
  };
  viewersSeries: ViewersSeriesPoint[];
  chatActivitySeries: ChatActivityPoint[];
  topChatters: TopChatterItem[];
  moderatorsOnDuty: ModeratorOnDutyItem[];
  streamModes: StreamModeItem[];
  activeMode: ActiveModeItem | null;
  recentChat: ChatMessageItem[];
  latestReport?: {
    id: number;
    streamTitle: string | null;
    endedAt: string;
    durationMinutes: number;
    peakViewers: number;
    presentModsCount: number;
    totalTrackedMods: number;
  } | null;
  stale: boolean;
  syncError: string | null;
}

function formatCountdown(sec: number | null): string {
  if (sec == null) return '—';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function formatStreamElapsedReadable(elapsedSeconds: number, isAr: boolean): string {
  const safeSec = Math.max(0, Math.floor(elapsedSeconds));
  const totalMin = Math.floor(safeSec / 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return isAr ? `الدقيقة ${m}` : `${m}m in`;
  return isAr ? `${h} س ${m} د من البث` : `${h}h ${m}m in`;
}

function formatAnchoredLocalClock(
  streamStartMs: number | null,
  elapsedSeconds: number,
  fallbackIso: string | null | undefined,
  isAr: boolean
): string | null {
  const derivedMs =
    streamStartMs !== null
      ? streamStartMs + Math.max(0, elapsedSeconds) * 1000
      : parseUtcTimestampMs(fallbackIso);
  if (derivedMs === null) return null;
  return new Intl.DateTimeFormat(isAr ? 'ar-EG-u-nu-latn' : 'en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(derivedMs));
}

const ROOM_POLL_MS = 25_000;

export function StreamerRoomPage({
  canActivateModes,
  canSendChat,
  liveMessages,
  onChannelUpdated,
  onNavigate,
  onToast,
  refreshSignal,
}: {
  canActivateModes: boolean;
  canSendChat: boolean;
  liveMessages: ChatMessageItem[];
  onChannelUpdated?: (channel: ActiveChannelSummary) => void;
  onNavigate: (page: PageId) => void;
  onToast: (tone: 'success' | 'error' | 'warning' | 'info', msg: string) => void;
  refreshSignal: number;
}) {
  const { t, lang, formatDateTime } = useI18n();
  const { stream_start_time, setStreamStartTime } = useAppStreamState();
  const isAr = lang === 'ar';

  const [data, setData] = useState<StreamerRoomResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busyModeId, setBusyModeId] = useState<number | 'end' | null>(null);
  const [focusMode, setFocusMode] = useState(false);
  const [rosterTab, setRosterTab] = useState<'mods' | 'chatters'>('mods');
  const [chatText, setChatText] = useState('');
  const [sendingChat, setSendingChat] = useState(false);
  const [quickActionsOpen, setQuickActionsOpen] = useState(false);
  const [busyQuickCommand, setBusyQuickCommand] = useState<string | null>(null);
  const [activeChatModes, setActiveChatModes] = useState<ActiveChatModesState>({
    slowmodeSeconds: null,
    subOnly: false,
    emoteOnly: false,
    followersOnly: false,
  });

  const load = useCallback(
    async (force = false) => {
      if (force) setSyncing(true);
      setError(null);
      try {
        const res = await apiRequest<StreamerRoomResponse>(
          `/api/streamer-room${force ? '?force=1' : ''}`
        );
        setData(res);
        if (res.channel?.isLive) {
          const resolvedStart = res.streamStartedAt ?? res.channel.streamStartedAt ?? null;
          setStreamStartTime(resolvedStart);
        } else {
          setStreamStartTime(null);
        }
        if (res.channel) {
          onChannelUpdated?.(res.channel);
        }
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Failed to load Streamer Room');
      } finally {
        setLoading(false);
        setSyncing(false);
      }
    },
    [onChannelUpdated, setStreamStartTime]
  );

  useEffect(() => {
    load(false);
  }, [load, refreshSignal]);

  useEffect(() => {
    const id = window.setInterval(() => {
      if (!document.hidden) {
        load(false);
      }
    }, ROOM_POLL_MS);
    return () => window.clearInterval(id);
  }, [load]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!focusMode && !quickActionsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (quickActionsOpen) {
        setQuickActionsOpen(false);
      } else if (focusMode) {
        setFocusMode(false);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [focusMode, quickActionsOpen]);

  const handleActivateMode = async (mode: StreamModeItem) => {
    if (!canActivateModes) return;
    setBusyModeId(mode.id);
    try {
      const res = await apiRequest<{
        activeMode?: {
          actionResults?: Array<{ step: string; status: string; message: string }>;
        };
      }>(`/api/stream-modes/${mode.id}/activate`, { method: 'POST' });

      const steps = res.activeMode?.actionResults ?? [];
      const failedCategory = steps.find((s) => s.step === 'UPDATE_CATEGORY' && s.status === 'FAILED');
      const otherFailed = steps.find((s) => s.status === 'FAILED');

      if (failedCategory) {
        onToast(
          'error',
          isAr
            ? `فشل تغيير التصنيف (Category): ${failedCategory.message}`
            : `Category update failed: ${failedCategory.message}`
        );
      } else if (otherFailed) {
        onToast('warning', `${otherFailed.step}: ${otherFailed.message}`);
      } else {
        onToast(
          'success',
          isAr ? `تم تفعيل وضع البث وتغيير التصنيف: ${mode.name}` : `Activated stream mode: ${mode.name}`
        );
      }
      await load(true);
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Failed to activate stream mode');
    } finally {
      setBusyModeId(null);
    }
  };

  const handleEndActiveMode = async () => {
    if (!canActivateModes) return;
    setBusyModeId('end');
    try {
      await apiRequest('/api/stream-modes/active/end', { method: 'POST' });
      onToast('info', isAr ? 'تم إنهاء وضع البث النشط' : 'Active stream mode ended');
      await load(false);
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Failed to end active mode');
    } finally {
      setBusyModeId(null);
    }
  };

  const syncChatModeFromCommand = useCallback((rawCommand: string) => {
    const cmd = rawCommand.trim().toLowerCase();
    const slowOnMatch = cmd.match(/^\/slow(?:\s+on)?(?:\s+(\d+))?$/);
    if (cmd === '/slow off' || cmd === '/slowoff') {
      setActiveChatModes((prev) => ({ ...prev, slowmodeSeconds: null }));
    } else if (slowOnMatch) {
      const sec = slowOnMatch[1] ? Number(slowOnMatch[1]) : 10;
      if (Number.isFinite(sec) && sec > 0) {
        setActiveChatModes((prev) => ({ ...prev, slowmodeSeconds: sec }));
      }
    } else if (cmd === '/subonly on' || cmd === '/subonly' || cmd === '/subscribers') {
      setActiveChatModes((prev) => ({ ...prev, subOnly: true }));
    } else if (cmd === '/subonly off' || cmd === '/subscribersoff') {
      setActiveChatModes((prev) => ({ ...prev, subOnly: false }));
    } else if (cmd === '/emoteonly on' || cmd === '/emoteonly') {
      setActiveChatModes((prev) => ({ ...prev, emoteOnly: true }));
    } else if (cmd === '/emoteonly off' || cmd === '/emoteonlyoff') {
      setActiveChatModes((prev) => ({ ...prev, emoteOnly: false }));
    } else if (cmd.startsWith('/followonly on') || cmd === '/followonly' || cmd === '/followers') {
      setActiveChatModes((prev) => ({ ...prev, followersOnly: true }));
    } else if (cmd === '/followonly off' || cmd === '/followersoff') {
      setActiveChatModes((prev) => ({ ...prev, followersOnly: false }));
    }
  }, []);

  const handleExecuteQuickCommand = useCallback(
    async ({
      command,
      label,
      modeUpdate,
      closeAfter,
    }: {
      command: string;
      label: string;
      modeUpdate?: Partial<ActiveChatModesState>;
      closeAfter?: boolean;
    }) => {
      if (!canSendChat) return;
      setBusyQuickCommand(command);
      try {
        await apiRequest('/api/chat/send', { method: 'POST', body: { content: command } });
        if (modeUpdate) {
          setActiveChatModes((prev) => ({ ...prev, ...modeUpdate }));
        } else {
          syncChatModeFromCommand(command);
        }
        if (chatText.trim() === '/') {
          setChatText('');
        }
        if (closeAfter) {
          setQuickActionsOpen(false);
        }
        onToast('success', label);
      } catch (err) {
        onToast('error', err instanceof ApiError ? err.message : 'Failed to execute chat command');
      } finally {
        setBusyQuickCommand(null);
      }
    },
    [canSendChat, chatText, onToast, syncChatModeFromCommand]
  );

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    const content = chatText.trim();
    if (!content) return;
    setSendingChat(true);
    try {
      await apiRequest('/api/chat/send', { method: 'POST', body: { content } });
      syncChatModeFromCommand(content);
      setChatText('');
      setQuickActionsOpen(false);
      onToast('success', t.overview.quickChatSent);
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Failed to send chat message');
    } finally {
      setSendingChat(false);
    }
  };

  const activeModeRemainingSec = useMemo(() => {
    if (!data?.activeMode?.scheduledEndAt) return null;
    return Math.max(0, Math.floor((Date.parse(data.activeMode.scheduledEndAt) - nowMs) / 1000));
  }, [data?.activeMode?.scheduledEndAt, nowMs]);

  const mergedChatFeed = useMemo(() => {
    if (!data?.channel?.isLive) return [];
    const channelId = data?.channel?.broadcasterUserId;
    const base = data?.recentChat ?? [];
    const incoming = channelId
      ? liveMessages.filter((m) => m.broadcasterUserId === channelId)
      : liveMessages;
    const byId = new Map<string, ChatMessageItem>();
    for (const m of base) byId.set(m.messageId, m);
    for (const m of incoming) byId.set(m.messageId, m);
    return Array.from(byId.values()).slice(-35);
  }, [data?.channel?.isLive, data?.channel?.broadcasterUserId, data?.recentChat, liveMessages]);

  const enabledModes = useMemo(
    () => (data?.streamModes ?? []).filter((m) => m.isEnabled),
    [data?.streamModes]
  );

  const numberLocale = isAr ? 'ar-EG-u-nu-latn' : 'en-US';
  const fmtNum = (n: number) => new Intl.NumberFormat(numberLocale).format(n);

  const effectiveStreamStartTime =
    stream_start_time ?? data?.streamStartedAt ?? data?.channel?.streamStartedAt ?? null;
  const effectiveStreamStartMs = useMemo(
    () => parseUtcTimestampMs(effectiveStreamStartTime),
    [effectiveStreamStartTime]
  );

  const localViewersSeries = useMemo(() => {
    return (data?.viewersSeries ?? []).map((pt) => {
      const diffMs = calculateRelativeStreamDurationMs(pt.timestamp, effectiveStreamStartTime);
      const elapsedSec =
        diffMs !== null
          ? Math.round(diffMs / 1000)
          : Math.max(0, pt.elapsedSeconds ?? Math.round((pt.elapsedMinutes ?? 0) * 60));
      const axisLabel = formatRelativeStreamTimeLabel(
        pt.timestamp,
        effectiveStreamStartTime,
        elapsedSec
      );
      const readableDuration = formatStreamElapsedReadable(elapsedSec, isAr);
      const anchoredClock = formatAnchoredLocalClock(
        effectiveStreamStartMs,
        elapsedSec,
        pt.timestamp,
        isAr
      );
      return {
        ...pt,
        elapsedSeconds: elapsedSec,
        localLabel: axisLabel,
        tooltipTitle: anchoredClock ? `${readableDuration} · ${anchoredClock}` : readableDuration,
      };
    });
  }, [data?.viewersSeries, effectiveStreamStartTime, effectiveStreamStartMs, isAr]);

  const localChatActivitySeries = useMemo(() => {
    return (data?.chatActivitySeries ?? []).map((pt) => {
      const diffMs = calculateRelativeStreamDurationMs(pt.bucketStart, effectiveStreamStartTime);
      const elapsedSec =
        diffMs !== null
          ? Math.round(diffMs / 1000)
          : Math.max(0, pt.elapsedSeconds ?? Math.round((pt.elapsedMinutes ?? 0) * 60));
      const axisLabel = formatRelativeStreamTimeLabel(
        pt.bucketStart,
        effectiveStreamStartTime,
        elapsedSec
      );
      const readableDuration = formatStreamElapsedReadable(elapsedSec, isAr);
      const anchoredClock = formatAnchoredLocalClock(
        effectiveStreamStartMs,
        elapsedSec,
        pt.bucketStart,
        isAr
      );
      return {
        ...pt,
        elapsedSeconds: elapsedSec,
        localLabel: axisLabel,
        tooltipTitle: anchoredClock ? `${readableDuration} · ${anchoredClock}` : readableDuration,
      };
    });
  }, [data?.chatActivitySeries, effectiveStreamStartTime, effectiveStreamStartMs, isAr]);

  const scopeBadgeText =
    data?.streamScope === 'LIVE_STREAM'
      ? isAr
        ? 'بث مباشر الآن'
        : 'Current Live Stream'
      : data?.streamScope === 'NONE'
        ? isAr
          ? 'البث متوقف — إحصائيات مصفّرة'
          : 'Offline — Metrics Reset'
        : isAr
          ? 'آخر بث'
          : 'Most Recent Stream';

  const uptimeStr =
    data?.channel?.isLive && effectiveStreamStartTime
      ? formatUptime(effectiveStreamStartTime, nowMs)
      : '—';

  const getModStatusMeta = (status: ModeratorOnDutyItem['status']) => {
    if (status === 'ACTIVE') return { tone: 'positive' as const, label: t.mods.statusActive };
    if (status === 'INACTIVE') return { tone: 'warning' as const, label: t.mods.statusInactive };
    if (status === 'NO_RECENT_ACTIVITY') return { tone: 'danger' as const, label: t.mods.statusNoRecent };
    if (status === 'STREAM_OFFLINE') return { tone: 'neutral' as const, label: t.mods.statusStreamOffline };
    return { tone: 'neutral' as const, label: t.mods.statusUnknown };
  };

  const roomContent = (
    <div className={focusMode ? 'max-w-[1560px] mx-auto space-y-6' : 'space-y-6'}>
      <PageHeader
        title={isAr ? 'غرفة الستريمر المباشرة' : 'Streamer Live Room'}
        subtitle={
          isAr
            ? 'شاشة متابعة موحّدة أثناء البث: المشاهدون، الشاترز، المشرفون، الرسوم البيانية، وتبديل أوضاع البث بضغطة زر.'
            : 'Unified live broadcast cockpit: real-time viewers, chatters, moderators on duty, stream charts, and one-click mode switching.'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={syncing}
              onClick={() => load(true)}
              className={btnSecondary}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin text-[#E5BC92]' : ''}`} />
              <span>{isAr ? 'تحديث مباشر' : 'Sync Live'}</span>
            </button>
            <button
              type="button"
              onClick={() => setFocusMode((v) => !v)}
              className={focusMode ? btnPrimary : btnSecondary}
            >
              {focusMode ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5 text-[#E5BC92]" />}
              <span>
                {focusMode
                  ? isAr
                    ? 'إغلاق وضع التركيز'
                    : 'Exit Focus Room'
                  : isAr
                    ? 'وضع التركيز (ملء الشاشة)'
                    : 'Focus Room Mode'}
              </span>
            </button>
          </div>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => load(true)} retryLabel={t.retry} />}

      {loading || !data ? (
        <LoadingBlock label={t.loading} />
      ) : !data.hasActiveChannel || !data.channel ? (
        <SectionPanel title={isAr ? 'اختر القناة المستهدفة أولاً' : 'Select a Target Channel First'}>
          <EmptyState
            title={t.noTargetSelected}
            description={
              isAr
                ? 'اربط قناتك المستهدفة في Kick لتبدأ غرفة الستريمر بعرض المشاهدين والشاترز والرسوم البيانية وتبديل الأوضاع.'
                : 'Select your target Kick channel to unlock live viewers, chatters, charts, and instant stream mode controls.'
            }
            action={
              <button type="button" onClick={() => onNavigate('target-channel')} className={btnPrimary}>
                <Radio className="w-3.5 h-3.5" />
                <span>{t.overview.selectTarget}</span>
              </button>
            }
          />
        </SectionPanel>
      ) : (
        <>

          <div className="rounded-xl bg-[#161412] border border-[#2E2822] px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-sm shadow-black/25">
            <div className="flex items-start gap-3.5 min-w-0">
              <div
                className={`w-10 h-10 rounded-lg border flex items-center justify-center shrink-0 ${
                  data.channel.isLive
                    ? 'bg-[#22C55E]/12 border-[#22C55E]/30 text-[#34D399]'
                    : 'bg-[#221D18] border-[#362E26] text-[#A89C8E]'
                }`}
              >
                <MonitorPlay className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        data.channel.isLive ? 'bg-[#34D399]' : 'bg-[#78716C]'
                      }`}
                    />
                    <span className={data.channel.isLive ? 'text-[#34D399]' : 'text-[#9A8F83]'}>
                      {data.channel.isLive ? t.live : t.offline}
                    </span>
                  </span>
                  <span className="text-[#4F443A]">·</span>
                  <span className="font-semibold text-[#E5BC92]">{data.channel.channelName}</span>
                  <span className="text-[#4F443A]">·</span>
                  <span className="inline-flex items-center gap-1 text-[#C8BFB5]">
                    <Tag className="w-3 h-3 text-[#D4A373]" />
                    <span>{data.channel.categoryName || t.unknown}</span>
                  </span>
                  <span className="text-[#4F443A]">·</span>
                  <span className="text-[#9A8F83]">{scopeBadgeText}</span>
                </div>
                <div className="mt-1 text-sm sm:text-[15px] font-semibold text-[#FAF6F0] truncate">
                  {data.channel.streamTitle || t.streamWidget.noTitle}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 shrink-0 text-xs">
              <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#100E0C] border border-[#2B251F]">
                <Clock className={`w-3.5 h-3.5 ${data.channel.isLive ? 'text-[#34D399]' : 'text-[#8C8073]'}`} />
                <span className="text-[#9A8F83]">{t.streamWidget.uptime}:</span>
                <span className="font-mono tabular-nums font-semibold text-[#FAF6F0]">{uptimeStr}</span>
              </div>
              {data.stale && (
                <div className="inline-flex items-center gap-1.5 text-[#FBBF24]">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>{isAr ? 'آخر نسخة محفوظة' : 'Cached snapshot'}</span>
                </div>
              )}
            </div>
          </div>

          {!data.channel.isLive && (
            <div className="rounded-xl bg-[#181512] border border-[#342C24] px-4 py-3.5 text-xs text-[#C8BFB5] flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="font-semibold text-[#FAF6F0]">
                  {isAr
                    ? 'البث متوقف حالياً — جميع عدّادات وإحصائيات البث مصفّرة (0)'
                    : 'Stream is currently offline — all live broadcast counters are reset to 0'}
                </div>
                <div className="text-[#9A8F83]">
                  {isAr
                    ? 'كل بث جديد يبدأ بإحصائيات نظيفة من الصفر، ويتم حفظ تقرير البث وكشف حضور المودات تلقائياً فور انتهاء كل بث.'
                    : 'Every new broadcast starts fresh from zero, and a full report with moderator attendance is archived automatically when each stream ends.'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('reports')}
                className={btnPrimary}
              >
                <FileText className="w-3.5 h-3.5" />
                <span>
                  {data.latestReport
                    ? isAr
                      ? `عرض آخر تقرير (#${data.latestReport.id})`
                      : `View Latest Report (#${data.latestReport.id})`
                    : isAr
                      ? 'فتح تقارير البثوث'
                      : 'Open Stream Reports'}
                </span>
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <StatMetric
              label={isAr ? 'المشاهدون الآن' : 'Live Viewers'}
              value={fmtNum(data.metrics.currentViewers)}
              hint={
                isAr
                  ? `الذروة: ${fmtNum(data.metrics.peakViewers)} · المتوسط: ${fmtNum(data.metrics.avgViewers)}`
                  : `Peak: ${fmtNum(data.metrics.peakViewers)} · Avg: ${fmtNum(data.metrics.avgViewers)}`
              }
              tone="brand"
              icon={Eye}
            />
            <StatMetric
              label={isAr ? 'الشاترز المتفاعلون' : 'Active Chatters'}
              value={fmtNum(data.metrics.uniqueChattersStream)}
              hint={
                isAr
                  ? `نشطون آخر 10 د: ${fmtNum(data.metrics.activeChatters10m)}`
                  : `Active last 10m: ${fmtNum(data.metrics.activeChatters10m)}`
              }
              tone="positive"
              icon={Users}
            />
            <StatMetric
              label={isAr ? 'سرعة الكتابة في الشات' : 'Chat Writing Rate'}
              value={`${data.metrics.messagesPerMinute} ${isAr ? 'ر/د' : 'msg/m'}`}
              hint={
                isAr
                  ? `إجمالي رسائل البث: ${fmtNum(data.metrics.totalMessagesStream)}`
                  : `Total stream messages: ${fmtNum(data.metrics.totalMessagesStream)}`
              }
              tone="warning"
              icon={MessageSquare}
            />
            <StatMetric
              label={isAr ? 'المشرفون المتواجدون' : 'Moderators On Duty'}
              value={`${data.metrics.activeModeratorsNow} / ${data.metrics.totalTrackedModerators}`}
              hint={
                isAr
                  ? `حاضرون بالبث: ${data.metrics.presentModeratorsStream} · تدخلات: ${data.metrics.interventionsStream}`
                  : `In stream: ${data.metrics.presentModeratorsStream} · Interventions: ${data.metrics.interventionsStream}`
              }
              tone={data.metrics.activeModeratorsNow > 0 ? 'positive' : 'neutral'}
              icon={Shield}
            />
          </div>

          <SectionPanel
            title={isAr ? 'تبديل أوضاع البث (Stream Modes)' : 'Quick Stream Mode Switcher'}
            subtitle={
              isAr
                ? 'اضغط على أي وضع لتغيير تصنيف البث وإرسال رسالته التلقائية وبدء المؤقت فوراً.'
                : 'Click any configured mode to switch your Kick category, post its auto-chat message, and start the timer immediately.'
            }
            action={
              <button type="button" onClick={() => onNavigate('stream-modes')} className={btnSecondary}>
                <Sliders className="w-3.5 h-3.5 text-[#E5BC92]" />
                <span>{isAr ? 'إدارة وإضافة الأوضاع' : 'Manage Modes'}</span>
              </button>
            }
          >

            {data.activeMode && (
              <div className="mb-4 px-4 py-3 rounded-lg bg-[#221C15] border border-[#5A442C] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#34D399] shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-[#E5BC92]">
                      {isAr ? 'الوضع النشط حالياً' : 'Currently Active Mode'}
                    </div>
                    <div className="text-sm font-semibold text-[#FAF6F0] truncate">
                      {data.activeMode.modeName}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  {activeModeRemainingSec != null && (
                    <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#14110E] border border-[#3B2F22] font-mono tabular-nums text-sm font-semibold text-[#F2CFA8]">
                      <Clock className="w-3.5 h-3.5 text-[#D4A373]" />
                      <span>{formatCountdown(activeModeRemainingSec)}</span>
                    </div>
                  )}
                  {canActivateModes && (
                    <button
                      type="button"
                      disabled={busyModeId === 'end'}
                      onClick={handleEndActiveMode}
                      className={btnDanger}
                    >
                      <Square className="w-3.5 h-3.5" />
                      <span>{isAr ? 'إنهاء الوضع' : 'End Mode'}</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {enabledModes.length === 0 ? (
              <EmptyState
                title={isAr ? 'لا توجد أوضاع بث مضافة بعد' : 'No enabled stream modes yet'}
                description={
                  isAr
                    ? 'أضف أوضاع البث الخاصة بك (مثل: Just Chatting، رانك، بطولة، استراحة) لتتمكن من التبديل بينها بضغطة زر هنا.'
                    : 'Create stream modes (e.g., Just Chatting, Ranked, Tournament, BRB) to switch between them here in one click.'
                }
                action={
                  <button type="button" onClick={() => onNavigate('stream-modes')} className={btnPrimary}>
                    <Sliders className="w-3.5 h-3.5" />
                    <span>{isAr ? 'إضافة أول وضع بث' : 'Create Stream Mode'}</span>
                  </button>
                }
              />
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {enabledModes.map((mode) => {
                  const isCurrent = data.activeMode?.streamModeId === mode.id;
                  const isBusy = busyModeId === mode.id;
                  return (
                    <div
                      key={mode.id}
                      className={`rounded-xl p-4 border transition-colors flex flex-col justify-between gap-3 ${
                        isCurrent
                          ? 'bg-[#211B14] border-[#6A5034]'
                          : 'bg-[#12100E] border-[#2B251F] hover:border-[#493E33]'
                      }`}
                    >
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-sm font-semibold text-[#FAF6F0] truncate">{mode.name}</h3>
                          <span className="text-[11px] font-mono tabular-nums text-[#A89C8E] shrink-0">
                            {mode.durationMinutes} {isAr ? 'د' : 'm'}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#B0A69B]">
                          <span className="inline-flex items-center gap-1 truncate">
                            <Tag className="w-3 h-3 text-[#D4A373] shrink-0" />
                            <span className="truncate">
                              {mode.categoryName || (isAr ? 'بدون تغيير تصنيف' : 'Keep current category')}
                            </span>
                          </span>
                        </div>
                        {mode.autoChatMessage && (
                          <p className="text-[11px] text-[#8E8479] line-clamp-2 pt-0.5">
                            {mode.autoChatMessage}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#241F1A]">
                        {isCurrent ? (
                          <StatusText tone="positive" label={isAr ? 'مفعّل الآن' : 'Active Now'} />
                        ) : (
                          <span className="text-[11px] text-[#8C8073]">
                            {mode.autoEnd
                              ? isAr
                                ? 'ينتهي تلقائياً'
                                : 'Auto-ends'
                              : isAr
                                ? 'يدوي'
                                : 'Manual end'}
                          </span>
                        )}

                        {canActivateModes && (
                          <button
                            type="button"
                            disabled={busyModeId !== null}
                            onClick={() => handleActivateMode(mode)}
                            className={isCurrent ? btnSecondary : btnPrimary}
                          >
                            <Play className="w-3.5 h-3.5" />
                            <span>
                              {isBusy
                                ? t.loading
                                : isCurrent
                                  ? isAr
                                    ? 'إعادة تفعيل'
                                    : 'Restart'
                                  : isAr
                                    ? 'تفعيل الآن'
                                    : 'Switch'}
                            </span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </SectionPanel>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">

            <SectionPanel
              title={isAr ? 'منحنى المشاهدين المباشر' : 'Live Viewers Timeline'}
              subtitle={
                isAr
                  ? `الذروة ${fmtNum(data.metrics.peakViewers)} · المتوسط ${fmtNum(data.metrics.avgViewers)} · حسب مدة البث (فاصل ${data.bucketMinutes ?? 5} د)`
                  : `Peak ${fmtNum(data.metrics.peakViewers)} · Avg ${fmtNum(data.metrics.avgViewers)} · Stream duration (${data.bucketMinutes ?? 5}m scale)`
              }
            >
              {localViewersSeries.length === 0 ? (
                <EmptyState
                  title={isAr ? 'بانتظار قراءات المشاهدين...' : 'Collecting viewer samples...'}
                />
              ) : (
                <div className="h-[270px] w-full" dir="ltr">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart
                      data={localViewersSeries}
                      margin={{ top: 12, right: 16, left: 0, bottom: 4 }}
                    >
                      <defs>
                        <linearGradient id="viewersFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#D4A373" stopOpacity={0.38} />
                          <stop offset="95%" stopColor="#D4A373" stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="#26211C" vertical={false} />
                      <XAxis
                        dataKey="localLabel"
                        interval="preserveStartEnd"
                        minTickGap={42}
                        stroke="#8C8073"
                        tick={{ fill: '#9A8F83', fontSize: 11 }}
                        tickLine={false}
                        axisLine={{ stroke: '#2B251F' }}
                      />
                      <YAxis
                        stroke="#8C8073"
                        tick={{ fill: '#9A8F83', fontSize: 11 }}
                        tickLine={false}
                        axisLine={false}
                        allowDecimals={false}
                        width={46}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#1A1714',
                          borderColor: '#3A3129',
                          borderRadius: '10px',
                          fontSize: '12px',
                          color: '#FAF6F0',
                        }}
                        labelStyle={{ color: '#E5BC92', fontWeight: 600, marginBottom: 4 }}
                        labelFormatter={(_label, payload) => {
                          const item = payload?.[0]?.payload as { tooltipTitle?: string; timestamp?: string } | undefined;
                          if (item?.tooltipTitle) return item.tooltipTitle;
                          return item?.timestamp ? formatDateTime(item.timestamp) : String(_label ?? '');
                        }}
                        formatter={(value: unknown, name: unknown) => {
                          const key = String(name);
                          if (key === 'viewers') {
                            return [fmtNum(Number(value ?? 0)), isAr ? 'المشاهدون' : 'Viewers'];
                          }
                          return [fmtNum(Number(value ?? 0)), key];
                        }}
                      />
                      {data.metrics.peakViewers > 0 && (
                        <ReferenceLine
                          y={data.metrics.peakViewers}
                          stroke="#D4A373"
                          strokeDasharray="4 4"
                          strokeOpacity={0.45}
                        />
                      )}
                      <Area
                        type="monotone"
                        dataKey="viewers"
                        name="viewers"
                        stroke="#E5BC92"
                        strokeWidth={2.2}
                        fill="url(#viewersFill)"
                        activeDot={{ r: 5, fill: '#F2CFA8', stroke: '#161412', strokeWidth: 2 }}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </SectionPanel>

            <SectionPanel
              title={isAr ? 'إحصائيات الكتابة والشاترز في البث' : 'Chat Writing & Active Chatters'}
              subtitle={
                isAr
                  ? `توزيع الرسائل والشاترز الفريدين حسب مدة البث منذ البدء (فاصل ${data.bucketMinutes ?? 5} د)`
                  : `Messages & unique chatters anchored to stream duration (${data.bucketMinutes ?? 5}m intervals)`
              }
            >
              {localChatActivitySeries.length === 0 ? (
                <EmptyState
                  title={isAr ? 'لا توجد رسائل دردشة مسجّلة في هذه الفترة بعد' : 'No chat messages recorded in this window yet'}
                />
              ) : (
                <div className="h-[270px] w-full" dir="ltr">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart
                      data={localChatActivitySeries}
                      margin={{ top: 12, right: 16, left: 0, bottom: 4 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#26211C" vertical={false} />
                      <XAxis
                        dataKey="localLabel"
                        interval="preserveStartEnd"
                        minTickGap={42}
                        stroke="#8C8073"
                        tick={{ fill: '#9A8F83', fontSize: 11 }}
                        tickLine={false}
                        axisLine={{ stroke: '#2B251F' }}
                      />
                      <YAxis
                        stroke="#8C8073"
                        tick={{ fill: '#9A8F83', fontSize: 11 }}
                        tickLine={false}
                        axisLine={false}
                        allowDecimals={false}
                        width={42}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#1A1714',
                          borderColor: '#3A3129',
                          borderRadius: '10px',
                          fontSize: '12px',
                          color: '#FAF6F0',
                        }}
                        labelStyle={{ color: '#E5BC92', fontWeight: 600, marginBottom: 4 }}
                        labelFormatter={(_label, payload) => {
                          const item = payload?.[0]?.payload as { tooltipTitle?: string; bucketStart?: string } | undefined;
                          if (item?.tooltipTitle) return item.tooltipTitle;
                          return item?.bucketStart ? formatDateTime(item.bucketStart) : String(_label ?? '');
                        }}
                        formatter={(value: unknown, name: unknown) => {
                          const key = String(name);
                          if (key === 'messages') {
                            return [fmtNum(Number(value ?? 0)), isAr ? 'الرسائل المكتوبة' : 'Messages'];
                          }
                          if (key === 'uniqueChatters') {
                            return [fmtNum(Number(value ?? 0)), isAr ? 'الشاترز الفريدون' : 'Unique Chatters'];
                          }
                          return [String(value ?? 0), key];
                        }}
                      />
                      <Legend
                        wrapperStyle={{ fontSize: '11px', paddingTop: '6px' }}
                        formatter={(value) =>
                          value === 'messages'
                            ? isAr
                              ? 'الرسائل المكتوبة'
                              : 'Messages Written'
                            : isAr
                              ? 'الشاترز الفريدون'
                              : 'Unique Chatters'
                        }
                      />
                      <Bar
                        dataKey="messages"
                        name="messages"
                        fill="#D4A373"
                        fillOpacity={0.82}
                        radius={[4, 4, 0, 0]}
                        maxBarSize={28}
                      />
                      <Line
                        type="monotone"
                        dataKey="uniqueChatters"
                        name="uniqueChatters"
                        stroke="#34D399"
                        strokeWidth={2.2}
                        dot={{ r: 3, fill: '#34D399', strokeWidth: 0 }}
                        activeDot={{ r: 5, fill: '#6EE7B7', stroke: '#161412', strokeWidth: 2 }}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              )}
            </SectionPanel>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">

            <SectionPanel
              title={
                rosterTab === 'mods'
                  ? isAr
                    ? 'المشرفون المتواجدون'
                    : 'Moderators On Duty'
                  : isAr
                    ? 'أنشط الشاترز بالبث'
                    : 'Top Active Chatters'
              }
              className="lg:col-span-1"
              action={
                <div className="inline-flex items-center p-0.5 rounded-lg bg-[#100E0C] border border-[#2B251F]">
                  <button
                    type="button"
                    onClick={() => setRosterTab('mods')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                      rosterTab === 'mods'
                        ? 'bg-[#251F19] text-[#F2CFA8]'
                        : 'text-[#9A8F83] hover:text-[#EAE2D8]'
                    }`}
                  >
                    {isAr ? `المودات (${data.moderatorsOnDuty.length})` : `Mods (${data.moderatorsOnDuty.length})`}
                  </button>
                  <button
                    type="button"
                    onClick={() => setRosterTab('chatters')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                      rosterTab === 'chatters'
                        ? 'bg-[#251F19] text-[#F2CFA8]'
                        : 'text-[#9A8F83] hover:text-[#EAE2D8]'
                    }`}
                  >
                    {isAr ? `الشاترز (${data.topChatters.length})` : `Chatters (${data.topChatters.length})`}
                  </button>
                </div>
              }
            >
              {rosterTab === 'mods' ? (
                data.moderatorsOnDuty.length === 0 ? (
                  <EmptyState
                    title={isAr ? 'لا يوجد مشرفون مسجلون بعد' : 'No tracked moderators yet'}
                    action={
                      <button type="button" onClick={() => onNavigate('moderators')} className={btnSecondary}>
                        {t.nav.moderators}
                      </button>
                    }
                  />
                ) : (
                  <div className="divide-y divide-[#241F1A] max-h-[370px] overflow-y-auto">
                    {data.moderatorsOnDuty.map((mod) => {
                      const st = getModStatusMeta(mod.status);
                      const initials = (mod.displayName || mod.username || 'M').slice(0, 2).toUpperCase();
                      return (
                        <div key={mod.id} className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5 min-w-0">
                            {mod.avatarUrl ? (
                              <img
                                src={mod.avatarUrl}
                                alt={mod.username}
                                referrerPolicy="no-referrer"
                                className="w-8 h-8 rounded-full object-cover border border-[#342D26] shrink-0"
                              />
                            ) : (
                              <div className="w-8 h-8 rounded-full bg-[#1F1A15] border border-[#342D26] text-[#E5BC92] text-[11px] font-semibold flex items-center justify-center shrink-0">
                                {initials}
                              </div>
                            )}
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-[#FAF6F0] truncate">
                                {mod.displayName || mod.username}
                              </div>
                              <div className="mt-0.5">
                                <StatusText tone={st.tone} label={st.label} />
                              </div>
                            </div>
                          </div>

                          <div className="text-end font-mono tabular-nums text-[11px] text-[#B0A69B] shrink-0">
                            <div className="text-[#FAF6F0] font-semibold">
                              {mod.currentStreamModActions} {isAr ? 'تدخل' : 'act'}
                            </div>
                            <div className="text-[#8E8479]">
                              {mod.currentStreamMessages} {isAr ? 'رسالة' : 'msg'}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )
              ) : data.topChatters.length === 0 ? (
                <EmptyState title={isAr ? 'لا يوجد شاترز متفاعلون بعد' : 'No active chatters yet'} />
              ) : (
                <div className="divide-y divide-[#241F1A]">
                  {data.topChatters.map((ch, idx) => (
                    <div key={ch.senderKickId} className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3 text-xs">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="font-mono tabular-nums text-[#8C8073] w-4">{idx + 1}</span>
                        <Flame className={`w-3.5 h-3.5 shrink-0 ${idx === 0 ? 'text-[#E5BC92]' : 'text-[#8C8073]'}`} />
                        <span
                          className="font-semibold truncate"
                          style={{ color: ch.senderColor || (ch.isModerator ? '#34D399' : '#FAF6F0') }}
                        >
                          {ch.senderUsername}
                        </span>
                      </div>
                      <span className="font-mono tabular-nums text-[#E5BC92] font-semibold shrink-0">
                        {ch.messagesCount} {isAr ? 'رسالة' : 'msg'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </SectionPanel>

            <SectionPanel
              title={isAr ? 'نبض الشات المباشر' : 'Live Chat Pulse'}
              subtitle={
                isAr
                  ? `${fmtNum(data.metrics.uniqueChattersStream)} شاتر · ${data.metrics.messagesPerMinute} رسالة/دقيقة`
                  : `${fmtNum(data.metrics.uniqueChattersStream)} chatters · ${data.metrics.messagesPerMinute} msg/min`
              }
              className="lg:col-span-2"
              allowOverflow
              action={
                <button type="button" onClick={() => onNavigate('chat')} className={btnSecondary}>
                  <Activity className="w-3.5 h-3.5 text-[#E5BC92]" />
                  <span>{isAr ? 'فتح إدارة الشات الكاملة' : 'Full Chat Panel'}</span>
                </button>
              }
            >
              {mergedChatFeed.length === 0 ? (
                <EmptyState
                  title={isAr ? 'بانتظار رسائل الشات المباشر...' : 'Waiting for live chat messages...'}
                />
              ) : (
                <div className="max-h-[300px] overflow-y-auto divide-y divide-[#25201B]">
                  {mergedChatFeed.map((msg) => (
                    <div
                      key={msg.messageId}
                      className={`py-2 px-2 rounded-lg text-xs flex items-baseline justify-between gap-3 ${
                        msg.isDeleted
                          ? 'opacity-45'
                          : msg.isBroadcaster
                            ? 'bg-[#D4A373]/[0.06]'
                            : msg.isModerator
                              ? 'bg-[#22C55E]/[0.04]'
                              : ''
                      }`}
                    >
                      <div className="min-w-0 flex-1 break-words">
                        <span
                          className="font-semibold me-1.5"
                          style={{
                            color:
                              msg.senderColor ||
                              (msg.isBroadcaster ? '#E5BC92' : msg.isModerator ? '#34D399' : '#FAF6F0'),
                          }}
                        >
                          {msg.senderUsername}
                        </span>
                        {msg.isModerator && (
                          <span className="text-[10px] font-mono text-[#34D399] me-1.5">[{t.chat.modTag}]</span>
                        )}
                        <span className={msg.isDeleted ? 'line-through text-[#8C8073]' : 'text-[#EAE2D8]'}>
                          {msg.content}
                        </span>
                      </div>
                      <span className="font-mono tabular-nums text-[10px] text-[#8C8073] shrink-0">
                        {formatDateTime(msg.sentAt)}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {canSendChat && (
                <div className="mt-4 pt-3.5 border-t border-[#2B251F] space-y-2.5">
                  {(activeChatModes.slowmodeSeconds != null ||
                    activeChatModes.subOnly ||
                    activeChatModes.emoteOnly ||
                    activeChatModes.followersOnly) && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-[#B8AEA2]">
                      <span className="text-[#8C8073] font-medium">
                        {isAr ? 'قيود الشات النشطة:' : 'Active chat modes:'}
                      </span>
                      {activeChatModes.slowmodeSeconds != null && (
                        <button
                          type="button"
                          disabled={busyQuickCommand !== null}
                          onClick={() =>
                            handleExecuteQuickCommand({
                              command: '/slow off',
                              label: isAr ? 'تم إيقاف الوضع البطيء (/slow off)' : 'Disabled Slow Mode (/slow off)',
                              modeUpdate: { slowmodeSeconds: null },
                            })
                          }
                          className="inline-flex items-center gap-1.5 text-[#FBBF24] hover:text-[#FDE68A] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                        >
                          <span className="font-mono tabular-nums">
                            {isAr ? `بطيء (${activeChatModes.slowmodeSeconds}ث)` : `Slowmode (${activeChatModes.slowmodeSeconds}s)`}
                          </span>
                          <span className="text-[#8C8073]">·</span>
                          <span className="underline underline-offset-2">{isAr ? 'إيقاف' : 'Turn off'}</span>
                        </button>
                      )}
                      {activeChatModes.subOnly && (
                        <button
                          type="button"
                          disabled={busyQuickCommand !== null}
                          onClick={() =>
                            handleExecuteQuickCommand({
                              command: '/subonly off',
                              label: isAr
                                ? 'تم إيقاف وضع المشتركين فقط (/subonly off)'
                                : 'Disabled Subscriber-Only Mode (/subonly off)',
                              modeUpdate: { subOnly: false },
                            })
                          }
                          className="inline-flex items-center gap-1.5 text-[#E5BC92] hover:text-[#FAF6F0] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                        >
                          <span>{isAr ? 'المشتركون فقط' : 'Subscriber-only'}</span>
                          <span className="text-[#8C8073]">·</span>
                          <span className="underline underline-offset-2">{isAr ? 'إيقاف' : 'Turn off'}</span>
                        </button>
                      )}
                      {activeChatModes.emoteOnly && (
                        <button
                          type="button"
                          disabled={busyQuickCommand !== null}
                          onClick={() =>
                            handleExecuteQuickCommand({
                              command: '/emoteonly off',
                              label: isAr
                                ? 'تم إيقاف وضع الإيموجي فقط (/emoteonly off)'
                                : 'Disabled Emote-Only Mode (/emoteonly off)',
                              modeUpdate: { emoteOnly: false },
                            })
                          }
                          className="inline-flex items-center gap-1.5 text-[#93C5FD] hover:text-[#DBEAFE] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                        >
                          <span>{isAr ? 'الإيموجي فقط' : 'Emote-only'}</span>
                          <span className="text-[#8C8073]">·</span>
                          <span className="underline underline-offset-2">{isAr ? 'إيقاف' : 'Turn off'}</span>
                        </button>
                      )}
                      {activeChatModes.followersOnly && (
                        <button
                          type="button"
                          disabled={busyQuickCommand !== null}
                          onClick={() =>
                            handleExecuteQuickCommand({
                              command: '/followonly off',
                              label: isAr
                                ? 'تم إيقاف وضع المتابعين فقط (/followonly off)'
                                : 'Disabled Followers-Only Mode (/followonly off)',
                              modeUpdate: { followersOnly: false },
                            })
                          }
                          className="inline-flex items-center gap-1.5 text-[#34D399] hover:text-[#A7F3D0] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                        >
                          <span>{isAr ? 'المتابعون فقط' : 'Followers-only'}</span>
                          <span className="text-[#8C8073]">·</span>
                          <span className="underline underline-offset-2">{isAr ? 'إيقاف' : 'Turn off'}</span>
                        </button>
                      )}
                    </div>
                  )}

                  <form onSubmit={handleSendChat} className="relative flex flex-wrap sm:flex-nowrap items-center gap-2">
                    <ChatQuickActionsMenu
                      isAr={isAr}
                      open={quickActionsOpen}
                      onOpenChange={setQuickActionsOpen}
                      disabled={sendingChat}
                      activeModes={activeChatModes}
                      busyCommand={busyQuickCommand}
                      onExecute={handleExecuteQuickCommand}
                    />
                    <input
                      type="text"
                      maxLength={500}
                      value={chatText}
                      onChange={(e) => {
                        const val = e.target.value;
                        setChatText(val);
                        if (val === '/') {
                          setQuickActionsOpen(true);
                        } else if (quickActionsOpen && val.length > 1) {
                          setQuickActionsOpen(false);
                        }
                      }}
                      placeholder={
                        isAr
                          ? 'أرسل رسالة سريعة أو اكتب / لفتح الأوامر السريعة...'
                          : 'Send a quick message or type / for Quick Actions...'
                      }
                      className={`${inputBase} min-w-0 flex-1`}
                    />
                    <button
                      type="submit"
                      disabled={sendingChat || busyQuickCommand !== null || !chatText.trim()}
                      className={btnPrimary}
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{sendingChat ? t.loading : t.chat.sendBtn}</span>
                    </button>
                  </form>
                </div>
              )}
            </SectionPanel>
          </div>
        </>
      )}
    </div>
  );

  if (focusMode) {
    return (
      <div className="fixed inset-0 z-40 bg-[#0C0B0A] overflow-y-auto p-4 sm:p-6 lg:p-8">
        {roomContent}
      </div>
    );
  }

  return roomContent;
}
