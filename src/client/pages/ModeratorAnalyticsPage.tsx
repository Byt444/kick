import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Activity, Ban, Clock, Download, RefreshCw, Shield, Trash2 } from 'lucide-react';
import { useI18n, type PageId } from '../i18n/translations.ts';
import { apiRequest, ApiError } from '../services/api.ts';
import {
  btnSecondary,
  EmptyState,
  ErrorBanner,
  LoadingBlock,
  PageHeader,
  SectionPanel,
  StatMetric,
} from '../components/UiPrimitives.tsx';

type RangeKey = '7d' | '30d' | 'all';

interface ModeratorAnalyticsItem {
  moderatorId: number;
  kickUserId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  status: string;
  deletedMessagesCount: number;
  bansCount: number;
  timeoutsCount: number;
  unbansCount: number;
  chatMessagesCount: number;
  totalModActions: number;
  monitoringMinutes: number;
  monitoringHours: number;
  streamsAttended: number;
  avgAttendancePercent: number;
  performanceScore: number;
  rank: number;
}

interface DailyTrendPoint {
  date: string;
  deletedMessages: number;
  bans: number;
  timeouts: number;
  unbans: number;
  chatMessages: number;
  monitoringMinutes: number;
}

interface AnalyticsPayload {
  range: RangeKey;
  moderators: ModeratorAnalyticsItem[];
  dailyTrend: DailyTrendPoint[];
  totals: {
    moderatorsCount: number;
    deletedMessages: number;
    bans: number;
    timeouts: number;
    unbans: number;
    chatMessages: number;
    totalModActions: number;
    totalMonitoringMinutes: number;
    totalMonitoringHours: number;
    streamsRecorded: number;
  };
}

const CHART_COLORS = {
  deleted: '#D4A373',
  bans: '#EF4444',
  timeouts: '#F59E0B',
  unbans: '#22C55E',
  monitoring: '#C7925B',
  chat: '#A89C8E',
  grid: '#241E18',
  axis: '#84786B',
};

