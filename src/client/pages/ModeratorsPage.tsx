import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  BarChart3,
  Clock,
  Download,
  FileJson,
  FileSpreadsheet,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Square,
  Trash2,
  TrendingUp,
  User,
  UserCheck,
  Users,
} from 'lucide-react';
import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useI18n, type PageId } from '../i18n/translations.ts';
import { apiRequest, ApiError } from '../services/api.ts';
import {
  ActionTypeLabel,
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
  StatMetric,
  StatusText,
} from '../components/UiPrimitives.tsx';
import {
  WebhookStatusBar,
  type PusherChatDiagnostics,
  type WebhookDiagnostics,
} from '../components/WebhookStatusBar.tsx';

type ModStatus = 'ACTIVE' | 'INACTIVE' | 'NO_RECENT_ACTIVITY' | 'PRESENCE_UNKNOWN' | 'STREAM_OFFLINE';
type SortMode = 'score' | 'attendance' | 'activity' | 'actions';

interface StreamSessionSummary {
  id: number;
  broadcasterUserId: string;
  channelSlug: string | null;
  streamTitle: string | null;
  categoryName: string | null;
  startedAt: string;
  endedAt: string | null;
  durationMinutes: number;
  status: 'LIVE' | 'ENDED';
  source: string;
  attendedModeratorsCount: number;
  totalMessages: number;
  totalModActions: number;
}

interface StreamAttendanceRow {
  moderatorId: number;
  kickUserId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  attended: boolean;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  attendedMinutes: number;
  attendancePercent: number;
  messagesCount: number;
  bansCount: number;
  timeoutsCount: number;
  deletesCount: number;
  unbansCount: number;
  totalModActions: number;
}

interface StreamSessionReport {
  session: StreamSessionSummary;
  attendees: StreamAttendanceRow[];
  summary: {
    totalTrackedMods: number;
    presentModsCount: number;
    absentModsCount: number;
    avgAttendancePercent: number;
  };
}

interface ModeratorAttendanceHistoryEntry {
  streamSessionId: number;
  streamTitle: string | null;
  categoryName: string | null;
  startedAt: string;
  endedAt: string | null;
  status: 'LIVE' | 'ENDED';
  streamDurationMinutes: number;
  firstSeenAt: string;
  lastSeenAt: string;
  attendedMinutes: number;
  attendancePercent: number;
  messagesCount: number;
  bansCount: number;
  timeoutsCount: number;
  deletesCount: number;
  unbansCount: number;
}

interface ModeratorRow {
  id: number;
  broadcasterUserId: string;
  kickUserId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  lastActivityAt: string | null;
  lastActivityType: string | null;
  chatMessageCount: number;
  moderationActionCount: number;
  inactivityAlertActive: boolean;
  notes: string | null;
  status: ModStatus;
  minutesSinceLastActivity: number | null;
  currentStreamAttendedMinutes: number | null;
  currentStreamAttendancePercent: number | null;
  currentStreamMessages: number;
  currentStreamModActions: number;
  currentStreamFirstSeenAt: string | null;
  streamsAttendedCount: number;
  totalStreamsCount: number;
  avgAttendancePercent: number;
  totalAttendedMinutes: number;
  totalAttendedHours: number;
  lifetimeBansCount: number;
  lifetimeTimeoutsCount: number;
  lifetimeDeletesCount: number;
  lifetimeUnbansCount: number;
  latestStreamScope: 'LIVE' | 'LAST_ENDED' | 'NONE';
  latestStreamTitle: string | null;
  latestStreamStartedAt: string | null;
  latestStreamEndedAt: string | null;
  latestStreamDurationMinutes: number | null;
  latestStreamAttended: boolean;
  latestStreamAttendedMinutes: number;
  latestStreamAttendancePercent: number;
  latestStreamMessages: number;
  latestStreamBans: number;
  latestStreamTimeouts: number;
  latestStreamDeletes: number;
  latestStreamUnbans: number;
  latestStreamModActions: number;
  performanceScore: number;
  rank: number;
}

interface RecentModerationActionItem {
  id: number;
  actionType: string;
  targetUsername: string | null;
  durationMinutes: number | null;
  reason: string | null;
  occurredAt: string;
}

interface ModeratorActivitySeriesPoint {
  date: string;
  label: string;
  moderationActions: number;
  chatMessages: number;
  timeouts: number;
  bans: number;
  deletes: number;
  unbans: number;
  activeHours: number;
  totalEvents: number;
}

interface ModeratorHeatmapCell {
  dayOfWeek: number;
  hour: number;
  totalEvents: number;
  moderationActions: number;
  chatMessages: number;
}

interface ModeratorWeeklyHeatmap {
  cells: ModeratorHeatmapCell[];
  maxCellCount: number;
  peakDayOfWeek: number | null;
  peakHour: number | null;
  peakWindowCount: number;
  activeSlotsCount: number;
}

interface TeamSummary {
  totalTracked: number;
  activeNow: number;
  presentInCurrentLive: number;
  absentFromCurrentLive: number;
  inactivityAlertsCount: number;
  avgAttendancePercent: number;
  totalAttendedMinutes: number;
  totalStreamsRecorded: number;
}

interface ActivityEntry {
  id: number;
  activity_type: string;
  summary: string;
  occurred_at: string;
  source_event_id?: string | null;
}