function formatMinutes(minutes: number, isAr: boolean): string {
  const safe = Math.max(0, Math.round(minutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (h === 0) return isAr ? `${m} د` : `${m}m`;
  if (m === 0) return isAr ? `${h} س` : `${h}h`;
  return isAr ? `${h} س ${m} د` : `${h}h ${m}m`;
}

function formatShortDay(isoDay: string): string {
  const parts = isoDay.split('-');
  if (parts.length !== 3) return isoDay;
  return `${parts[2]}/${parts[1]}`;
}

interface TooltipPayloadItem {
  name?: string;
  value?: number;
  color?: string;
  dataKey?: string;
}

function ObsidianTooltip({
  active,
  payload,
  label,
  isAr,
  unitType = 'count',
}: {
  active?: boolean;
  payload?: TooltipPayloadItem[];
  label?: string;
  isAr: boolean;
  unitType?: 'count' | 'minutes';
}) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className="bg-[#0C0A08] border border-[#3A3026] rounded-md px-3.5 py-2.5 shadow-xl text-xs min-w-[165px]"
    >
      {label && <div className="font-medium text-[#F5F0E8] pb-1.5 mb-1.5 border-b border-[#241E18]">{label}</div>}
      <div className="space-y-1">
        {payload.map((entry, idx) => (
          <div key={`${entry.dataKey ?? idx}`} className="flex items-center justify-between gap-4">
            <span className="inline-flex items-center gap-1.5 text-[#CFC6BA]">
              <span
                className="w-2 h-2 rounded-xs shrink-0"
                style={{ backgroundColor: entry.color || CHART_COLORS.deleted }}
              />
              <span>{entry.name}</span>
            </span>
            <span className="font-mono tabular-nums font-semibold text-[#F5F0E8]">
              {unitType === 'minutes'
                ? formatMinutes(Number(entry.value ?? 0), isAr)
                : Number(entry.value ?? 0).toLocaleString()}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ModeratorAnalyticsPage({
  onNavigate,
  refreshSignal,
}: {
  onNavigate: (page: PageId) => void;
  refreshSignal: number;
}) {
  const { lang, t } = useI18n();
  const isAr = lang === 'ar';

  const [range, setRange] = useState<RangeKey>('30d');
  const [barLayout, setBarLayout] = useState<'stacked' | 'grouped'>('stacked');
  const [trendMode, setTrendMode] = useState<'actions' | 'monitoring'>('actions');
  const [selectedModId, setSelectedModId] = useState<number | 'ALL'>('ALL');
  const [data, setData] = useState<AnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiRequest<AnalyticsPayload>(`/api/moderators/analytics?range=${range}`);
      setData(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load moderator analytics');
    } finally {
      setLoading(false);
    }
  }, [range]);

  useEffect(() => {
    load();
  }, [load, refreshSignal]);

  const filteredModerators = useMemo(() => {
    if (!data) return [];
    if (selectedModId === 'ALL') return data.moderators;
    return data.moderators.filter((m) => m.moderatorId === selectedModId);
  }, [data, selectedModId]);

  const actionsChartData = useMemo(() => {
    return [...filteredModerators]
      .sort((a, b) => b.totalModActions - a.totalModActions || b.monitoringMinutes - a.monitoringMinutes)
      .slice(0, 12)
      .map((m) => ({
        name: m.username.length > 14 ? `${m.username.slice(0, 13)}…` : m.username,
        fullName: m.username,
        deletedMessages: m.deletedMessagesCount,
        bans: m.bansCount,
        timeouts: m.timeoutsCount,
        unbans: m.unbansCount,
        totalModActions: m.totalModActions,
      }));
  }, [filteredModerators]);

  const monitoringChartData = useMemo(() => {
    return [...filteredModerators]
      .sort((a, b) => b.monitoringMinutes - a.monitoringMinutes)
      .slice(0, 10)
      .map((m) => ({
        name: m.username.length > 14 ? `${m.username.slice(0, 13)}…` : m.username,
        fullName: m.username,
        monitoringMinutes: Math.round(m.monitoringMinutes),
        monitoringHours: m.monitoringHours,
        avgAttendancePercent: m.avgAttendancePercent,
      }));
  }, [filteredModerators]);

  const distributionPieData = useMemo(() => {
    const src = filteredModerators;
    const deleted = src.reduce((s, m) => s + m.deletedMessagesCount, 0);
    const bans = src.reduce((s, m) => s + m.bansCount, 0);
    const timeouts = src.reduce((s, m) => s + m.timeoutsCount, 0);
    const unbans = src.reduce((s, m) => s + m.unbansCount, 0);
    return [
      { key: 'deleted', name: isAr ? 'الرسائل المحذوفة' : 'Deleted Messages', value: deleted, color: CHART_COLORS.deleted },
      { key: 'bans', name: isAr ? 'البانات الدائمة' : 'Permanent Bans', value: bans, color: CHART_COLORS.bans },
      { key: 'timeouts', name: isAr ? 'التايم أوت' : 'Timeouts', value: timeouts, color: CHART_COLORS.timeouts },
      { key: 'unbans', name: isAr ? 'فك الحظر' : 'Unbans', value: unbans, color: CHART_COLORS.unbans },
    ].filter((item) => item.value > 0);
  }, [filteredModerators, isAr]);

  const totalPieActions = useMemo(
    () => distributionPieData.reduce((sum, item) => sum + item.value, 0),
    [distributionPieData]
  );

  const dailyTrendChartData = useMemo(() => {
    if (!data) return [];
    return data.dailyTrend.map((d) => ({
      ...d,
      label: formatShortDay(d.date),
    }));
  }, [data]);

  const totals = useMemo(() => {
    if (selectedModId === 'ALL' && data) return data.totals;
    const deletedMessages = filteredModerators.reduce((s, m) => s + m.deletedMessagesCount, 0);
    const bans = filteredModerators.reduce((s, m) => s + m.bansCount, 0);
    const timeouts = filteredModerators.reduce((s, m) => s + m.timeoutsCount, 0);
    const unbans = filteredModerators.reduce((s, m) => s + m.unbansCount, 0);
    const chatMessages = filteredModerators.reduce((s, m) => s + m.chatMessagesCount, 0);
    const totalMonitoringMinutes = Math.round(
      filteredModerators.reduce((s, m) => s + m.monitoringMinutes, 0) * 10
    ) / 10;
    return {
      moderatorsCount: filteredModerators.length,
      deletedMessages,
      bans,
      timeouts,
      unbans,
      chatMessages,
      totalModActions: deletedMessages + bans + timeouts + unbans,
      totalMonitoringMinutes,
      totalMonitoringHours: Math.round((totalMonitoringMinutes / 60) * 100) / 100,
      streamsRecorded: data?.totals.streamsRecorded ?? 0,
    };
  }, [data, filteredModerators, selectedModId]);

  const rangeOptions: Array<{ id: RangeKey; label: string }> = [
    { id: '7d', label: isAr ? 'آخر 7 أيام' : 'Last 7 Days' },
    { id: '30d', label: isAr ? 'آخر 30 يوماً' : 'Last 30 Days' },
    { id: 'all', label: isAr ? 'كل الوقت' : 'All Time' },
  ];

  const handleExportCsv = () => {
    window.location.href = '/api/moderators/attendance/export.csv';
  };

  const hasAnyChartData =
    filteredModerators.length > 0 &&
    (totals.totalModActions > 0 || totals.totalMonitoringMinutes > 0 || totals.chatMessages > 0);

  return (
    <div>
      <PageHeader
        title={isAr ? 'الرسوم البيانية وتحليلات المشرفين' : 'Moderator Activity Analytics'}
        subtitle={
          isAr
            ? 'ملخص بصري تفصيلي لنشاط كل مشرف: عدد الرسائل المحذوفة، البانات، التايم أوت، والوقت الفعلي المستغرق في المراقبة.'
            : 'Detailed Recharts analytics comparing deleted messages, bans, timeouts, unbans, and verified monitoring time per moderator.'
        }
        actions={
          <>
            <button type="button" onClick={() => onNavigate('moderators')} className={btnSecondary}>
              <Shield className="w-3.5 h-3.5" />
              <span>{isAr ? 'جدول الحضور' : 'Attendance Roster'}</span>
            </button>
            <button type="button" onClick={handleExportCsv} className={btnSecondary}>
              <Download className="w-3.5 h-3.5" />
              <span>{isAr ? 'تصدير CSV' : 'Export CSV'}</span>
            </button>
            <button type="button" onClick={load} className={btnSecondary}>
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{t.refresh}</span>
            </button>
          </>
        }
      />

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#161412] border border-[#2B241D] self-start">
          {rangeOptions.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setRange(opt.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                range === opt.id
                  ? 'bg-[#D4A373]/18 text-[#E5BC92] border border-[#D4A373]/35'
                  : 'text-[#A89C8E] hover:text-[#F5F0E8]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="mod-analytics-filter" className="text-xs text-[#A89C8E] whitespace-nowrap">
            {isAr ? 'تصفية حسب المشرف:' : 'Filter moderator:'}
          </label>
          <select
            id="mod-analytics-filter"
            value={selectedModId}
            onChange={(e) => setSelectedModId(e.target.value === 'ALL' ? 'ALL' : Number(e.target.value))}
            className="px-3 py-2 text-xs rounded-lg bg-[#161412] border border-[#2B241D] text-[#F5F0E8] focus:outline-none focus:border-[#D4A373]"
          >
            <option value="ALL">
              {isAr ? `جميع المشرفين (${data?.moderators.length ?? 0})` : `All Moderators (${data?.moderators.length ?? 0})`}
            </option>
            {(data?.moderators ?? []).map((m) => (
              <option key={m.moderatorId} value={m.moderatorId}>
                {m.username}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && (
        <div className="mb-5">
          <ErrorBanner message={error} onRetry={load} retryLabel={t.retry} />
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 mb-6">
        <StatMetric
          label={isAr ? 'الرسائل المحذوفة' : 'Deleted Messages'}
          value={totals.deletedMessages.toLocaleString()}
          hint={
            isAr
              ? `بواسطة ${totals.moderatorsCount} مشرف خلال الفترة`
              : `Across ${totals.moderatorsCount} moderators in range`
          }
          tone="brand"
          icon={Trash2}
        />
        <StatMetric
          label={isAr ? 'البانات الدائمة' : 'Permanent Bans'}
          value={totals.bans.toLocaleString()}
          hint={
            isAr
              ? `تايم أوت: ${totals.timeouts.toLocaleString()} · فك حظر: ${totals.unbans.toLocaleString()}`
              : `Timeouts: ${totals.timeouts.toLocaleString()} · Unbans: ${totals.unbans.toLocaleString()}`
          }
          tone={totals.bans > 0 ? 'danger' : 'neutral'}
          icon={Ban}
        />
        <StatMetric
          label={isAr ? 'الوقت المستغرق في المراقبة' : 'Total Monitoring Time'}
          value={formatMinutes(totals.totalMonitoringMinutes, isAr)}
          hint={
            isAr
              ? `${totals.totalMonitoringHours} ساعة عبر ${totals.streamsRecorded} بث`
              : `${totals.totalMonitoringHours}h across ${totals.streamsRecorded} streams`
          }
          tone="positive"
          icon={Clock}
        />
        <StatMetric
          label={isAr ? 'إجمالي الإجراءات الإشرافية' : 'Total Mod Actions'}
          value={totals.totalModActions.toLocaleString()}
          hint={
            isAr
              ? `رسائل المشرفين في الشات: ${totals.chatMessages.toLocaleString()}`
              : `Moderator chat messages: ${totals.chatMessages.toLocaleString()}`
          }
          tone="warning"
          icon={Activity}
        />
      </div>

      {loading ? (
        <SectionPanel>
          <LoadingBlock label={t.loading} />
        </SectionPanel>
      ) : !hasAnyChartData ? (
        <SectionPanel>
          <EmptyState
            title={isAr ? 'لا توجد إحصائيات نشاط مسجلة في هذه الفترة بعد' : 'No moderator activity recorded in this timeframe yet'}
            description={
              isAr
                ? 'بمجرد بدء البث المباشر وقيام المشرفين بحذف الرسائل أو إصدار البانات أو الكتابة في الشات، ستظهر الرسوم البيانية هنا تلقائياً.'
                : 'Once broadcasts run and moderators delete messages, issue bans/timeouts, or participate in chat, charts will populate automatically.'
            }
          />
        </SectionPanel>
      ) : (
        <div className="space-y-6">

          <SectionPanel
            title={isAr ? 'الإجراءات الإشرافية لكل مشرف (حذف الرسائل، البانات، التايم أوت، فك الحظر)' : 'Moderation Actions by Moderator'}
            subtitle={
              isAr
                ? 'مقارنة مباشرة بين المشرفين في عدد الرسائل المحذوفة والبانات والتايم أوت خلال الفترة المختارة.'
                : 'Direct comparison of deleted messages, permanent bans, timeouts, and unbans per moderator.'
            }
            action={
              <div className="inline-flex items-center gap-1 p-0.5 rounded-md bg-[#090807] border border-[#2B241D]">
                <button
                  type="button"
                  onClick={() => setBarLayout('stacked')}
                  className={`px-2.5 py-1 rounded text-xs transition-colors whitespace-nowrap cursor-pointer ${
                    barLayout === 'stacked' ? 'bg-[#D4A373]/15 text-[#D4A373] font-medium' : 'text-[#A89C8E] hover:text-[#F5F0E8]'
                  }`}
                >
                  {isAr ? 'مكدّس' : 'Stacked'}
                </button>
                <button
                  type="button"
                  onClick={() => setBarLayout('grouped')}
                  className={`px-2.5 py-1 rounded text-xs transition-colors whitespace-nowrap cursor-pointer ${
                    barLayout === 'grouped' ? 'bg-[#D4A373]/15 text-[#D4A373] font-medium' : 'text-[#A89C8E] hover:text-[#F5F0E8]'
                  }`}
                >
                  {isAr ? 'متجاور' : 'Grouped'}
                </button>
              </div>
            }
          >

            <div className="flex flex-wrap items-center gap-4 mb-4 text-xs text-[#CFC6BA]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs" style={{ backgroundColor: CHART_COLORS.deleted }} />
                <span>{isAr ? 'رسائل محذوفة' : 'Deleted Messages'}</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs" style={{ backgroundColor: CHART_COLORS.bans }} />
                <span>{isAr ? 'بانات دائمة' : 'Bans'}</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs" style={{ backgroundColor: CHART_COLORS.timeouts }} />
                <span>{isAr ? 'تايم أوت' : 'Timeouts'}</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs" style={{ backgroundColor: CHART_COLORS.unbans }} />
                <span>{isAr ? 'فك حظر' : 'Unbans'}</span>
              </span>
            </div>

            <div dir="ltr" className="w-full h-[320px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={actionsChartData} margin={{ top: 8, right: 16, left: 0, bottom: 12 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={CHART_COLORS.grid} vertical={false} />
                  <XAxis
                    dataKey="name"
                    stroke={CHART_COLORS.axis}
                    tick={{ fill: '#CFC6BA', fontSize: 12 }}
                    tickLine={false}
                    axisLine={{ stroke: '#2B241D' }}
                  />
                  <YAxis
                    allowDecimals={false}
                    stroke={CHART_COLORS.axis}
                    tick={{ fill: '#A89C8E', fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: 'rgba(212, 163, 115, 0.06)' }}
                    content={<ObsidianTooltip isAr={isAr} unitType="count" />}
                  />
                  <Bar
                    dataKey="deletedMessages"
                    name={isAr ? 'رسائل محذوفة' : 'Deleted Messages'}
                    stackId={barLayout === 'stacked' ? 'actions' : undefined}
                    fill={CHART_COLORS.deleted}
                    radius={barLayout === 'grouped' ? [3, 3, 0, 0] : [0, 0, 0, 0]}
                    maxBarSize={38}
                  />
                  <Bar
                    dataKey="bans"
                    name={isAr ? 'بانات دائمة' : 'Bans'}
                    stackId={barLayout === 'stacked' ? 'actions' : undefined}
                    fill={CHART_COLORS.bans}
                    radius={barLayout === 'grouped' ? [3, 3, 0, 0] : [0, 0, 0, 0]}
                    maxBarSize={38}
                  />
                  <Bar
                    dataKey="timeouts"
                    name={isAr ? 'تايم أوت' : 'Timeouts'}
                    stackId={barLayout === 'stacked' ? 'actions' : undefined}
                    fill={CHART_COLORS.timeouts}
                    radius={barLayout === 'grouped' ? [3, 3, 0, 0] : [0, 0, 0, 0]}
                    maxBarSize={38}
                  />
                  <Bar
                    dataKey="unbans"
                    name={isAr ? 'فك حظر' : 'Unbans'}
                    stackId={barLayout === 'stacked' ? 'actions' : undefined}
                    fill={CHART_COLORS.unbans}
                    radius={[3, 3, 0, 0]}
                    maxBarSize={38}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </SectionPanel>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <SectionPanel
              className="lg:col-span-7"
              title={isAr ? 'الوقت المستغرق في المراقبة لكل مشرف' : 'Monitoring Time per Moderator'}
              subtitle={
                isAr
                  ? 'إجمالي دقائق وساعات التواجد الفعلي المرصود لكل مشرف خلال جلسات البث المباشر.'
                  : 'Total verified active presence minutes/hours across live broadcast sessions.'
              }
            >
              {monitoringChartData.every((d) => d.monitoringMinutes === 0) ? (
                <EmptyState
                  title={isAr ? 'لا توجد دقائق مراقبة مسجلة في جلسات البث بعد' : 'No stream monitoring minutes recorded yet'}
                />
              ) : (
                <div dir="ltr" className="w-full h-[310px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={monitoringChartData}
                      layout="vertical"
                      margin={{ top: 4, right: 24, left: 16, bottom: 4 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke={CHART_COLORS.grid} horizontal={false} />
                      <XAxis
                        type="number"
                        stroke={CHART_COLORS.axis}
                        tick={{ fill: '#A89C8E', fontSize: 11 }}
                        tickLine={false}
                        axisLine={{ stroke: '#2B241D' }}
                        tickFormatter={(val) => `${val}m`}
                      />
                      <YAxis
                        type="category"
                        dataKey="name"
                        width={108}
                        stroke={CHART_COLORS.axis}
                        tick={{ fill: '#F5F0E8', fontSize: 12 }}
                        tickLine={false}
                        axisLine={false}
                      />
                      <Tooltip
                        cursor={{ fill: 'rgba(212, 163, 115, 0.06)' }}
                        content={<ObsidianTooltip isAr={isAr} unitType="minutes" />}
                      />
                      <Bar
                        dataKey="monitoringMinutes"
                        name={isAr ? 'مدة المراقبة' : 'Monitoring Time'}
                        fill={CHART_COLORS.monitoring}
                        radius={[0, 4, 4, 0]}
                        barSize={20}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </SectionPanel>

            <SectionPanel
              className="lg:col-span-5"
              title={isAr ? 'توزيع أنواع الإجراءات الإشرافية' : 'Moderation Action Breakdown'}
              subtitle={
                isAr
                  ? 'نسبة كل نوع إجراء من إجمالي تدخلات فريق الإشراف.'
                  : 'Proportional share of each moderation action type.'
              }
            >
              {distributionPieData.length === 0 ? (
                <EmptyState
                  title={isAr ? 'لا توجد إجراءات إشرافية في هذه الفترة' : 'No moderation actions in this range'}
                />
              ) : (
                <div className="flex flex-col justify-between h-full">
                  <div dir="ltr" className="w-full h-[215px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={distributionPieData}
                          dataKey="value"
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          innerRadius={56}
                          outerRadius={86}
                          paddingAngle={2}
                          stroke="#12100E"
                          strokeWidth={2}
                        >
                          {distributionPieData.map((entry) => (
                            <Cell key={entry.key} fill={entry.color} />
                          ))}
                        </Pie>
                        <Tooltip content={<ObsidianTooltip isAr={isAr} unitType="count" />} />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="mt-2 pt-3 border-t border-[#2B241D] space-y-2 text-xs">
                    {distributionPieData.map((item) => {
                      const pct = totalPieActions > 0 ? Math.round((item.value / totalPieActions) * 100) : 0;
                      return (
                        <div key={item.key} className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-2 text-[#A89C8E]">
                            <span className="w-2.5 h-2.5 rounded-xs shrink-0" style={{ backgroundColor: item.color }} />
                            <span>{item.name}</span>
                          </span>
                          <span className="font-mono tabular-nums text-[#F5F0E8]">
                            {item.value.toLocaleString()}{' '}
                            <span className="text-[#84786B]">({pct}%)</span>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </SectionPanel>
          </div>

          <SectionPanel
            title={isAr ? 'المسار اليومي للنشاط الإشرافي والمراقبة' : 'Daily Moderation & Monitoring Trend'}
            subtitle={
              isAr
                ? 'تطور حجم الإجراءات الإشرافية ودقائق المراقبة المسجلة يوماً بيوم.'
                : 'Day-by-day progression of moderation interventions and team monitoring time.'
            }
            action={
              <div className="inline-flex items-center gap-1 p-0.5 rounded-md bg-[#090807] border border-[#2B241D]">
                <button
                  type="button"
                  onClick={() => setTrendMode('actions')}
                  className={`px-2.5 py-1 rounded text-xs transition-colors whitespace-nowrap cursor-pointer ${
                    trendMode === 'actions' ? 'bg-[#D4A373]/15 text-[#D4A373] font-medium' : 'text-[#A89C8E] hover:text-[#F5F0E8]'
                  }`}
                >
                  {isAr ? 'الإجراءات' : 'Actions'}
                </button>
                <button
                  type="button"
                  onClick={() => setTrendMode('monitoring')}
                  className={`px-2.5 py-1 rounded text-xs transition-colors whitespace-nowrap cursor-pointer ${
                    trendMode === 'monitoring' ? 'bg-[#D4A373]/15 text-[#D4A373] font-medium' : 'text-[#A89C8E] hover:text-[#F5F0E8]'
                  }`}
                >
                  {isAr ? 'وقت المراقبة' : 'Monitoring Time'}
                </button>
              </div>
            }
          >
            <div dir="ltr" className="w-full h-[270px]">
              <ResponsiveContainer width="100%" height="100%">
                {trendMode === 'actions' ? (
                  <AreaChart data={dailyTrendChartData} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={CHART_COLORS.grid} vertical={false} />
                    <XAxis
                      dataKey="label"
                      stroke={CHART_COLORS.axis}
                      tick={{ fill: '#A89C8E', fontSize: 11 }}
                      tickLine={false}
                      axisLine={{ stroke: '#2B241D' }}
                    />
                    <YAxis
                      allowDecimals={false}
                      stroke={CHART_COLORS.axis}
                      tick={{ fill: '#A89C8E', fontSize: 11 }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <Tooltip content={<ObsidianTooltip isAr={isAr} unitType="count" />} />
                    <Area
                      type="monotone"
                      dataKey="deletedMessages"
                      name={isAr ? 'رسائل محذوفة' : 'Deleted Messages'}
                      stroke={CHART_COLORS.deleted}
                      fill={CHART_COLORS.deleted}
                      fillOpacity={0.18}
                      strokeWidth={2}
                    />
                    <Area
                      type="monotone"
                      dataKey="timeouts"
                      name={isAr ? 'تايم أوت' : 'Timeouts'}
                      stroke={CHART_COLORS.timeouts}
                      fill={CHART_COLORS.timeouts}
                      fillOpacity={0.14}
                      strokeWidth={2}
                    />
                    <Area
                      type="monotone"
                      dataKey="bans"
                      name={isAr ? 'بانات دائمة' : 'Bans'}
                      stroke={CHART_COLORS.bans}
                      fill={CHART_COLORS.bans}
                      fillOpacity={0.16}
                      strokeWidth={2}
                    />
                  </AreaChart>
                ) : (
                  <AreaChart data={dailyTrendChartData} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={CHART_COLORS.grid} vertical={false} />
                    <XAxis
                      dataKey="label"
                      stroke={CHART_COLORS.axis}
                      tick={{ fill: '#A89C8E', fontSize: 11 }}
                      tickLine={false}
                      axisLine={{ stroke: '#2B241D' }}
                    />
                    <YAxis
                      stroke={CHART_COLORS.axis}
                      tick={{ fill: '#A89C8E', fontSize: 11 }}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(v) => `${v}m`}
                    />
                    <Tooltip content={<ObsidianTooltip isAr={isAr} unitType="minutes" />} />
                    <Area
                      type="monotone"
                      dataKey="monitoringMinutes"
                      name={isAr ? 'دقائق المراقبة' : 'Monitoring Time'}
                      stroke={CHART_COLORS.deleted}
                      fill={CHART_COLORS.deleted}
                      fillOpacity={0.22}
                      strokeWidth={2}
                    />
                  </AreaChart>
                )}
              </ResponsiveContainer>
            </div>
          </SectionPanel>

          <SectionPanel
            title={isAr ? 'الملخص الرقمي الكامل لكل مشرف' : 'Per-Moderator Numeric Summary'}
            subtitle={
              isAr
                ? 'أرقام دقيقة قابلة للمقارنة لكل مشرف خلال الفترة المختارة.'
                : 'Exact tabular metrics for every tracked moderator in the selected timeframe.'
            }
          >
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-[#2B241D] text-[#A89C8E]">
                    <th className="py-2.5 pe-3 text-start font-medium">#</th>
                    <th className="py-2.5 pe-3 text-start font-medium">{t.mods.username}</th>
                    <th className="py-2.5 pe-3 text-end font-medium">{isAr ? 'رسائل محذوفة' : 'Deleted'}</th>
                    <th className="py-2.5 pe-3 text-end font-medium">{isAr ? 'بانات' : 'Bans'}</th>
                    <th className="py-2.5 pe-3 text-end font-medium">{isAr ? 'تايم أوت' : 'Timeouts'}</th>
                    <th className="py-2.5 pe-3 text-end font-medium">{isAr ? 'فك حظر' : 'Unbans'}</th>
                    <th className="py-2.5 pe-3 text-end font-medium">{isAr ? 'رسائل شات' : 'Chat Msgs'}</th>
                    <th className="py-2.5 pe-3 text-end font-medium">{isAr ? 'وقت المراقبة' : 'Monitoring Time'}</th>
                    <th className="py-2.5 text-end font-medium">{isAr ? 'متوسط الحضور' : 'Avg Attendance'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#221D18] font-mono tabular-nums">
                  {filteredModerators.map((m) => (
                    <tr key={m.moderatorId} className="hover:bg-[#1B1714]/60 transition-colors">
                      <td className="py-2.5 pe-3 text-[#84786B]">#{m.rank}</td>
                      <td className="py-2.5 pe-3 font-sans font-medium text-[#F5F0E8]">{m.username}</td>
                      <td className="py-2.5 pe-3 text-end text-[#D4A373] font-medium">{m.deletedMessagesCount}</td>
                      <td className="py-2.5 pe-3 text-end text-[#EF4444]">{m.bansCount}</td>
                      <td className="py-2.5 pe-3 text-end text-[#F59E0B]">{m.timeoutsCount}</td>
                      <td className="py-2.5 pe-3 text-end text-[#22C55E]">{m.unbansCount}</td>
                      <td className="py-2.5 pe-3 text-end text-[#A89C8E]">{m.chatMessagesCount}</td>
                      <td className="py-2.5 pe-3 text-end text-[#F5F0E8] font-medium">
                        {formatMinutes(m.monitoringMinutes, isAr)}
                      </td>
                      <td className="py-2.5 text-end text-[#CFC6BA]">{m.avgAttendancePercent}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SectionPanel>
        </div>
      )}
    </div>
  );
}