function formatDurationMinutes(minutes: number, isAr: boolean): string {
  const safe = Math.max(0, Math.round(minutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (h === 0) return isAr ? `${m} د` : `${m}m`;
  if (m === 0) return isAr ? `${h} س` : `${h}h`;
  return isAr ? `${h} س ${m} د` : `${h}h ${m}m`;
}

function formatLiveClock(startedAtIso: string, nowMs: number): string {
  const normalized = startedAtIso.includes('T') ? startedAtIso : `${startedAtIso.replace(' ', 'T')}Z`;
  const startMs = new Date(normalized).getTime();
  if (Number.isNaN(startMs)) return '00:00:00';
  const totalSec = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatShortTime(iso: string | null): string {
  if (!iso) return '—';
  const normalized = iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function AvatarBadge({ username, avatarUrl }: { username: string; avatarUrl: string | null }) {
  const [imgFailed, setImgFailed] = useState(false);
  const initial = (username.trim()[0] || 'M').toUpperCase();

  if (avatarUrl && !imgFailed) {
    return (
      <img
        src={avatarUrl}
        alt={username}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className="w-8 h-8 rounded-md object-cover border border-[#352C24] shrink-0 bg-[#1B1714]"
      />
    );
  }

  return (
    <div className="w-8 h-8 rounded-md border border-[#352C24] bg-[#1B1714] flex items-center justify-center text-xs font-semibold text-[#D4A373] shrink-0">
      {initial}
    </div>
  );
}

function AttendanceBar({ percent }: { percent: number }) {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const fillClass =
    clamped >= 75
      ? 'bg-[#22C55E]'
      : clamped >= 40
        ? 'bg-[#D4A373]'
        : clamped > 0
          ? 'bg-[#F59E0B]'
          : 'bg-[#352C24]';

  return (
    <div className="w-full h-1.5 rounded-full bg-[#221D18] overflow-hidden">
      <div className={`h-full rounded-full transition-all ${fillClass}`} style={{ width: `${clamped}%` }} />
    </div>
  );
}

export function ModeratorsPage({
  canManage,
  onNavigate,
  onToast,
  refreshSignal,
}: {
  canManage: boolean;
  onNavigate?: (page: PageId) => void;
  onToast: (tone: 'success' | 'error' | 'warning' | 'info', msg: string) => void;
  refreshSignal: number;
}) {
  const { t, lang, formatDateTime } = useI18n();
  const isAr = lang === 'ar';

  const [mods, setMods] = useState<ModeratorRow[]>([]);
  const [thresholds, setThresholds] = useState({ activeMinutes: 5, inactiveAlertMinutes: 30 });
  const [activeStreamSession, setActiveStreamSession] = useState<StreamSessionSummary | null>(null);
  const [streamSessions, setStreamSessions] = useState<StreamSessionSummary[]>([]);
  const [teamSummary, setTeamSummary] = useState<TeamSummary>({
    totalTracked: 0,
    activeNow: 0,
    presentInCurrentLive: 0,
    absentFromCurrentLive: 0,
    inactivityAlertsCount: 0,
    avgAttendancePercent: 0,
    totalAttendedMinutes: 0,
    totalStreamsRecorded: 0,
  });
  const [webhookUrl, setWebhookUrl] = useState<string | undefined>(undefined);
  const [webhookDiagnostics, setWebhookDiagnostics] = useState<WebhookDiagnostics | undefined>(undefined);
  const [pusherDiagnostics, setPusherDiagnostics] = useState<PusherChatDiagnostics | undefined>(undefined);

  const [activeTab, setActiveTab] = useState<'leaderboard' | 'sessions'>('leaderboard');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | ModStatus>('ALL');
  const [sortBy, setSortBy] = useState<SortMode>('score');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [sessionBusy, setSessionBusy] = useState(false);

  const [addOpen, setAddOpen] = useState(false);
  const [kickUserId, setKickUserId] = useState('');
  const [username, setUsername] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [lookingUp, setLookingUp] = useState(false);

  const [selectedMod, setSelectedMod] = useState<ModeratorRow | null>(null);
  const [profileTab, setProfileTab] = useState<'attendance' | 'actions' | 'timeline'>('attendance');
  const [profileDays, setProfileDays] = useState<7 | 14 | 30>(14);
  const [profileChartMode, setProfileChartMode] = useState<'daily' | 'streams'>('daily');
  const [profileHeatmapMetric, setProfileHeatmapMetric] = useState<'all' | 'actions' | 'chat'>('all');
  const [hoveredHeatCell, setHoveredHeatCell] = useState<{
    dayOfWeek: number;
    hour: number;
    totalEvents: number;
    moderationActions: number;
    chatMessages: number;
  } | null>(null);
  const [profileActivitySeries, setProfileActivitySeries] = useState<ModeratorActivitySeriesPoint[]>([]);
  const [profileHeatmap, setProfileHeatmap] = useState<ModeratorWeeklyHeatmap | null>(null);
  const [history, setHistory] = useState<ActivityEntry[]>([]);
  const [modAttendanceHistory, setModAttendanceHistory] = useState<ModeratorAttendanceHistoryEntry[]>([]);
  const [recentModActions, setRecentModActions] = useState<RecentModerationActionItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [sessionReport, setSessionReport] = useState<StreamSessionReport | null>(null);
  const [reportLoading, setReportLoading] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      qs.set('sortBy', sortBy);

      const res = await apiRequest<{
        moderators: ModeratorRow[];
        thresholds: { activeMinutes: number; inactiveAlertMinutes: number };
        activeStreamSession: StreamSessionSummary | null;
        streamSessions: StreamSessionSummary[];
        teamSummary: TeamSummary;
        webhookUrl?: string;
        webhookDiagnostics?: WebhookDiagnostics;
        pusherDiagnostics?: PusherChatDiagnostics;
      }>(`/api/moderators?${qs.toString()}`);

      setMods(res.moderators);
      setThresholds(res.thresholds);
      setActiveStreamSession(res.activeStreamSession ?? null);
      setStreamSessions(res.streamSessions ?? []);
      if (res.teamSummary) setTeamSummary(res.teamSummary);
      setWebhookUrl(res.webhookUrl);
      setWebhookDiagnostics(res.webhookDiagnostics);
      setPusherDiagnostics(res.pusherDiagnostics);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load moderators');
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, sortBy]);

  useEffect(() => {
    load();
  }, [load, refreshSignal]);

  useEffect(() => {
    if (!activeStreamSession) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [activeStreamSession]);

  const liveClockLabel = useMemo(
    () => (activeStreamSession ? formatLiveClock(activeStreamSession.startedAt, nowMs) : '00:00:00'),
    [activeStreamSession, nowMs]
  );

  const handleStartLiveSession = async () => {
    setSessionBusy(true);
    try {
      await apiRequest('/api/moderators/stream-sessions/start', { method: 'POST', body: {} });
      onToast('success', isAr ? 'تم بدء تسجيل حضور جلسة البث بنجاح' : 'Live attendance session started');
      await load();
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Failed to start session');
    } finally {
      setSessionBusy(false);
    }
  };

  const handleEndLiveSession = async () => {
    setSessionBusy(true);
    try {
      await apiRequest('/api/moderators/stream-sessions/end', { method: 'POST', body: {} });
      onToast('info', isAr ? 'تم إنهاء جلسة البث وحفظ كشف الحضور في الأرشيف' : 'Stream session ended and archived');
      await load();
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Failed to end session');
    } finally {
      setSessionBusy(false);
    }
  };

  const openSessionReport = async (sessionId: number) => {
    setReportModalOpen(true);
    setReportLoading(true);
    setSessionReport(null);
    try {
      const res = await apiRequest<{ report: StreamSessionReport }>(
        `/api/moderators/stream-sessions/${sessionId}/report`
      );
      setSessionReport(res.report);
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Failed to load stream report');
      setReportModalOpen(false);
    } finally {
      setReportLoading(false);
    }
  };

  const handleExportAll = (format: 'csv' | 'json') => {
    window.location.href = `/api/moderators/export?format=${format}`;
  };

  const handleExportSingle = (modId: number, format: 'csv' | 'json') => {
    window.location.href = `/api/moderators/${modId}/export?format=${format}`;
  };

  const handleLookupMod = async () => {
    const clean = username.trim().replace(/^@+/, '');
    if (!clean) return;
    setLookingUp(true);
    try {
      const res = await apiRequest<{ user: { userId: string; username: string } }>(
        `/api/kick/lookup-user?username=${encodeURIComponent(clean)}`
      );
      setKickUserId(res.user.userId);
      setUsername(res.user.username);
      onToast('success', isAr ? `تم جلب الـ ID: ${res.user.userId}` : `Resolved Kick ID: ${res.user.userId}`);
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Lookup failed');
    } finally {
      setLookingUp(false);
    }
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/api/moderators', {
        method: 'POST',
        body: {
          kickUserId: kickUserId.trim() || undefined,
          username: username.trim().replace(/^@+/, ''),
          notes: notes || null,
        },
      });
      onToast(
        'success',
        isAr ? `تمت إضافة المشرف ${username} إلى نظام الحضور` : `Moderator ${username} added to monitoring`
      );
      setAddOpen(false);
      setKickUserId('');
      setUsername('');
      setNotes('');
      await load();
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Failed to add moderator');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (mod: ModeratorRow) => {
    try {
      await apiRequest(`/api/moderators/${mod.id}`, { method: 'DELETE' });
      onToast('info', isAr ? `تمت إزالة ${mod.username}` : `Removed ${mod.username}`);
      await load();
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Delete failed');
    }
  };

  const fetchModeratorProfile = useCallback(
    async (modId: number, days: 7 | 14 | 30) => {
      setHistoryLoading(true);
      try {
        const res = await apiRequest<{
          profile: {
            days: number;
            moderator: ModeratorRow;
            activitySeries: ModeratorActivitySeriesPoint[];
            weeklyHeatmap?: ModeratorWeeklyHeatmap;
            activities: ActivityEntry[];
            attendanceHistory: ModeratorAttendanceHistoryEntry[];
            recentModerationActions: RecentModerationActionItem[];
          };
        }>(`/api/moderators/${modId}/profile?days=${days}`);
        if (res.profile?.moderator) setSelectedMod(res.profile.moderator);
        setProfileActivitySeries(res.profile?.activitySeries ?? []);
        setProfileHeatmap(res.profile?.weeklyHeatmap ?? null);
        setHistory(res.profile?.activities ?? []);
        setModAttendanceHistory(res.profile?.attendanceHistory ?? []);
        setRecentModActions(res.profile?.recentModerationActions ?? []);
      } catch (err) {
        onToast('error', err instanceof ApiError ? err.message : 'Failed to load moderator profile');
      } finally {
        setHistoryLoading(false);
      }
    },
    [onToast]
  );

  const openProfile = async (mod: ModeratorRow) => {
    setSelectedMod(mod);
    setProfileTab('attendance');
    setProfileChartMode('daily');
    setProfileHeatmapMetric('all');
    setHoveredHeatCell(null);
    setProfileDays(14);
    setProfileActivitySeries([]);
    setProfileHeatmap(null);
    setHistory([]);
    setModAttendanceHistory([]);
    setRecentModActions([]);
    await fetchModeratorProfile(mod.id, 14);
  };

  const handleProfileDaysChange = (days: 7 | 14 | 30) => {
    setProfileDays(days);
    setHoveredHeatCell(null);
    if (selectedMod) {
      void fetchModeratorProfile(selectedMod.id, days);
    }
  };

  const profileStreamChartData = useMemo(() => {
    return [...modAttendanceHistory]
      .reverse()
      .slice(-15)
      .map((entry, idx) => ({
        label: entry.startedAt ? entry.startedAt.slice(5, 10) : `#${idx + 1}`,
        title: entry.streamTitle || (isAr ? `بث #${entry.streamSessionId}` : `Stream #${entry.streamSessionId}`),
        activeHours: Math.round((entry.attendedMinutes / 60) * 100) / 100,
        moderationActions: entry.bansCount + entry.timeoutsCount + entry.deletesCount,
        chatMessages: entry.messagesCount,
        attendancePercent: entry.attendancePercent,
      }));
  }, [modAttendanceHistory, isAr]);

  const profileDailyTotals = useMemo(() => {
    return profileActivitySeries.reduce(
      (acc, p) => ({
        moderationActions: acc.moderationActions + p.moderationActions,
        chatMessages: acc.chatMessages + p.chatMessages,
        activeHours: Math.round((acc.activeHours + p.activeHours) * 100) / 100,
        hasAny: acc.hasAny || p.totalEvents > 0 || p.activeHours > 0,
      }),
      { moderationActions: 0, chatMessages: 0, activeHours: 0, hasAny: false }
    );
  }, [profileActivitySeries]);

  const localizedHeatmap = useMemo(() => {
    const tzOffsetHours = Math.round(-new Date().getTimezoneOffset() / 60);
    const grid: Array<Array<{ totalEvents: number; moderationActions: number; chatMessages: number }>> = Array.from(
      { length: 7 },
      () => Array.from({ length: 24 }, () => ({ totalEvents: 0, moderationActions: 0, chatMessages: 0 }))
    );

    const rawCells = profileHeatmap?.cells ?? [];
    for (const c of rawCells) {
      const shiftedHourRaw = c.hour + tzOffsetHours;
      let dayShift = 0;
      let localHour = shiftedHourRaw;
      while (localHour < 0) {
        localHour += 24;
        dayShift -= 1;
      }
      while (localHour >= 24) {
        localHour -= 24;
        dayShift += 1;
      }
      const localDay = ((c.dayOfWeek + dayShift) % 7 + 7) % 7;
      const slot = grid[localDay][localHour];
      slot.totalEvents += c.totalEvents;
      slot.moderationActions += c.moderationActions;
      slot.chatMessages += c.chatMessages;
    }

    let maxVal = 0;
    let peakDay: number | null = null;
    let peakHour: number | null = null;
    let activeSlots = 0;

    for (let d = 0; d < 7; d += 1) {
      for (let h = 0; h < 24; h += 1) {
        const cell = grid[d][h];
        const metricVal =
          profileHeatmapMetric === 'actions'
            ? cell.moderationActions
            : profileHeatmapMetric === 'chat'
              ? cell.chatMessages
              : cell.totalEvents;
        if (metricVal > 0) activeSlots += 1;
        if (metricVal > maxVal) {
          maxVal = metricVal;
          peakDay = d;
          peakHour = h;
        }
      }
    }

    return { grid, maxVal, peakDay, peakHour, activeSlots };
  }, [profileHeatmap, profileHeatmapMetric]);

  const renderStatus = (status: ModStatus) => {
    if (status === 'ACTIVE') return <StatusText tone="positive" label={t.mods.statusActive} />;
    if (status === 'INACTIVE') return <StatusText tone="warning" label={t.mods.statusInactive} />;
    if (status === 'NO_RECENT_ACTIVITY') return <StatusText tone="danger" label={t.mods.statusNoRecent} />;
    if (status === 'STREAM_OFFLINE') return <StatusText tone="neutral" label={t.mods.statusStreamOffline} />;
    return <StatusText tone="neutral" label={t.mods.statusUnknown} />;
  };

  const renderRank = (rank: number) => {
    const color =
      rank === 1
        ? 'text-[#D4A373] font-semibold'
        : rank === 2
          ? 'text-[#F5F0E8] font-semibold'
          : rank === 3
            ? 'text-[#B88456] font-semibold'
            : 'text-[#84786B]';
    return <span className={`font-mono tabular-nums text-xs ${color}`}>#{rank}</span>;
  };

  const filterTabs: Array<{ id: 'ALL' | ModStatus; label: string }> = [
    { id: 'ALL', label: t.mods.filterAll },
    { id: 'ACTIVE', label: t.mods.statusActive },
    { id: 'INACTIVE', label: t.mods.statusInactive },
    { id: 'NO_RECENT_ACTIVITY', label: t.mods.statusNoRecent },
    { id: 'PRESENCE_UNKNOWN', label: t.mods.statusUnknown },
  ];

  const sortOptions: Array<{ id: SortMode; label: string }> = [
    { id: 'score', label: isAr ? 'الأعلى تقييماً' : 'Top Score' },
    { id: 'attendance', label: isAr ? 'الأكثر حضوراً' : 'Most Attendance' },
    { id: 'activity', label: isAr ? 'الأحدث نشاطاً' : 'Latest Activity' },
    { id: 'actions', label: isAr ? 'الأكثر تفاعلاً' : 'Most Active' },
  ];

  return (
    <div>
      <PageHeader
        title={isAr ? 'مركز حضور وأداء المشرفين' : 'Moderator Attendance & Performance'}
        subtitle={
          isAr
            ? 'رصد دقيق لكل مشرف يكتب في الشات أو ينفذ إجراء إشرافي، مع حساب مدة ونسبة حضوره في كل بث مباشر وتصنيف الفريق.'
            : 'Real-time detection of moderators writing in chat or taking actions, with live stream attendance duration, percentages, and team leaderboard.'
        }
        actions={
          <>
            {onNavigate && (
              <button type="button" onClick={() => onNavigate('moderator-analytics')} className={btnSecondary}>
                <BarChart3 className="w-3.5 h-3.5" />
                <span>{isAr ? 'الرسوم البيانية' : 'Analytics Charts'}</span>
              </button>
            )}
            <button type="button" onClick={() => handleExportAll('csv')} className={btnSecondary}>
              <FileSpreadsheet className="w-3.5 h-3.5 text-[#34D399]" />
              <span>{isAr ? 'تصدير الكل CSV' : 'Export All CSV'}</span>
            </button>
            <button type="button" onClick={() => handleExportAll('json')} className={btnSecondary}>
              <FileJson className="w-3.5 h-3.5 text-[#E5BC92]" />
              <span>{isAr ? 'تصدير الكل JSON' : 'Export All JSON'}</span>
            </button>
            <button type="button" onClick={load} className={btnSecondary}>
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{t.refresh}</span>
            </button>
            {canManage && (
              <button type="button" onClick={() => setAddOpen(true)} className={btnPrimary}>
                <Plus className="w-3.5 h-3.5" />
                <span>{t.mods.addModBtn}</span>
              </button>
            )}
          </>
        }
      />

      <section className="mb-5 bg-[#161412] border border-[#2B241D] rounded-xl px-5 py-4 shadow-[0_1px_3px_rgba(0,0,0,0.35)]">
        {activeStreamSession ? (
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#22C55E]">
                  <Radio className="w-3.5 h-3.5 shrink-0" />
                  <span>{isAr ? 'جلسة البث المباشر نشطة' : 'Live Broadcast Session Active'}</span>
                </span>
                <span className="text-[#4A3F35]" aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-[#D4A373] font-semibold">{liveClockLabel}</span>
                {activeStreamSession.categoryName && (
                  <>
                    <span className="text-[#4A3F35]" aria-hidden="true">·</span>
                    <span className="text-[#A89C8E]">{activeStreamSession.categoryName}</span>
                  </>
                )}
              </div>
              <div className="mt-1 text-sm font-medium text-[#F5F0E8] truncate">
                {activeStreamSession.streamTitle || (isAr ? 'بث مباشر قيد الرصد' : 'Active Broadcast')}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#A89C8E] font-mono tabular-nums">
                <span>
                  {isAr ? 'بداية البث:' : 'Started:'} {formatDateTime(activeStreamSession.startedAt)}
                </span>
                <span aria-hidden="true">·</span>
                <span className="text-[#22C55E]">
                  {teamSummary.presentInCurrentLive} {isAr ? 'حاضر' : 'present'}
                </span>
                <span aria-hidden="true">/</span>
                <span className="text-[#F59E0B]">
                  {teamSummary.absentFromCurrentLive} {isAr ? 'غائب' : 'absent'}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {activeStreamSession.totalMessages} {isAr ? 'رسالة مشرفين' : 'mod msgs'}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {activeStreamSession.totalModActions} {isAr ? 'إجراء إشرافي' : 'mod actions'}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => openSessionReport(activeStreamSession.id)}
                className={btnSecondary}
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>{isAr ? 'كشف حضور البث الحالي' : 'Current Sheet'}</span>
              </button>
              {canManage && (
                <button
                  type="button"
                  disabled={sessionBusy}
                  onClick={handleEndLiveSession}
                  className={btnDanger}
                >
                  <Square className="w-3.5 h-3.5" />
                  <span>{isAr ? 'إنهاء جلسة البث' : 'End Session'}</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-medium text-[#A89C8E]">
                <Clock className="w-3.5 h-3.5 text-[#D4A373] shrink-0" />
                <span>{isAr ? 'لا توجد جلسة بث نشطة حالياً' : 'No active live stream session'}</span>
              </div>
              <p className="mt-1 text-xs text-[#84786B]">
                {isAr
                  ? 'تبدأ جلسة الحضور تلقائياً فور انطلاق البث على كيك، أو يمكنك بدء تسجيل حضور البث يدوياً الآن.'
                  : 'Attendance sessions start automatically when Kick goes live, or you can start tracking manually now.'}
              </p>
            </div>
            {canManage && (
              <button
                type="button"
                disabled={sessionBusy}
                onClick={handleStartLiveSession}
                className={btnPrimary}
              >
                <Play className="w-3.5 h-3.5" />
                <span>{isAr ? 'بدء تسجيل حضور بث' : 'Start Live Session'}</span>
              </button>
            )}
          </div>
        )}
      </section>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 mb-5">
        <StatMetric
          label={isAr ? 'نشطون الآن / حاضرون في البث' : 'Active Now / In Live'}
          value={
            activeStreamSession
              ? `${teamSummary.activeNow} / ${teamSummary.presentInCurrentLive}`
              : `${teamSummary.activeNow} / ${teamSummary.totalTracked}`
          }
          hint={
            isAr
              ? `من أصل ${teamSummary.totalTracked} مشرف مسجل`
              : `Out of ${teamSummary.totalTracked} tracked moderators`
          }
          tone="positive"
          icon={Users}
        />
        <StatMetric
          label={isAr ? 'متوسط حضور الفريق' : 'Team Avg Attendance'}
          value={`${teamSummary.avgAttendancePercent}%`}
          hint={
            isAr
              ? `عبر ${teamSummary.totalStreamsRecorded} بث مسجل`
              : `Across ${teamSummary.totalStreamsRecorded} recorded streams`
          }
          tone="brand"
          icon={TrendingUp}
        />
        <StatMetric
          label={isAr ? 'إجمالي مدة حضور الفريق' : 'Total Team Watch Time'}
          value={formatDurationMinutes(teamSummary.totalAttendedMinutes, isAr)}
          hint={isAr ? 'وقت التواجد الفعلي المرصود في البثوث' : 'Verified active presence across streams'}
          tone="neutral"
          icon={Clock}
        />
        <StatMetric
          label={isAr ? 'تنبيهات الخمول / الغياب' : 'Idle Alerts / Absent'}
          value={
            activeStreamSession
              ? `${teamSummary.inactivityAlertsCount} / ${teamSummary.absentFromCurrentLive}`
              : teamSummary.inactivityAlertsCount
          }
          hint={
            isAr
              ? `خمول بعد ${thresholds.inactiveAlertMinutes} دقيقة دون تفاعل`
              : `Alert after ${thresholds.inactiveAlertMinutes}m without activity`
          }
          tone={teamSummary.inactivityAlertsCount > 0 || teamSummary.absentFromCurrentLive > 0 ? 'warning' : 'neutral'}
          icon={AlertTriangle}
        />
      </div>

      <div className="mb-4 px-4 py-3 rounded-xl bg-[#161412] border border-[#2B241D] text-xs text-[#A89C8E] flex flex-wrap items-center justify-between gap-2">
        <span>
          {isAr
            ? 'يتم رصد المشرفين تلقائياً فور كتابتهم في الشات (بشارة مشرف أو إذا كانوا مضافين في القائمة) أو عند تنفيذهم أي إجراء إشرافي، وتُحسب مدة حضورهم من فترات التفاعل المتصلة خلال البث.'
            : 'Moderators are tracked automatically when chatting (via Kick mod badge or tracked roster match) or moderating; attended duration is calculated from active intervals during live sessions.'}
        </span>
        <span className="font-mono tabular-nums text-[#D4A373]">
          {t.mods.thresholdsInfo
            .replace('{active}', String(thresholds.activeMinutes))
            .replace('{inactive}', String(thresholds.inactiveAlertMinutes))}
        </span>
      </div>

      <WebhookStatusBar
        webhookUrl={webhookUrl}
        diagnostics={webhookDiagnostics}
        pusherDiagnostics={pusherDiagnostics}
        context="moderators"
        onToast={onToast}
        onSubscribed={load}
      />

      {error && (
        <div className="mb-5">
          <ErrorBanner message={error} onRetry={load} retryLabel={t.retry} />
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#161412] border border-[#2B241D]">
          <button
            type="button"
            onClick={() => setActiveTab('leaderboard')}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'leaderboard'
                ? 'bg-[#D4A373]/15 text-[#D4A373] border border-[#D4A373]/30'
                : 'text-[#A89C8E] hover:text-[#F5F0E8]'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            <span>{isAr ? 'حضور اللايف والتصنيف' : 'Live Attendance & Leaderboard'}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('sessions')}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'sessions'
                ? 'bg-[#D4A373]/15 text-[#D4A373] border border-[#D4A373]/30'
                : 'text-[#A89C8E] hover:text-[#F5F0E8]'
            }`}
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>
              {isAr ? 'أرشيف البثوث' : 'Stream Archive'} ({streamSessions.length})
            </span>
          </button>
        </div>

        {activeTab === 'leaderboard' && (
          <div className="flex items-center gap-2">
            <ArrowUpDown className="w-3.5 h-3.5 text-[#84786B] shrink-0" />
            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#161412] border border-[#2B241D]">
              {sortOptions.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSortBy(opt.id)}
                  className={`px-2.5 py-1 rounded text-xs transition-colors whitespace-nowrap cursor-pointer ${
                    sortBy === opt.id
                      ? 'bg-[#1B1714] text-[#D4A373] font-medium'
                      : 'text-[#A89C8E] hover:text-[#F5F0E8]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {activeTab === 'leaderboard' ? (
        <>

          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-4">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`${t.search}...`}
              className={`${inputBase} md:max-w-xs`}
            />
            <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#161412] border border-[#2B241D]">
              {filterTabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    statusFilter === tab.id
                      ? 'bg-[#D4A373]/15 text-[#D4A373] border border-[#D4A373]/30'
                      : 'text-[#A89C8E] hover:text-[#F5F0E8]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <SectionPanel>
            {loading ? (
              <LoadingBlock label={t.loading} />
            ) : mods.length === 0 ? (
              <EmptyState
                title={t.noData}
                description={
                  isAr
                    ? 'بمجرد أن يكتب أي مشرف في الشات أو ينفذ إجراءً إشرافياً سيظهر هنا تلقائياً، أو يمكنك إضافته يدوياً.'
                    : 'Moderators appear here automatically once they chat or moderate, or you can add them manually.'
                }
                action={
                  canManage ? (
                    <button type="button" onClick={() => setAddOpen(true)} className={btnPrimary}>
                      <Plus className="w-3.5 h-3.5" />
                      <span>{t.mods.addModBtn}</span>
                    </button>
                  ) : undefined
                }
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[#2B241D] text-[#A89C8E]">
                      <th className="py-2.5 pe-3 text-start font-medium">#</th>
                      <th className="py-2.5 pe-3 text-start font-medium">{t.mods.username}</th>
                      <th className="py-2.5 pe-3 text-start font-medium">{t.status}</th>
                      <th className="py-2.5 pe-4 text-start font-medium min-w-[205px]">
                        {activeStreamSession
                          ? isAr
                            ? 'إحصائيات البث المباشر الحالي'
                            : 'Current Live Stream'
                          : isAr
                            ? 'إحصائيات آخر بث مكتمل'
                            : 'Last Completed Stream'}
                      </th>
                      <th className="py-2.5 pe-4 text-start font-medium min-w-[165px]">
                        {isAr ? 'التاريخ الكلي (الساعات والحضور)' : 'Lifetime Hours & Attendance'}
                      </th>
                      <th className="py-2.5 pe-3 text-end font-medium min-w-[130px]">
                        {isAr ? 'تايم / بان / حذف' : 'TO / Ban / Del'}
                      </th>
                      <th className="py-2.5 pe-4 text-end font-medium min-w-[95px]">
                        {isAr ? 'الأداء' : 'Score'}
                      </th>
                      <th className="py-2.5 text-end font-medium">{t.actions}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#221D18]">
                    {mods.map((mod) => {
                      const ctxScope = mod.latestStreamScope;
                      const ctxPct = mod.latestStreamAttendancePercent ?? 0;
                      const ctxMins = mod.latestStreamAttendedMinutes ?? 0;
                      const ctxDur = mod.latestStreamDurationMinutes ?? activeStreamSession?.durationMinutes ?? 0;
                      return (
                        <tr key={mod.id} className="hover:bg-[#1B1714]/60 transition-colors">
                          <td className="py-3 pe-3 align-middle">{renderRank(mod.rank)}</td>
                          <td className="py-3 pe-3 align-middle">
                            <button
                              type="button"
                              onClick={() => openProfile(mod)}
                              className="flex items-center gap-2.5 min-w-0 text-start group cursor-pointer"
                            >
                              <AvatarBadge username={mod.username} avatarUrl={mod.avatarUrl} />
                              <div className="min-w-0">
                                <div className="font-medium text-[#F5F0E8] group-hover:text-[#E5BC92] transition-colors truncate">
                                  {mod.displayName || mod.username}
                                </div>
                                <div className="text-[11px] font-mono tabular-nums text-[#84786B] truncate">
                                  @{mod.username} · ID {mod.kickUserId}
                                </div>
                              </div>
                            </button>
                          </td>
                          <td className="py-3 pe-3 align-middle">
                            <div>{renderStatus(mod.status)}</div>
                            <div className="mt-0.5 text-[11px] font-mono tabular-nums text-[#84786B]">
                              {mod.minutesSinceLastActivity != null
                                ? isAr
                                  ? `منذ ${formatDurationMinutes(mod.minutesSinceLastActivity, true)}`
                                  : `${formatDurationMinutes(mod.minutesSinceLastActivity, false)} ago`
                                : '—'}
                              {mod.lastActivityType ? ` · ${mod.lastActivityType}` : ''}
                            </div>
                          </td>
                          <td className="py-3 pe-4 align-middle">
                            {ctxScope !== 'NONE' ? (
                              <div className="space-y-1.5">
                                <div className="flex items-center justify-between gap-2 font-mono tabular-nums">
                                  <span className={mod.latestStreamAttended ? 'text-[#F5F0E8] font-medium' : 'text-[#84786B]'}>
                                    {mod.latestStreamAttended
                                      ? `${formatDurationMinutes(ctxMins, isAr)} / ${formatDurationMinutes(ctxDur, isAr)}`
                                      : isAr
                                        ? ctxScope === 'LIVE'
                                          ? 'غائب حتى الآن'
                                          : 'غائب في آخر بث'
                                        : ctxScope === 'LIVE'
                                          ? 'Absent so far'
                                          : 'Absent last stream'}
                                  </span>
                                  <span
                                    className={
                                      ctxPct >= 75
                                        ? 'text-[#22C55E] font-semibold'
                                        : ctxPct >= 40
                                          ? 'text-[#D4A373] font-semibold'
                                          : ctxPct > 0
                                            ? 'text-[#F59E0B]'
                                            : 'text-[#84786B]'
                                    }
                                  >
                                    {ctxPct}%
                                  </span>
                                </div>
                                <AttendanceBar percent={ctxPct} />
                                <div className="text-[11px] font-mono tabular-nums text-[#84786B] flex flex-wrap gap-x-2">
                                  <span>
                                    {mod.latestStreamMessages} {isAr ? 'رسالة' : 'msg'}
                                  </span>
                                  <span className="text-[#FBBF24]">
                                    {mod.latestStreamTimeouts} {isAr ? 'تايم' : 'TO'}
                                  </span>
                                  <span className="text-[#F87171]">
                                    {mod.latestStreamBans} {isAr ? 'بان' : 'ban'}
                                  </span>
                                  <span className="text-[#E5BC92]">
                                    {mod.latestStreamDeletes} {isAr ? 'حذف' : 'del'}
                                  </span>
                                </div>
                              </div>
                            ) : (
                              <span className="text-[#84786B]">
                                {isAr ? 'لا يوجد بث مسجل بعد' : 'No stream recorded yet'}
                              </span>
                            )}
                          </td>
                          <td className="py-3 pe-4 align-middle font-mono tabular-nums">
                            <div className="text-[#F5F0E8]">
                              {mod.totalAttendedHours.toFixed(1)} {isAr ? 'ساعة' : 'hrs'}
                              <span className="text-[#84786B]">
                                {' '}
                                · {mod.streamsAttendedCount}/{mod.totalStreamsCount} {isAr ? 'بث' : 'streams'}
                              </span>
                            </div>
                            <div className="mt-1 flex items-center gap-2 text-[11px] text-[#A89C8E]">
                              <div className="flex-1">
                                <AttendanceBar percent={mod.avgAttendancePercent} />
                              </div>
                              <span>{mod.avgAttendancePercent}%</span>
                            </div>
                          </td>
                          <td className="py-3 pe-3 text-end align-middle font-mono tabular-nums">
                            <div className="flex items-center justify-end gap-1.5 text-xs">
                              <span className="text-[#FBBF24]" title={isAr ? 'إجمالي التايم أوت' : 'Lifetime Timeouts'}>
                                {mod.lifetimeTimeoutsCount}
                              </span>
                              <span className="text-[#52463A]">/</span>
                              <span className="text-[#F87171]" title={isAr ? 'إجمالي البانات' : 'Lifetime Bans'}>
                                {mod.lifetimeBansCount}
                              </span>
                              <span className="text-[#52463A]">/</span>
                              <span className="text-[#E5BC92]" title={isAr ? 'إجمالي الرسائل المحذوفة' : 'Lifetime Deletes'}>
                                {mod.lifetimeDeletesCount}
                              </span>
                            </div>
                            <div className="text-[11px] text-[#84786B]">
                              {mod.chatMessageCount} {isAr ? 'رسالة شات' : 'chat msgs'}
                            </div>
                          </td>
                          <td className="py-3 pe-4 text-end align-middle font-mono tabular-nums">
                            <div className="text-sm font-semibold text-[#F5F0E8]">
                              {mod.performanceScore}
                              <span className="text-[11px] font-normal text-[#84786B]">/100</span>
                            </div>
                            <div className="mt-1">
                              <AttendanceBar percent={mod.performanceScore} />
                            </div>
                          </td>
                          <td className="py-3 text-end align-middle">
                            <div className="inline-flex items-center gap-1.5">
                              <button type="button" onClick={() => openProfile(mod)} className={btnSecondary}>
                                <User className="w-3.5 h-3.5 text-[#E5BC92]" />
                                <span>{isAr ? 'البروفايل' : 'Profile'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleExportSingle(mod.id, 'csv')}
                                className={btnSecondary}
                                title={isAr ? 'تصدير إحصائيات هذا المشرف CSV' : 'Export this moderator stats (CSV)'}
                              >
                                <Download className="w-3.5 h-3.5 text-[#34D399]" />
                              </button>
                              {canManage && (
                                <button
                                  type="button"
                                  onClick={() => handleDelete(mod)}
                                  className={btnDanger}
                                  title={t.delete}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </SectionPanel>
        </>
      ) : (

        <SectionPanel
          title={isAr ? 'أرشيف البثوث وكشوفات الحضور' : 'Broadcast Sessions & Attendance Sheets'}
          subtitle={
            isAr
              ? 'اضغط على أي بث لاستعراض كشف الحضور والغياب الكامل وتفاصيل مدة تواجد كل مشرف.'
              : 'Click any broadcast session to inspect the full present/absent attendance sheet.'
          }
        >
          {loading ? (
            <LoadingBlock label={t.loading} />
          ) : streamSessions.length === 0 ? (
            <EmptyState
              title={isAr ? 'لا توجد جلسات بث مسجلة بعد' : 'No broadcast sessions recorded yet'}
              description={
                isAr
                  ? 'سيتم إنشاء سجل تلقائياً عند بدء البث المباشر على كيك، أو يمكنك بدء جلسة يدوياً من الشريط العلوي.'
                  : 'Sessions are created automatically when Kick goes live, or manually from the banner above.'
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-[#2B241D] text-[#A89C8E]">
                    <th className="py-2.5 pe-3 text-start font-medium">{t.status}</th>
                    <th className="py-2.5 pe-3 text-start font-medium">{isAr ? 'عنوان البث' : 'Broadcast'}</th>
                    <th className="py-2.5 pe-3 text-start font-medium">{isAr ? 'التوقيت' : 'Schedule'}</th>
                    <th className="py-2.5 pe-3 text-end font-medium">{isAr ? 'مدة البث' : 'Duration'}</th>
                    <th className="py-2.5 pe-3 text-end font-medium">{isAr ? 'المشرفون الحاضرون' : 'Mods Present'}</th>
                    <th className="py-2.5 pe-3 text-end font-medium">{isAr ? 'رسائل / إجراءات' : 'Msgs / Acts'}</th>
                    <th className="py-2.5 text-end font-medium">{t.actions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#221D18]">
                  {streamSessions.map((sess) => (
                    <tr key={sess.id} className="hover:bg-[#1B1714]/60 transition-colors">
                      <td className="py-3 pe-3 align-middle">
                        {sess.status === 'LIVE' ? (
                          <StatusText tone="positive" label={isAr ? 'مباشر' : 'LIVE'} />
                        ) : (
                          <StatusText tone="neutral" label={isAr ? 'منتهي' : 'ENDED'} />
                        )}
                      </td>
                      <td className="py-3 pe-3 align-middle">
                        <div className="font-medium text-[#F5F0E8] truncate max-w-[260px]">
                          {sess.streamTitle || (isAr ? `بث #${sess.id}` : `Stream #${sess.id}`)}
                        </div>
                        <div className="text-[11px] text-[#84786B]">
                          {sess.categoryName || '—'} · {sess.source}
                        </div>
                      </td>
                      <td className="py-3 pe-3 align-middle font-mono tabular-nums text-[#A89C8E]">
                        <div>{formatDateTime(sess.startedAt)}</div>
                        {sess.endedAt && (
                          <div className="text-[11px] text-[#84786B]">
                            {isAr ? 'انتهى:' : 'Ended:'} {formatDateTime(sess.endedAt)}
                          </div>
                        )}
                      </td>
                      <td className="py-3 pe-3 text-end align-middle font-mono tabular-nums text-[#F5F0E8]">
                        {formatDurationMinutes(sess.durationMinutes, isAr)}
                      </td>
                      <td className="py-3 pe-3 text-end align-middle font-mono tabular-nums text-[#D4A373] font-medium">
                        {sess.attendedModeratorsCount}
                      </td>
                      <td className="py-3 pe-3 text-end align-middle font-mono tabular-nums text-[#A89C8E]">
                        {sess.totalMessages} / {sess.totalModActions}
                      </td>
                      <td className="py-3 text-end align-middle">
                        <button
                          type="button"
                          onClick={() => openSessionReport(sess.id)}
                          className={btnSecondary}
                        >
                          <UserCheck className="w-3.5 h-3.5" />
                          <span>{isAr ? 'كشف الحضور' : 'Attendance Sheet'}</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionPanel>
      )}

      <Modal open={addOpen} title={t.mods.addModBtn} onClose={() => setAddOpen(false)}>
        <form onSubmit={handleAdd} className="space-y-4">
          <div>
            <label className="block text-xs text-[#A89C8E] mb-1.5">{t.mods.username}</label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className={`${inputBase} flex-1`}
                placeholder="mod_username"
              />
              <button
                type="button"
                disabled={lookingUp || !username.trim()}
                onClick={handleLookupMod}
                className={btnSecondary}
              >
                <Search className="w-3.5 h-3.5" />
                <span>{lookingUp ? '...' : isAr ? 'جلب ID' : 'Lookup'}</span>
              </button>
            </div>
          </div>
          <div>
            <label className="block text-xs text-[#A89C8E] mb-1.5">
              {t.mods.kickUserId}{' '}
              <span className="text-[#84786B]">({isAr ? 'اختياري — يُجلب تلقائياً من الاسم' : 'optional — auto'})</span>
            </label>
            <input
              type="text"
              value={kickUserId}
              onChange={(e) => setKickUserId(e.target.value)}
              className={inputBase}
              placeholder={isAr ? 'يُجلب تلقائياً عند الحفظ' : 'Auto-resolved from username'}
            />
          </div>
          <div>
            <label className="block text-xs text-[#A89C8E] mb-1.5">{t.mods.notes}</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className={inputBase}
              placeholder={t.optional}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setAddOpen(false)} className={btnSecondary}>
              {t.cancel}
            </button>
            <button type="submit" disabled={saving} className={btnPrimary}>
              {saving ? t.loading : t.save}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(selectedMod)}
        title={
          selectedMod
            ? `${isAr ? 'بروفايل المشرف' : 'Moderator Profile'} — ${selectedMod.displayName || selectedMod.username}`
            : t.mods.historyTitle
        }
        onClose={() => setSelectedMod(null)}
        maxWidth="max-w-5xl"
      >
        {selectedMod && (
          <div className="space-y-6">

            <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#2B241D]">
              <div className="flex items-center gap-3.5 min-w-0">
                <AvatarBadge username={selectedMod.username} avatarUrl={selectedMod.avatarUrl} />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="text-base font-semibold text-[#F5F0E8] truncate">
                      {selectedMod.displayName || selectedMod.username}
                    </span>
                    <span className="text-xs font-mono text-[#9A8F83]">@{selectedMod.username}</span>
                    <span className="text-[#4A3F35]" aria-hidden="true">·</span>
                    {renderRank(selectedMod.rank)}
                    <span className="text-[#4A3F35]" aria-hidden="true">·</span>
                    {renderStatus(selectedMod.status)}
                  </div>
                  <div className="mt-1 text-xs font-mono tabular-nums text-[#84786B] truncate">
                    ID {selectedMod.kickUserId}
                    {selectedMod.lastActivityAt
                      ? ` · ${isAr ? 'آخر نشاط' : 'Last active'} ${formatDateTime(selectedMod.lastActivityAt)}`
                      : ''}
                    {selectedMod.notes ? ` · ${selectedMod.notes}` : ''}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleExportSingle(selectedMod.id, 'csv')}
                  className={`${btnPrimary} whitespace-nowrap`}
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>{isAr ? 'تصدير إحصائياته CSV' : 'Export Mod CSV'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExportSingle(selectedMod.id, 'json')}
                  className={`${btnSecondary} whitespace-nowrap`}
                >
                  <FileJson className="w-3.5 h-3.5 text-[#E5BC92]" />
                  <span>JSON</span>
                </button>
              </div>
            </div>

            <div className="rounded-xl bg-[#110F0D] border border-[#2B241D] overflow-hidden">
              <div className="grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-[#221D18] rtl:sm:divide-x-reverse">
                <div className="p-4">
                  <div className="text-xs text-[#9A8F83]">{isAr ? 'ساعات النشاط الكلية' : 'Total Active Hours'}</div>
                  <div className="mt-1.5 text-xl font-mono font-semibold text-[#34D399] tabular-nums">
                    {selectedMod.totalAttendedHours.toFixed(1)}
                    <span className="text-xs font-normal text-[#9A8F83] ms-1">{isAr ? 'ساعة' : 'hrs'}</span>
                  </div>
                  <div className="mt-0.5 text-[11px] font-mono tabular-nums text-[#84786B]">
                    {formatDurationMinutes(selectedMod.totalAttendedMinutes, isAr)}
                  </div>
                </div>
                <div className="p-4">
                  <div className="text-xs text-[#9A8F83]">{isAr ? 'إجمالي إجراءات الإشراف' : 'Total Mod Actions'}</div>
                  <div className="mt-1.5 text-xl font-mono font-semibold text-[#F5F0E8] tabular-nums">
                    {selectedMod.moderationActionCount.toLocaleString()}
                  </div>
                  <div className="mt-0.5 text-[11px] font-mono tabular-nums text-[#84786B]">
                    {selectedMod.lifetimeTimeoutsCount} {isAr ? 'تايم' : 'TO'} · {selectedMod.lifetimeBansCount}{' '}
                    {isAr ? 'بان' : 'Ban'}
                  </div>
                </div>
                <div className="p-4">
                  <div className="text-xs text-[#9A8F83]">{isAr ? 'البثوث التي حضرها' : 'Streams Attended'}</div>
                  <div className="mt-1.5 text-xl font-mono font-semibold text-[#F5F0E8] tabular-nums">
                    {selectedMod.streamsAttendedCount}
                    <span className="text-sm font-normal text-[#84786B]">/{selectedMod.totalStreamsCount}</span>
                  </div>
                  <div className="mt-0.5 text-[11px] font-mono tabular-nums text-[#D4A373]">
                    {isAr ? 'متوسط الحضور' : 'Avg attendance'} {selectedMod.avgAttendancePercent}%
                  </div>
                </div>
                <div className="p-4">
                  <div className="text-xs text-[#9A8F83]">{isAr ? 'رسائل الشات' : 'Chat Messages'}</div>
                  <div className="mt-1.5 text-xl font-mono font-semibold text-[#F5F0E8] tabular-nums">
                    {selectedMod.chatMessageCount.toLocaleString()}
                  </div>
                  <div className="mt-0.5 text-[11px] font-mono tabular-nums text-[#84786B]">
                    {isAr ? 'مسجلة خلال البثوث' : 'Logged on live streams'}
                  </div>
                </div>
                <div className="p-4 col-span-2 sm:col-span-1">
                  <div className="text-xs text-[#9A8F83]">{isAr ? 'تقييم الأداء والترتيب' : 'Performance & Rank'}</div>
                  <div className="mt-1.5 text-xl font-mono font-semibold text-[#E5BC92] tabular-nums">
                    {selectedMod.performanceScore}
                    <span className="text-xs font-normal text-[#84786B]">/100</span>
                  </div>
                  <div className="mt-0.5 text-[11px] font-mono tabular-nums text-[#84786B]">
                    {isAr ? `المركز #${selectedMod.rank}` : `Rank #${selectedMod.rank}`}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-t border-[#221D18] bg-[#14120F] text-xs font-mono tabular-nums">
                <span className="text-[#9A8F83]">
                  {isAr ? 'تفصيل الإجراءات التاريخية:' : 'Historical action breakdown:'}
                </span>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span className="text-[#FBBF24]">
                    {isAr ? 'تايم أوت' : 'Timeouts'}: <strong>{selectedMod.lifetimeTimeoutsCount}</strong>
                  </span>
                  <span className="text-[#4A3F35]" aria-hidden="true">·</span>
                  <span className="text-[#F87171]">
                    {isAr ? 'بان' : 'Bans'}: <strong>{selectedMod.lifetimeBansCount}</strong>
                  </span>
                  <span className="text-[#4A3F35]" aria-hidden="true">·</span>
                  <span className="text-[#E5BC92]">
                    {isAr ? 'حذف رسائل' : 'Deletes'}: <strong>{selectedMod.lifetimeDeletesCount}</strong>
                  </span>
                  <span className="text-[#4A3F35]" aria-hidden="true">·</span>
                  <span className="text-[#34D399]">
                    {isAr ? 'فك حظر' : 'Unbans'}: <strong>{selectedMod.lifetimeUnbansCount}</strong>
                  </span>
                </div>
              </div>
            </div>

            <div className="rounded-xl bg-[#110F0D] border border-[#2B241D] p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h4 className="text-sm font-semibold text-[#F5F0E8]">
                    {profileChartMode === 'daily'
                      ? isAr
                        ? 'منحنى نشاط المشرف عبر الزمن'
                        : 'Moderator Activity Over Time'
                      : isAr
                        ? 'ساعات الحضور والإجراءات حسب كل بث'
                        : 'Active Hours & Actions by Stream'}
                  </h4>
                  <p className="mt-0.5 text-xs text-[#9A8F83] font-mono tabular-nums">
                    {profileChartMode === 'daily'
                      ? isAr
                        ? `آخر ${profileDays} يوم · ${profileDailyTotals.moderationActions} إجراء إشرافي · ${profileDailyTotals.chatMessages} رسالة · ${profileDailyTotals.activeHours.toFixed(1)} ساعة حضور`
                        : `Last ${profileDays} days · ${profileDailyTotals.moderationActions} mod actions · ${profileDailyTotals.chatMessages} messages · ${profileDailyTotals.activeHours.toFixed(1)} active hrs`
                      : isAr
                        ? `آخر ${profileStreamChartData.length} بثوث مسجلة لهذا المشرف`
                        : `Last ${profileStreamChartData.length} recorded streams for this moderator`}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">

                  <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#090807] border border-[#2B241D]">
                    <button
                      type="button"
                      onClick={() => setProfileChartMode('daily')}
                      className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        profileChartMode === 'daily'
                          ? 'bg-[#D4A373]/15 text-[#D4A373]'
                          : 'text-[#A89C8E] hover:text-[#F5F0E8]'
                      }`}
                    >
                      {isAr ? 'يومي' : 'Daily Trend'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setProfileChartMode('streams')}
                      className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        profileChartMode === 'streams'
                          ? 'bg-[#D4A373]/15 text-[#D4A373]'
                          : 'text-[#A89C8E] hover:text-[#F5F0E8]'
                      }`}
                    >
                      {isAr ? 'حسب البث' : 'By Stream'}
                    </button>
                  </div>

                  {profileChartMode === 'daily' && (
                    <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#090807] border border-[#2B241D] font-mono">
                      {([7, 14, 30] as const).map((d) => (
                        <button
                          key={d}
                          type="button"
                          onClick={() => handleProfileDaysChange(d)}
                          className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                            profileDays === d
                              ? 'bg-[#D4A373] text-[#0E0D0B] font-semibold'
                              : 'text-[#A89C8E] hover:text-[#F5F0E8]'
                          }`}
                        >
                          {d}{isAr ? 'ي' : 'D'}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-[11px] font-mono text-[#A89C8E]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#D4A373]" />
                  <span>{isAr ? 'إجراءات الإشراف (بان/تايم/حذف)' : 'Moderation Actions'}</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#60A5FA]/70" />
                  <span>{isAr ? 'رسائل الشات' : 'Chat Messages'}</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-0.5 bg-[#34D399]" />
                  <span>{isAr ? 'ساعات النشاط (س)' : 'Active Hours (h)'}</span>
                </span>
              </div>

              {historyLoading ? (
                <div className="h-[240px] flex items-center justify-center">
                  <LoadingBlock label={t.loading} />
                </div>
              ) : profileChartMode === 'daily' ? (
                !profileDailyTotals.hasAny ? (
                  <div className="h-[220px] flex items-center justify-center rounded-lg border border-dashed border-[#2B241D] bg-[#0D0B09]">
                    <EmptyState
                      title={
                        isAr
                          ? `لا يوجد نشاط مسجل خلال آخر ${profileDays} يوم`
                          : `No activity recorded in the last ${profileDays} days`
                      }
                      description={
                        isAr
                          ? 'سيظهر هنا منحنى الإجراءات وساعات الحضور تلقائياً بمجرد تفاعل المشرف أثناء البث المباشر.'
                          : 'Moderation actions, chat participation, and active hours will plot here once observed on live streams.'
                      }
                    />
                  </div>
                ) : (
                  <div className="h-[240px] w-full" dir="ltr">
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart data={profileActivitySeries} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                        <defs>
                          <linearGradient id="modProfileChatGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#60A5FA" stopOpacity={0.32} />
                            <stop offset="95%" stopColor="#60A5FA" stopOpacity={0.02} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="#241F1A" vertical={false} />
                        <XAxis
                          dataKey="label"
                          stroke="#7A7065"
                          tick={{ fill: '#9A8F83', fontSize: 11 }}
                          tickLine={false}
                          axisLine={{ stroke: '#2B241D' }}
                        />
                        <YAxis
                          yAxisId="count"
                          allowDecimals={false}
                          stroke="#7A7065"
                          tick={{ fill: '#9A8F83', fontSize: 11 }}
                          tickLine={false}
                          axisLine={false}
                        />
                        <YAxis
                          yAxisId="hours"
                          orientation="right"
                          stroke="#34D399"
                          tick={{ fill: '#34D399', fontSize: 11 }}
                          tickLine={false}
                          axisLine={false}
                          unit="h"
                        />
                        <Tooltip
                          content={({ active, payload }) => {
                            if (!active || !payload?.length) return null;
                            const pt = payload[0]?.payload as ModeratorActivitySeriesPoint | undefined;
                            if (!pt) return null;
                            return (
                              <div className="rounded-lg bg-[#161310] border border-[#3A3128] px-3 py-2.5 text-xs font-mono tabular-nums shadow-lg space-y-1">
                                <div className="text-[#F5F0E8] font-semibold border-b border-[#2B241D] pb-1">
                                  {pt.date}
                                </div>
                                <div className="flex items-center justify-between gap-4 text-[#D4A373]">
                                  <span>{isAr ? 'إجراءات الإشراف' : 'Mod Actions'}</span>
                                  <span className="font-semibold">{pt.moderationActions}</span>
                                </div>
                                <div className="flex items-center justify-between gap-4 text-[#93C5FD]">
                                  <span>{isAr ? 'رسائل الشات' : 'Chat Messages'}</span>
                                  <span className="font-semibold">{pt.chatMessages}</span>
                                </div>
                                <div className="flex items-center justify-between gap-4 text-[#34D399]">
                                  <span>{isAr ? 'ساعات النشاط' : 'Active Hours'}</span>
                                  <span className="font-semibold">{pt.activeHours.toFixed(2)}h</span>
                                </div>
                                {pt.moderationActions > 0 && (
                                  <div className="pt-1 border-t border-[#241F1A] text-[11px] text-[#9A8F83]">
                                    TO {pt.timeouts} · Ban {pt.bans} · Del {pt.deletes} · Unban {pt.unbans}
                                  </div>
                                )}
                              </div>
                            );
                          }}
                        />
                        <Area
                          yAxisId="count"
                          type="monotone"
                          dataKey="chatMessages"
                          stroke="#60A5FA"
                          strokeWidth={1.75}
                          fill="url(#modProfileChatGrad)"
                          isAnimationActive={false}
                        />
                        <Bar
                          yAxisId="count"
                          dataKey="moderationActions"
                          fill="#D4A373"
                          radius={[3, 3, 0, 0]}
                          maxBarSize={22}
                          isAnimationActive={false}
                        />
                        <Line
                          yAxisId="hours"
                          type="monotone"
                          dataKey="activeHours"
                          stroke="#34D399"
                          strokeWidth={2}
                          dot={{ r: 2.5, fill: '#34D399', strokeWidth: 0 }}
                          activeDot={{ r: 4 }}
                          isAnimationActive={false}
                        />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                )
              ) : profileStreamChartData.length === 0 ? (
                <div className="h-[220px] flex items-center justify-center rounded-lg border border-dashed border-[#2B241D] bg-[#0D0B09]">
                  <EmptyState
                    title={isAr ? 'لا توجد جلسات بث مسجلة بعد' : 'No stream sessions recorded yet'}
                    description={
                      isAr
                        ? 'سيظهر هنا رسم بياني لساعات الحضور والإجراءات في كل بث بعد مشاركة المشرف.'
                        : 'A stream-by-stream graph of active hours and moderation actions will appear here.'
                    }
                  />
                </div>
              ) : (
                <div className="h-[240px] w-full" dir="ltr">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={profileStreamChartData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#241F1A" vertical={false} />
                      <XAxis
                        dataKey="label"
                        stroke="#7A7065"
                        tick={{ fill: '#9A8F83', fontSize: 11 }}
                        tickLine={false}
                        axisLine={{ stroke: '#2B241D' }}
                      />
                      <YAxis
                        yAxisId="count"
                        allowDecimals={false}
                        stroke="#7A7065"
                        tick={{ fill: '#9A8F83', fontSize: 11 }}
                        tickLine={false}
                        axisLine={false}
                      />
                      <YAxis
                        yAxisId="hours"
                        orientation="right"
                        stroke="#34D399"
                        tick={{ fill: '#34D399', fontSize: 11 }}
                        tickLine={false}
                        axisLine={false}
                        unit="h"
                      />
                      <Tooltip
                        content={({ active, payload }) => {
                          if (!active || !payload?.length) return null;
                          const pt = payload[0]?.payload as (typeof profileStreamChartData)[number] | undefined;
                          if (!pt) return null;
                          return (
                            <div className="rounded-lg bg-[#161310] border border-[#3A3128] px-3 py-2.5 text-xs font-mono tabular-nums shadow-lg space-y-1 max-w-[240px]">
                              <div className="text-[#F5F0E8] font-semibold truncate border-b border-[#2B241D] pb-1">
                                {pt.title}
                              </div>
                              <div className="flex items-center justify-between gap-4 text-[#34D399]">
                                <span>{isAr ? 'ساعات الحضور' : 'Active Hours'}</span>
                                <span className="font-semibold">
                                  {pt.activeHours.toFixed(2)}h ({pt.attendancePercent}%)
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-4 text-[#D4A373]">
                                <span>{isAr ? 'إجراءات الإشراف' : 'Mod Actions'}</span>
                                <span className="font-semibold">{pt.moderationActions}</span>
                              </div>
                              <div className="flex items-center justify-between gap-4 text-[#93C5FD]">
                                <span>{isAr ? 'رسائل الشات' : 'Chat Messages'}</span>
                                <span className="font-semibold">{pt.chatMessages}</span>
                              </div>
                            </div>
                          );
                        }}
                      />
                      <Bar
                        yAxisId="count"
                        dataKey="moderationActions"
                        fill="#D4A373"
                        radius={[3, 3, 0, 0]}
                        maxBarSize={24}
                        isAnimationActive={false}
                      />
                      <Line
                        yAxisId="hours"
                        type="monotone"
                        dataKey="activeHours"
                        stroke="#34D399"
                        strokeWidth={2}
                        dot={{ r: 3, fill: '#34D399', strokeWidth: 0 }}
                        isAnimationActive={false}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="rounded-xl bg-[#110F0D] border border-[#2B241D] p-4 sm:p-5 space-y-4">
              {(() => {
                const dayLabels = isAr
                  ? ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت']
                  : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
                const fmtHourRange = (h: number) =>
                  `${String(h).padStart(2, '0')}:00–${String((h + 1) % 24).padStart(2, '0')}:00`;
                const getCellIntensityClass = (val: number, maxVal: number, isPeak: boolean) => {
                  if (val <= 0 || maxVal <= 0) {
                    return 'bg-[#181512] border-[#231E19] hover:border-[#4A3F35]';
                  }
                  const ratio = val / maxVal;
                  const peakRing = isPeak ? ' ring-1 ring-[#F5D6B3]/80' : '';
                  if (ratio <= 0.25) return `bg-[#3B2C1D] border-[#4E3A26] hover:border-[#D4A373]${peakRing}`;
                  if (ratio <= 0.5) return `bg-[#6F4E2E] border-[#876039] hover:border-[#E5BC92]${peakRing}`;
                  if (ratio <= 0.75) return `bg-[#A97848] border-[#C28D59] hover:border-[#F5D6B3]${peakRing}`;
                  return `bg-[#D4A373] border-[#E5BC92] hover:border-[#FAF6F0]${peakRing}`;
                };

                return (
                  <>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h4 className="text-sm font-semibold text-[#F5F0E8]">
                          {isAr ? 'خريطة حرارة التغطية الأسبوعية (أوقات الذروة)' : 'Weekly Activity & Coverage Heatmap'}
                        </h4>
                        <p className="mt-0.5 text-xs text-[#9A8F83] font-mono tabular-nums">
                          {localizedHeatmap.peakDay != null && localizedHeatmap.peakHour != null
                            ? isAr
                              ? `أعلى تغطية: ${dayLabels[localizedHeatmap.peakDay]} ${fmtHourRange(localizedHeatmap.peakHour)} (${localizedHeatmap.maxVal} نشاط) · ${localizedHeatmap.activeSlots} ساعة نشطة خلال ${profileDays} يوم`
                              : `Peak coverage: ${dayLabels[localizedHeatmap.peakDay]} ${fmtHourRange(localizedHeatmap.peakHour)} (${localizedHeatmap.maxVal} events) · ${localizedHeatmap.activeSlots} active slots (${profileDays}d)`
                            : isAr
                              ? `توزيع نشاط المشرف على مدار أيام الأسبوع والساعات (آخر ${profileDays} يوم)`
                              : `Hourly activity distribution across the week (last ${profileDays} days · local time)`}
                        </p>
                      </div>

                      <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#090807] border border-[#2B241D]">
                        {(
                          [
                            { id: 'all', ar: 'الكل', en: 'All' },
                            { id: 'actions', ar: 'الإجراءات', en: 'Mod Actions' },
                            { id: 'chat', ar: 'الشات', en: 'Chat' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setProfileHeatmapMetric(opt.id)}
                            className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                              profileHeatmapMetric === opt.id
                                ? 'bg-[#D4A373]/15 text-[#D4A373]'
                                : 'text-[#A89C8E] hover:text-[#F5F0E8]'
                            }`}
                          >
                            {isAr ? opt.ar : opt.en}
                          </button>
                        ))}
                      </div>
                    </div>

                    {historyLoading ? (
                      <div className="h-[168px] flex items-center justify-center">
                        <LoadingBlock label={t.loading} />
                      </div>
                    ) : localizedHeatmap.maxVal === 0 ? (
                      <div className="h-[140px] flex items-center justify-center rounded-lg border border-dashed border-[#2B241D] bg-[#0D0B09]">
                        <EmptyState
                          title={
                            isAr
                              ? `لا توجد بيانات تغطية أسبوعية خلال آخر ${profileDays} يوم`
                              : `No weekly coverage data in the last ${profileDays} days`
                          }
                          description={
                            isAr
                              ? 'ستمتلئ خريطة الحرارة تلقائياً لتحديد أوقات ذروة تواجد المشرف خلال الأسبوع.'
                              : 'This heatmap populates automatically to highlight peak moderation coverage hours.'
                          }
                        />
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <div className="overflow-x-auto pb-1">
                          <div className="min-w-[620px] space-y-1.5" dir="ltr">

                            <div className="grid grid-cols-[54px_repeat(24,minmax(0,1fr))] gap-1 items-center text-[10px] font-mono tabular-nums text-[#7A7065]">
                              <div />
                              {Array.from({ length: 24 }, (_, h) => (
                                <div key={h} className="text-center">
                                  {h % 3 === 0 || h === 23 ? String(h).padStart(2, '0') : ''}
                                </div>
                              ))}
                            </div>

                            {localizedHeatmap.grid.map((hours, dayIdx) => (
                              <div
                                key={dayIdx}
                                className="grid grid-cols-[54px_repeat(24,minmax(0,1fr))] gap-1 items-center"
                              >
                                <div className="text-[11px] font-medium text-[#A89C8E] pe-1.5 text-end truncate">
                                  {dayLabels[dayIdx]}
                                </div>
                                {hours.map((slot, hourIdx) => {
                                  const val =
                                    profileHeatmapMetric === 'actions'
                                      ? slot.moderationActions
                                      : profileHeatmapMetric === 'chat'
                                        ? slot.chatMessages
                                        : slot.totalEvents;
                                  const isPeak =
                                    localizedHeatmap.peakDay === dayIdx &&
                                    localizedHeatmap.peakHour === hourIdx &&
                                    val > 0;
                                  return (
                                    <button
                                      key={hourIdx}
                                      type="button"
                                      onMouseEnter={() =>
                                        setHoveredHeatCell({
                                          dayOfWeek: dayIdx,
                                          hour: hourIdx,
                                          ...slot,
                                        })
                                      }
                                      onFocus={() =>
                                        setHoveredHeatCell({
                                          dayOfWeek: dayIdx,
                                          hour: hourIdx,
                                          ...slot,
                                        })
                                      }
                                      onMouseLeave={() => setHoveredHeatCell(null)}
                                      aria-label={`${dayLabels[dayIdx]} ${fmtHourRange(hourIdx)}: ${val}`}
                                      className={`h-5 w-full rounded-[3px] border transition-colors cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-[#D4A373] ${getCellIntensityClass(
                                        val,
                                        localizedHeatmap.maxVal,
                                        isPeak
                                      )}`}
                                    />
                                  );
                                })}
                              </div>
                            ))}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#221D18] text-xs font-mono tabular-nums">
                          <div className="text-[#A89C8E]">
                            {hoveredHeatCell ? (
                              <span>
                                <strong className="text-[#F5F0E8]">{dayLabels[hoveredHeatCell.dayOfWeek]}</strong>{' '}
                                {fmtHourRange(hoveredHeatCell.hour)}
                                <span className="mx-2 text-[#4A3F35]" aria-hidden="true">·</span>
                                <span className="text-[#D4A373]">
                                  {hoveredHeatCell.moderationActions} {isAr ? 'إجراء' : 'actions'}
                                </span>
                                <span className="mx-1.5 text-[#4A3F35]" aria-hidden="true">·</span>
                                <span className="text-[#93C5FD]">
                                  {hoveredHeatCell.chatMessages} {isAr ? 'رسالة' : 'chat'}
                                </span>
                                <span className="mx-1.5 text-[#4A3F35]" aria-hidden="true">·</span>
                                <span className="text-[#F5F0E8]">
                                  {hoveredHeatCell.totalEvents} {isAr ? 'إجمالي' : 'total'}
                                </span>
                              </span>
                            ) : (
                              <span>
                                {isAr
                                  ? 'مرّر المؤشر على أي خانة لعرض تفاصيل التغطية لتلك الساعة.'
                                  : 'Hover or focus any cell to inspect exact hourly coverage counts.'}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5 text-[11px] text-[#84786B]">
                            <span>{isAr ? 'أقل' : 'Less'}</span>
                            <span className="w-3 h-3 rounded-[2px] bg-[#181512] border border-[#231E19]" />
                            <span className="w-3 h-3 rounded-[2px] bg-[#3B2C1D] border border-[#4E3A26]" />
                            <span className="w-3 h-3 rounded-[2px] bg-[#6F4E2E] border border-[#876039]" />
                            <span className="w-3 h-3 rounded-[2px] bg-[#A97848] border border-[#C28D59]" />
                            <span className="w-3 h-3 rounded-[2px] bg-[#D4A373] border border-[#E5BC92]" />
                            <span>{isAr ? 'أكثر' : 'More'}</span>
                          </div>
                        </div>
                      </div>
                    )}
                  </>
                );
              })()}
            </div>

            {selectedMod.latestStreamScope !== 'NONE' && (
              <div className="rounded-xl bg-[#161310] border border-[#2B241D] overflow-hidden text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[#221D18]">
                  <div className="flex items-center gap-2 min-w-0">
                    {selectedMod.latestStreamScope === 'LIVE' && (
                      <span className="w-2 h-2 rounded-full bg-[#34D399] shrink-0" />
                    )}
                    <span className="font-semibold text-[#FAF6F0]">
                      {selectedMod.latestStreamScope === 'LIVE'
                        ? isAr
                          ? 'أداء المشرف في البث المباشر الحالي'
                          : 'Current Live Stream Performance'
                        : isAr
                          ? 'أداء المشرف في آخر بث مكتمل'
                          : 'Last Completed Stream Performance'}
                    </span>
                    {selectedMod.latestStreamTitle && (
                      <span className="text-[#A89C8E] truncate">— {selectedMod.latestStreamTitle}</span>
                    )}
                  </div>
                  <span className="font-mono tabular-nums text-[#D4A373] shrink-0">
                    {selectedMod.latestStreamAttended
                      ? `${formatDurationMinutes(selectedMod.latestStreamAttendedMinutes, isAr)} (${selectedMod.latestStreamAttendancePercent}%)`
                      : isAr
                        ? 'غائب'
                        : 'Absent'}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-[#221D18] rtl:sm:divide-x-reverse font-mono tabular-nums">
                  <div className="px-3 py-2.5 text-center">
                    <div className="text-[11px] text-[#84786B]">{isAr ? 'رسائل' : 'Msgs'}</div>
                    <div className="mt-0.5 text-sm font-semibold text-[#FAF6F0]">{selectedMod.latestStreamMessages}</div>
                  </div>
                  <div className="px-3 py-2.5 text-center">
                    <div className="text-[11px] text-[#84786B]">{isAr ? 'تايم أوت' : 'Timeouts'}</div>
                    <div className="mt-0.5 text-sm font-semibold text-[#FBBF24]">{selectedMod.latestStreamTimeouts}</div>
                  </div>
                  <div className="px-3 py-2.5 text-center">
                    <div className="text-[11px] text-[#84786B]">{isAr ? 'بان' : 'Bans'}</div>
                    <div className="mt-0.5 text-sm font-semibold text-[#F87171]">{selectedMod.latestStreamBans}</div>
                  </div>
                  <div className="px-3 py-2.5 text-center">
                    <div className="text-[11px] text-[#84786B]">{isAr ? 'حذف' : 'Deletes'}</div>
                    <div className="mt-0.5 text-sm font-semibold text-[#E5BC92]">{selectedMod.latestStreamDeletes}</div>
                  </div>
                  <div className="px-3 py-2.5 text-center col-span-2 sm:col-span-1">
                    <div className="text-[11px] text-[#84786B]">{isAr ? 'فك حظر' : 'Unbans'}</div>
                    <div className="mt-0.5 text-sm font-semibold text-[#34D399]">{selectedMod.latestStreamUnbans}</div>
                  </div>
                </div>
              </div>
            )}

            <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#090807] border border-[#2B241D]">
              <button
                type="button"
                onClick={() => setProfileTab('attendance')}
                className={`px-3 py-1.5 rounded text-xs font-medium transition-colors cursor-pointer ${
                  profileTab === 'attendance'
                    ? 'bg-[#D4A373]/15 text-[#D4A373]'
                    : 'text-[#A89C8E] hover:text-[#F5F0E8]'
                }`}
              >
                {isAr ? 'سجل حضور البثوث' : 'Stream Attendance'} ({modAttendanceHistory.length})
              </button>
              <button
                type="button"
                onClick={() => setProfileTab('actions')}
                className={`px-3 py-1.5 rounded text-xs font-medium transition-colors cursor-pointer ${
                  profileTab === 'actions'
                    ? 'bg-[#D4A373]/15 text-[#D4A373]'
                    : 'text-[#A89C8E] hover:text-[#F5F0E8]'
                }`}
              >
                {isAr ? 'سجل العقوبات (تايم / بان / حذف)' : 'Moderation Actions'} ({recentModActions.length})
              </button>
              <button
                type="button"
                onClick={() => setProfileTab('timeline')}
                className={`px-3 py-1.5 rounded text-xs font-medium transition-colors cursor-pointer ${
                  profileTab === 'timeline'
                    ? 'bg-[#D4A373]/15 text-[#D4A373]'
                    : 'text-[#A89C8E] hover:text-[#F5F0E8]'
                }`}
              >
                {isAr ? 'الخط الزمني للنشاط' : 'Activity Timeline'} ({history.length})
              </button>
            </div>

            {historyLoading ? (
              <LoadingBlock label={t.loading} />
            ) : profileTab === 'attendance' ? (
              modAttendanceHistory.length === 0 ? (
                <EmptyState
                  title={isAr ? 'لا يوجد سجل حضور في البثوث بعد' : 'No stream attendance recorded yet'}
                />
              ) : (
                <div className="divide-y divide-[#221D18]">
                  {modAttendanceHistory.map((entry) => (
                    <div key={entry.streamSessionId} className="py-3 first:pt-0 last:pb-0 text-xs space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-medium text-[#F5F0E8]">
                          {entry.streamTitle || (isAr ? `بث #${entry.streamSessionId}` : `Stream #${entry.streamSessionId}`)}
                          {entry.status === 'LIVE' && (
                            <span className="ms-2 text-[#22C55E] font-mono">({isAr ? 'مباشر' : 'LIVE'})</span>
                          )}
                        </div>
                        <span className="font-mono tabular-nums text-[#A89C8E]">
                          {formatDateTime(entry.startedAt)}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 font-mono tabular-nums">
                        <span className="text-[#A89C8E]">
                          {isAr ? 'حضر' : 'Attended'} {formatDurationMinutes(entry.attendedMinutes, isAr)} /{' '}
                          {formatDurationMinutes(entry.streamDurationMinutes, isAr)} ({entry.attendancePercent}%)
                        </span>
                        <span className="text-[#84786B]">
                          {isAr ? 'دخول' : 'In'} {formatShortTime(entry.firstSeenAt)} · {isAr ? 'آخر ظهور' : 'Last'}{' '}
                          {formatShortTime(entry.lastSeenAt)} · {entry.messagesCount} {isAr ? 'رسالة' : 'msg'} ·{' '}
                          {entry.timeoutsCount} {isAr ? 'تايم' : 'TO'} · {entry.bansCount} {isAr ? 'بان' : 'ban'} ·{' '}
                          {entry.deletesCount} {isAr ? 'حذف' : 'del'}
                        </span>
                      </div>
                      <AttendanceBar percent={entry.attendancePercent} />
                    </div>
                  ))}
                </div>
              )
            ) : profileTab === 'actions' ? (
              recentModActions.length === 0 ? (
                <EmptyState
                  title={isAr ? 'لا توجد عقوبات إشرافية مسجلة لهذا المشرف بعد' : 'No moderation actions recorded for this moderator yet'}
                />
              ) : (
                <div className="divide-y divide-[#221D18]">
                  {recentModActions.map((act) => (
                    <div key={act.id} className="py-3 first:pt-0 last:pb-0 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <ActionTypeLabel
                            actionType={act.actionType}
                            durationMinutes={act.durationMinutes}
                            isAr={isAr}
                          />
                          {act.targetUsername && (
                            <span className="text-[#FAF6F0] font-medium">
                              → @{act.targetUsername}
                            </span>
                          )}
                        </div>
                        <span className="font-mono tabular-nums text-[#A89C8E]">
                          {formatDateTime(act.occurredAt)}
                        </span>
                      </div>
                      {act.reason && (
                        <p className="mt-1 text-[#A89C8E] break-words">
                          {isAr ? 'السبب:' : 'Reason:'} {act.reason}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )
            ) : history.length === 0 ? (
              <EmptyState title={t.mods.noHistory} />
            ) : (
              <div className="divide-y divide-[#221D18]">
                {history.map((item) => (
                  <div key={item.id} className="py-3 first:pt-0 last:pb-0 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <ActionTypeLabel actionType={item.activity_type} isAr={isAr} />
                      <span className="font-mono tabular-nums text-[#A89C8E]">
                        {formatDateTime(item.occurred_at)}
                      </span>
                    </div>
                    <p className="mt-1.5 text-[#F5F0E8] break-words">{item.summary}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Modal>

      <Modal
        open={reportModalOpen}
        title={
          sessionReport
            ? `${isAr ? 'كشف حضور البث' : 'Stream Attendance Sheet'} — ${
                sessionReport.session.streamTitle || `#${sessionReport.session.id}`
              }`
            : isAr
              ? 'كشف حضور البث'
              : 'Stream Attendance Sheet'
        }
        onClose={() => setReportModalOpen(false)}
        maxWidth="max-w-4xl"
      >
        {reportLoading ? (
          <LoadingBlock label={t.loading} />
        ) : !sessionReport ? (
          <EmptyState title={t.noData} />
        ) : (
          <div className="space-y-4">

            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#2B241D] text-xs font-mono tabular-nums">
              <div className="text-[#A89C8E]">
                {isAr ? 'مدة البث:' : 'Stream Duration:'}{' '}
                <span className="text-[#F5F0E8] font-semibold">
                  {formatDurationMinutes(sessionReport.session.durationMinutes, isAr)}
                </span>
                <span className="mx-2 text-[#4A3F35]">·</span>
                {formatDateTime(sessionReport.session.startedAt)}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-[#22C55E]">
                  {isAr ? 'حاضر:' : 'Present:'} {sessionReport.summary.presentModsCount}
                </span>
                <span className="text-[#F59E0B]">
                  {isAr ? 'غائب:' : 'Absent:'} {sessionReport.summary.absentModsCount}
                </span>
                <span className="text-[#D4A373]">
                  {isAr ? 'متوسط الحضور:' : 'Avg:'} {sessionReport.summary.avgAttendancePercent}%
                </span>
              </div>
            </div>

            {sessionReport.attendees.length === 0 ? (
              <EmptyState title={t.noData} />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[#2B241D] text-[#A89C8E]">
                      <th className="py-2 pe-3 text-start font-medium">{t.mods.username}</th>
                      <th className="py-2 pe-3 text-start font-medium">{t.status}</th>
                      <th className="py-2 pe-3 text-start font-medium">{isAr ? 'دخول / آخر ظهور' : 'First / Last Seen'}</th>
                      <th className="py-2 pe-3 text-start font-medium min-w-[160px]">{isAr ? 'مدة ونسبة الحضور' : 'Attended'}</th>
                      <th className="py-2 pe-3 text-end font-medium">{isAr ? 'رسائل' : 'Msgs'}</th>
                      <th className="py-2 text-end font-medium">{isAr ? 'باند / تايم / حذف' : 'Ban / TO / Del'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#221D18]">
                    {sessionReport.attendees.map((row) => (
                      <tr key={row.moderatorId} className="hover:bg-[#1B1714]/50">
                        <td className="py-2.5 pe-3 align-middle">
                          <div className="flex items-center gap-2">
                            <AvatarBadge username={row.username} avatarUrl={row.avatarUrl} />
                            <span className="font-medium text-[#F5F0E8]">{row.username}</span>
                          </div>
                        </td>
                        <td className="py-2.5 pe-3 align-middle">
                          {row.attended ? (
                            <StatusText tone="positive" label={isAr ? 'حاضر' : 'Present'} />
                          ) : (
                            <StatusText tone="danger" label={isAr ? 'غائب' : 'Absent'} />
                          )}
                        </td>
                        <td className="py-2.5 pe-3 align-middle font-mono tabular-nums text-[#A89C8E]">
                          {row.attended ? `${formatShortTime(row.firstSeenAt)} → ${formatShortTime(row.lastSeenAt)}` : '—'}
                        </td>
                        <td className="py-2.5 pe-3 align-middle">
                          <div className="space-y-1 font-mono tabular-nums">
                            <div className="flex items-center justify-between gap-2">
                              <span className={row.attended ? 'text-[#F5F0E8]' : 'text-[#84786B]'}>
                                {formatDurationMinutes(row.attendedMinutes, isAr)}
                              </span>
                              <span className={row.attended ? 'text-[#D4A373]' : 'text-[#84786B]'}>
                                {row.attendancePercent}%
                              </span>
                            </div>
                            <AttendanceBar percent={row.attendancePercent} />
                          </div>
                        </td>
                        <td className="py-2.5 pe-3 text-end align-middle font-mono tabular-nums text-[#F5F0E8]">
                          {row.messagesCount}
                        </td>
                        <td className="py-2.5 text-end align-middle font-mono tabular-nums text-[#A89C8E]">
                          {row.bansCount} / {row.timeoutsCount} / {row.deletesCount}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
