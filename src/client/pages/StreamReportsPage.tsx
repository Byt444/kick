import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Eye,
  FileJson,
  FileSpreadsheet,
  FileText,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  Users,
  XCircle,
} from 'lucide-react';
import { apiRequest, ApiError } from '../services/api.ts';
import { useI18n } from '../i18n/translations.ts';
import {
  EmptyState,
  ErrorBanner,
  LoadingBlock,
  Modal,
  PageHeader,
  SectionPanel,
  StatMetric,
  StatusText,
  btnDanger,
  btnPrimary,
  btnSecondary,
  type ToastItem,
} from '../components/UiPrimitives.tsx';

interface StreamAttendanceEntry {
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

export interface StreamReportItem {
  id: number;
  streamSessionId: number | null;
  broadcasterUserId: string;
  channelSlug: string | null;
  streamTitle: string | null;
  categoryName: string | null;
  startedAt: string;
  endedAt: string;
  durationMinutes: number;
  peakViewers: number;
  avgViewers: number;
  totalMessages: number;
  uniqueChatters: number;
  totalModActions: number;
  bansCount: number;
  timeoutsCount: number;
  deletesCount: number;
  unbansCount: number;
  totalTrackedMods: number;
  presentModsCount: number;
  absentModsCount: number;
  avgAttendancePercent: number;
  attendees: StreamAttendanceEntry[];
  createdAt: string;
}

type ReportCopyScope = 'full' | 'stream' | 'mods';

function formatDuration(minutes: number, isAr: boolean): string {
  const total = Math.max(0, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return isAr ? `${m} دقيقة` : `${m}m`;
  if (m === 0) return isAr ? `${h} ساعة` : `${h}h`;
  return isAr ? `${h} س ${m} د` : `${h}h ${m}m`;
}

function buildShareableReportText(
  report: StreamReportItem,
  scope: ReportCopyScope,
  isAr: boolean,
  formatDateTime: (iso: string) => string
): string {
  const lines: string[] = [];
  const titleLabel = report.streamTitle || (isAr ? `بث #${report.id}` : `Stream #${report.id}`);

  if (scope === 'full' || scope === 'stream') {
    if (isAr) {
      lines.push(`📊 تقرير البث #${report.id} — ${titleLabel}`);
      if (report.channelSlug) lines.push(`القناة: kick.com/${report.channelSlug}`);
      if (report.categoryName) lines.push(`التصنيف: ${report.categoryName}`);
      lines.push(`البداية: ${formatDateTime(report.startedAt)}`);
      lines.push(`النهاية: ${formatDateTime(report.endedAt)}`);
      lines.push(`المدة: ${formatDuration(report.durationMinutes, true)}`);
      lines.push('──────────────────────────');
      lines.push(`👁️ ذروة المشاهدين: ${report.peakViewers.toLocaleString('en-US')}`);
      lines.push(`📈 متوسط المشاهدين: ${report.avgViewers.toLocaleString('en-US')}`);
      lines.push(`💬 إجمالي رسائل الشات: ${report.totalMessages.toLocaleString('en-US')}`);
      lines.push(`👥 المشاركون في الشات: ${report.uniqueChatters.toLocaleString('en-US')}`);
      lines.push(
        `🛡️ الإجراءات الإشرافية: ${report.totalModActions} (تايم أوت: ${report.timeoutsCount} | بان: ${report.bansCount} | حذف: ${report.deletesCount} | فك حظر: ${report.unbansCount})`
      );
    } else {
      lines.push(`📊 Stream Report #${report.id} — ${titleLabel}`);
      if (report.channelSlug) lines.push(`Channel: kick.com/${report.channelSlug}`);
      if (report.categoryName) lines.push(`Category: ${report.categoryName}`);
      lines.push(`Started: ${formatDateTime(report.startedAt)}`);
      lines.push(`Ended: ${formatDateTime(report.endedAt)}`);
      lines.push(`Duration: ${formatDuration(report.durationMinutes, false)}`);
      lines.push('──────────────────────────');
      lines.push(`👁️ Peak Viewers: ${report.peakViewers.toLocaleString('en-US')}`);
      lines.push(`📈 Avg Viewers: ${report.avgViewers.toLocaleString('en-US')}`);
      lines.push(`💬 Total Chat Messages: ${report.totalMessages.toLocaleString('en-US')}`);
      lines.push(`👥 Unique Chatters: ${report.uniqueChatters.toLocaleString('en-US')}`);
      lines.push(
        `🛡️ Moderation Actions: ${report.totalModActions} (Timeouts: ${report.timeoutsCount} | Bans: ${report.bansCount} | Deletes: ${report.deletesCount} | Unbans: ${report.unbansCount})`
      );
    }
  }

  if (scope === 'full') {
    lines.push('');
  }

  if (scope === 'full' || scope === 'mods') {
    const present = report.attendees
      .filter((a) => a.attended)
      .sort((a, b) => b.attendedMinutes - a.attendedMinutes || b.totalModActions - a.totalModActions);
    const absent = report.attendees.filter((a) => !a.attended);

    if (isAr) {
      lines.push(`📋 تقرير المشرفين وكشف الحضور — ${titleLabel}`);
      lines.push(
        `الحاضرون: ${report.presentModsCount} / ${report.totalTrackedMods} | الغائبون: ${report.absentModsCount} | متوسط الحضور: ${report.avgAttendancePercent}%`
      );
      lines.push('──────────────────────────');
      if (present.length > 0) {
        lines.push('✅ الحاضرون:');
        present.forEach((m, idx) => {
          const name = m.displayName ? `${m.displayName} (@${m.username})` : `@${m.username}`;
          lines.push(
            `${idx + 1}. ${name} — ${formatDuration(m.attendedMinutes, true)} (${m.attendancePercent}%) | رسائل: ${m.messagesCount} | تايم: ${m.timeoutsCount} | بان: ${m.bansCount} | حذف: ${m.deletesCount}`
          );
        });
      } else {
        lines.push('✅ الحاضرون: لا يوجد مشرفون حاضرون في هذا البث.');
      }
      if (absent.length > 0) {
        lines.push('');
        lines.push(`❌ الغائبون (${absent.length}):`);
        lines.push(absent.map((m) => `@${m.username}`).join(' ، '));
      }
    } else {
      lines.push(`📋 Moderators Attendance & Actions Report — ${titleLabel}`);
      lines.push(
        `Present: ${report.presentModsCount}/${report.totalTrackedMods} | Absent: ${report.absentModsCount} | Avg Attendance: ${report.avgAttendancePercent}%`
      );
      lines.push('──────────────────────────');
      if (present.length > 0) {
        lines.push('✅ Present Moderators:');
        present.forEach((m, idx) => {
          const name = m.displayName ? `${m.displayName} (@${m.username})` : `@${m.username}`;
          lines.push(
            `${idx + 1}. ${name} — ${formatDuration(m.attendedMinutes, false)} (${m.attendancePercent}%) | Msgs: ${m.messagesCount} | TO: ${m.timeoutsCount} | Bans: ${m.bansCount} | Del: ${m.deletesCount}`
          );
        });
      } else {
        lines.push('✅ Present Moderators: None recorded.');
      }
      if (absent.length > 0) {
        lines.push('');
        lines.push(`❌ Absent (${absent.length}):`);
        lines.push(absent.map((m) => `@${m.username}`).join(', '));
      }
    }
  }

  return lines.join('\n');
}

export function StreamReportsPage({
  canManage,
  onToast,
  refreshSignal,
}: {
  canManage: boolean;
  onToast: (tone: ToastItem['tone'], message: string) => void;
  refreshSignal: number;
}) {
  const { lang, t, formatDateTime } = useI18n();
  const isAr = lang === 'ar';

  const [reports, setReports] = useState<StreamReportItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedReport, setSelectedReport] = useState<StreamReportItem | null>(null);
  const [modalTab, setModalTab] = useState<'details' | 'share'>('details');
  const [shareScope, setShareScope] = useState<ReportCopyScope>('full');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<StreamReportItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadReports = useCallback(async () => {
    setError(null);
    try {
      const res = await apiRequest<{ reports: StreamReportItem[] }>('/api/reports');
      setReports(res.reports);
      setSelectedReport((prev) =>
        prev ? res.reports.find((r) => r.id === prev.id) ?? null : null
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load stream reports');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReports();
  }, [loadReports, refreshSignal]);

  const summaryStats = useMemo(() => {
    const totalReports = reports.length;
    const highestPeak = reports.reduce((max, r) => Math.max(max, r.peakViewers), 0);
    const avgAttendance =
      totalReports > 0
        ? Math.round(reports.reduce((acc, r) => acc + r.avgAttendancePercent, 0) / totalReports)
        : 0;
    const totalModActions = reports.reduce((acc, r) => acc + r.totalModActions, 0);
    return { totalReports, highestPeak, avgAttendance, totalModActions };
  }, [reports]);

  const latestReport = reports[0] ?? null;

  const selectedShareText = useMemo(() => {
    if (!selectedReport) return '';
    return buildShareableReportText(selectedReport, shareScope, isAr, formatDateTime);
  }, [selectedReport, shareScope, isAr, formatDateTime]);

  const handleCopyReport = async (report: StreamReportItem, scope: ReportCopyScope, key: string) => {
    const text = buildShareableReportText(report, scope, isAr, formatDateTime);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      const labelAr =
        scope === 'full'
          ? 'تم نسخ التقرير الكامل (الاستريم + المودات) — جاهز للصق والإرسال!'
          : scope === 'stream'
            ? 'تم نسخ تقرير الاستريم — جاهز للصق والإرسال!'
            : 'تم نسخ تقرير المودات (كشف الحضور والإنجازات) — جاهز للصق والإرسال!';
      const labelEn =
        scope === 'full'
          ? 'Full report (Stream + Moderators) copied — ready to paste & send!'
          : scope === 'stream'
            ? 'Stream summary report copied — ready to paste & send!'
            : 'Moderators attendance report copied — ready to paste & send!';
      onToast('success', isAr ? labelAr : labelEn);
      window.setTimeout(() => {
        setCopiedKey((cur) => (cur === key ? null : cur));
      }, 2200);
    } catch {
      onToast(
        'error',
        isAr ? 'تعذر النسخ التلقائي — افتح التقرير وانسخ النص يدوياً.' : 'Clipboard copy failed — open the report to copy manually.'
      );
    }
  };

  const handleDownload = (
    reportId: number,
    format: 'csv' | 'json' | 'txt',
    scope: ReportCopyScope = 'full'
  ) => {
    if (format === 'txt') {
      window.location.href = `/api/reports/${reportId}/export?format=txt&scope=${scope}&lang=${isAr ? 'ar' : 'en'}`;
      return;
    }
    window.location.href = `/api/reports/${reportId}/export?format=${format}`;
  };

  const openReportModal = (rep: StreamReportItem, initialTab: 'details' | 'share' = 'details') => {
    setSelectedReport(rep);
    setModalTab(initialTab);
    setShareScope('full');
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/reports/${deleteTarget.id}`, { method: 'DELETE' });
      onToast('success', isAr ? 'تم حذف تقرير البث بنجاح' : 'Stream report deleted');
      if (selectedReport?.id === deleteTarget.id) setSelectedReport(null);
      setDeleteTarget(null);
      await loadReports();
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Failed to delete stream report');
    } finally {
      setDeleting(false);
    }
  };

  if (loading) return <LoadingBlock label={t.loading} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title={isAr ? 'تقارير البثوث وكشف حضور المودات' : 'Stream Reports & Moderator Attendance'}
        subtitle={
          isAr
            ? 'البوت يجهّز تقرير الاستريم وتقرير المودات تلقائياً فور انتهاء كل بث لتأتي وتنسخهما وترسلهما بضغطة زر.'
            : 'The bot automatically generates the stream report and moderators attendance report as soon as each stream ends — ready to copy and send.'
        }
        actions={
          <button type="button" onClick={() => void loadReports()} className={btnSecondary}>
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{t.refresh}</span>
          </button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void loadReports()} retryLabel={t.retry} />}

      {latestReport && (
        <div className="rounded-xl bg-[#15120F] border border-[#423426] p-5 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="min-w-0 space-y-1">
              <div className="text-xs font-medium text-[#D4A373]">
                {isAr ? 'آخر تقرير جاهز تلقائياً للإرسال' : 'Latest Auto-Generated Report Ready to Send'}
              </div>
              <h2 className="text-base font-semibold text-[#FAF6F0] truncate">
                #{latestReport.id} — {latestReport.streamTitle || (isAr ? `بث #${latestReport.id}` : `Stream #${latestReport.id}`)}
              </h2>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums text-[#A89C8E]">
                <span>{formatDateTime(latestReport.endedAt)}</span>
                <span className="text-[#4A3F35]" aria-hidden="true">·</span>
                <span>{formatDuration(latestReport.durationMinutes, isAr)}</span>
                <span className="text-[#4A3F35]" aria-hidden="true">·</span>
                <span className="text-[#34D399]">
                  {isAr ? 'ذروة' : 'Peak'} {latestReport.peakViewers.toLocaleString('en-US')}
                </span>
                <span className="text-[#4A3F35]" aria-hidden="true">·</span>
                <span>
                  {isAr
                    ? `حضور المودات ${latestReport.presentModsCount}/${latestReport.totalTrackedMods}`
                    : `Mods ${latestReport.presentModsCount}/${latestReport.totalTrackedMods}`}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleCopyReport(latestReport, 'full', `latest-full-${latestReport.id}`)}
                className={`${btnPrimary} whitespace-nowrap`}
              >
                {copiedKey === `latest-full-${latestReport.id}` ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{isAr ? 'نسخ التقرير الكامل (الاستريم + المودات)' : 'Copy Full Report'}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleCopyReport(latestReport, 'stream', `latest-stream-${latestReport.id}`)}
                className={`${btnSecondary} whitespace-nowrap`}
              >
                {copiedKey === `latest-stream-${latestReport.id}` ? (
                  <Check className="w-3.5 h-3.5 text-[#34D399]" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-[#D4A373]" />
                )}
                <span>{isAr ? 'نسخ تقرير الاستريم' : 'Copy Stream Report'}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleCopyReport(latestReport, 'mods', `latest-mods-${latestReport.id}`)}
                className={`${btnSecondary} whitespace-nowrap`}
              >
                {copiedKey === `latest-mods-${latestReport.id}` ? (
                  <Check className="w-3.5 h-3.5 text-[#34D399]" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-[#34D399]" />
                )}
                <span>{isAr ? 'نسخ تقرير المودات' : 'Copy Mods Report'}</span>
              </button>
              <button
                type="button"
                onClick={() => openReportModal(latestReport, 'share')}
                className={`${btnSecondary} whitespace-nowrap`}
              >
                <Send className="w-3.5 h-3.5 text-[#E5BC92]" />
                <span>{isAr ? 'معاينة وإرسال' : 'Preview & Send'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatMetric
          label={isAr ? 'إجمالي التقارير المحفوظة' : 'Archived Stream Reports'}
          value={summaryStats.totalReports}
          icon={FileText}
          tone="brand"
        />
        <StatMetric
          label={isAr ? 'أعلى ذروة مشاهدين' : 'Highest Peak Viewers'}
          value={summaryStats.highestPeak.toLocaleString('en-US')}
          icon={Eye}
          tone="positive"
        />
        <StatMetric
          label={isAr ? 'متوسط حضور المودات' : 'Average Mod Attendance'}
          value={`${summaryStats.avgAttendance}%`}
          icon={Users}
          tone="neutral"
        />
        <StatMetric
          label={isAr ? 'إجمالي الإجراءات الإشرافية' : 'Total Mod Actions'}
          value={summaryStats.totalModActions.toLocaleString('en-US')}
          icon={ShieldCheck}
          tone="warning"
        />
      </div>

      <SectionPanel
        title={isAr ? 'أرشيف تقارير البثوث المكتملة' : 'Completed Stream Reports Archive'}
        subtitle={
          isAr
            ? 'كل بث ينتهي يُحفظ تلقائياً هنا — يمكنك نسخ التقرير الجاهز للإرسال أو تحميله بصيغة TXT أو CSV أو JSON.'
            : 'Every finished stream is archived automatically here — copy ready-to-send text or export as TXT, CSV, or JSON.'
        }
      >
        {reports.length === 0 ? (
          <EmptyState
            title={isAr ? 'لا توجد تقارير بث محفوظة بعد' : 'No archived stream reports yet'}
            description={
              isAr
                ? 'بمجرد انتهاء البث المباشر القادم سيقوم البوت تلقائياً بتجهيز تقرير الاستريم وتقرير المودات وحفظهما هنا جاهزين للنسخ والإرسال.'
                : 'As soon as your next live stream ends, the bot will automatically generate and save the stream report and moderators attendance report here.'
            }
          />
        ) : (
          <div className="divide-y divide-[#25201B]">
            {reports.map((rep) => (
              <div key={rep.id} className="py-4 first:pt-0 last:pb-0 space-y-3">
                <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="font-mono text-xs text-[#D4A373] tabular-nums">#{rep.id}</span>
                      <span className="text-[#4A3F35]" aria-hidden="true">·</span>
                      <h3 className="font-semibold text-[#FAF6F0] truncate">
                        {rep.streamTitle || (isAr ? `بث #${rep.id}` : `Stream #${rep.id}`)}
                      </h3>
                      {rep.categoryName && (
                        <>
                          <span className="text-[#4A3F35]" aria-hidden="true">·</span>
                          <span className="text-xs text-[#B2A89C]">{rep.categoryName}</span>
                        </>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums text-[#9C9287]">
                      <span className="inline-flex items-center gap-1.5">
                        <CalendarClock className="w-3.5 h-3.5 text-[#D4A373]" />
                        <span>{formatDateTime(rep.startedAt)}</span>
                      </span>
                      <span className="text-[#4A3F35]" aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-[#D4A373]" />
                        <span>{formatDuration(rep.durationMinutes, isAr)}</span>
                      </span>
                      <span className="text-[#4A3F35]" aria-hidden="true">·</span>
                      <span className="text-[#34D399]">
                        {isAr
                          ? `حضور المودات: ${rep.presentModsCount}/${rep.totalTrackedMods} (${rep.avgAttendancePercent}%)`
                          : `Mods: ${rep.presentModsCount}/${rep.totalTrackedMods} (${rep.avgAttendancePercent}%)`}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-[#241F1A] rtl:divide-x-reverse rounded-lg bg-[#110F0D] border border-[#2B251F] text-xs font-mono tabular-nums shrink-0">
                    <div className="px-3.5 py-2 text-center">
                      <div className="text-[11px] text-[#9C9287]">{isAr ? 'ذروة المشاهدين' : 'Peak'}</div>
                      <div className="mt-0.5 font-semibold text-[#FAF6F0]">
                        {rep.peakViewers.toLocaleString('en-US')}
                      </div>
                    </div>
                    <div className="px-3.5 py-2 text-center">
                      <div className="text-[11px] text-[#9C9287]">{isAr ? 'الرسائل' : 'Msgs'}</div>
                      <div className="mt-0.5 font-semibold text-[#FAF6F0]">
                        {rep.totalMessages.toLocaleString('en-US')}
                      </div>
                    </div>
                    <div className="px-3.5 py-2 text-center">
                      <div className="text-[11px] text-[#9C9287]">{isAr ? 'تايم أوت' : 'Timeouts'}</div>
                      <div className="mt-0.5 font-semibold text-[#FBBF24]">{rep.timeoutsCount}</div>
                    </div>
                    <div className="px-3.5 py-2 text-center">
                      <div className="text-[11px] text-[#9C9287]">{isAr ? 'بان' : 'Bans'}</div>
                      <div className="mt-0.5 font-semibold text-[#F87171]">{rep.bansCount}</div>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums text-[#9C9287]">
                    <span>
                      {isAr ? 'متوسط المشاهدين:' : 'Avg Viewers:'}{' '}
                      <strong className="text-[#E8E0D6]">{rep.avgViewers.toLocaleString('en-US')}</strong>
                    </span>
                    <span className="text-[#4A3F35]" aria-hidden="true">·</span>
                    <span>
                      {isAr ? 'المشاركون:' : 'Chatters:'}{' '}
                      <strong className="text-[#E8E0D6]">{rep.uniqueChatters.toLocaleString('en-US')}</strong>
                    </span>
                    <span className="text-[#4A3F35]" aria-hidden="true">·</span>
                    <span>
                      {isAr ? 'حذف رسائل:' : 'Deletes:'}{' '}
                      <strong className="text-[#E5BC92]">{rep.deletesCount}</strong>
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopyReport(rep, 'full', `row-full-${rep.id}`)}
                      className={`${btnPrimary} whitespace-nowrap`}
                    >
                      {copiedKey === `row-full-${rep.id}` ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{isAr ? 'نسخ للإرسال' : 'Copy to Send'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openReportModal(rep, 'details')}
                      className={`${btnSecondary} whitespace-nowrap`}
                    >
                      <FileText className="w-3.5 h-3.5 text-[#D4A373]" />
                      <span>{isAr ? 'عرض التقرير' : 'View Report'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownload(rep.id, 'txt', 'full')}
                      className={`${btnSecondary} whitespace-nowrap`}
                      title={isAr ? 'تحميل ملف نصي جاهز للإرسال' : 'Download ready-to-send TXT'}
                    >
                      <Download className="w-3.5 h-3.5 text-[#E5BC92]" />
                      <span>TXT</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownload(rep.id, 'csv')}
                      className={`${btnSecondary} whitespace-nowrap`}
                      title={isAr ? 'تصدير CSV' : 'Export CSV'}
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-[#34D399]" />
                      <span>CSV</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownload(rep.id, 'json')}
                      className={`${btnSecondary} whitespace-nowrap`}
                      title={isAr ? 'تصدير JSON' : 'Export JSON'}
                    >
                      <FileJson className="w-3.5 h-3.5 text-[#E5BC92]" />
                      <span>JSON</span>
                    </button>
                    {canManage && (
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(rep)}
                        className={btnDanger}
                        title={t.delete}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </SectionPanel>

      <Modal
        open={Boolean(selectedReport)}
        onClose={() => setSelectedReport(null)}
        maxWidth="max-w-5xl"
        title={
          selectedReport
            ? `${isAr ? 'تقرير البث' : 'Stream Report'} #${selectedReport.id} — ${
                selectedReport.streamTitle || (isAr ? 'بدون عنوان' : 'Untitled Stream')
              }`
            : ''
        }
      >
        {selectedReport && (
          <div className="space-y-5">

            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#2E2822]">
              <div className="space-y-1 text-xs font-mono tabular-nums text-[#B2A89C]">
                <div>
                  <span className="text-[#8C8073]">{isAr ? 'بداية البث:' : 'Started:'}</span>{' '}
                  <span className="text-[#FAF6F0]">{formatDateTime(selectedReport.startedAt)}</span>
                  <span className="mx-2 text-[#52463A]">·</span>
                  <span className="text-[#8C8073]">{isAr ? 'نهاية البث:' : 'Ended:'}</span>{' '}
                  <span className="text-[#FAF6F0]">{formatDateTime(selectedReport.endedAt)}</span>
                </div>
                <div>
                  <span className="text-[#8C8073]">{isAr ? 'المدة:' : 'Duration:'}</span>{' '}
                  <span className="font-semibold text-[#E5BC92]">
                    {formatDuration(selectedReport.durationMinutes, isAr)}
                  </span>
                  {selectedReport.categoryName && (
                    <>
                      <span className="mx-2 text-[#52463A]">·</span>
                      <span className="text-[#8C8073]">{isAr ? 'التصنيف:' : 'Category:'}</span>{' '}
                      <span className="text-[#FAF6F0]">{selectedReport.categoryName}</span>
                    </>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyReport(selectedReport, 'full', `modal-full-${selectedReport.id}`)}
                  className={`${btnPrimary} whitespace-nowrap`}
                >
                  {copiedKey === `modal-full-${selectedReport.id}` ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{isAr ? 'نسخ التقرير الكامل' : 'Copy Full Report'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDownload(selectedReport.id, 'txt', shareScope)}
                  className={`${btnSecondary} whitespace-nowrap`}
                >
                  <Download className="w-3.5 h-3.5 text-[#E5BC92]" />
                  <span>TXT</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDownload(selectedReport.id, 'csv')}
                  className={`${btnSecondary} whitespace-nowrap`}
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-[#34D399]" />
                  <span>CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDownload(selectedReport.id, 'json')}
                  className={`${btnSecondary} whitespace-nowrap`}
                >
                  <FileJson className="w-3.5 h-3.5 text-[#E5BC92]" />
                  <span>JSON</span>
                </button>
              </div>
            </div>

            <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#090807] border border-[#2B241D]">
              <button
                type="button"
                onClick={() => setModalTab('details')}
                className={`px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  modalTab === 'details'
                    ? 'bg-[#D4A373]/15 text-[#D4A373]'
                    : 'text-[#A89C8E] hover:text-[#F5F0E8]'
                }`}
              >
                {isAr ? 'إحصائيات البث وكشف الحضور' : 'Stats & Attendance Sheet'}
              </button>
              <button
                type="button"
                onClick={() => setModalTab('share')}
                className={`px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  modalTab === 'share'
                    ? 'bg-[#D4A373]/15 text-[#D4A373]'
                    : 'text-[#A89C8E] hover:text-[#F5F0E8]'
                }`}
              >
                {isAr ? 'رسالة جاهزة للنسخ والإرسال' : 'Ready-to-Send Message'}
              </button>
            </div>

            {modalTab === 'share' ? (
              <div className="space-y-4">

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#090807] border border-[#2B241D]">
                    {(
                      [
                        { id: 'full', ar: 'التقرير الكامل (الاستريم + المودات)', en: 'Full (Stream + Mods)' },
                        { id: 'stream', ar: 'تقرير الاستريم فقط', en: 'Stream Report Only' },
                        { id: 'mods', ar: 'تقرير المودات فقط', en: 'Moderators Report Only' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setShareScope(opt.id)}
                        className={`px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                          shareScope === opt.id
                            ? 'bg-[#D4A373] text-[#0E0D0B] font-semibold'
                            : 'text-[#A89C8E] hover:text-[#F5F0E8]'
                        }`}
                      >
                        {isAr ? opt.ar : opt.en}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopyReport(selectedReport, shareScope, `share-${shareScope}-${selectedReport.id}`)
                      }
                      className={`${btnPrimary} whitespace-nowrap`}
                    >
                      {copiedKey === `share-${shareScope}-${selectedReport.id}` ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{isAr ? 'نسخ الرسالة الجاهزة' : 'Copy Message'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownload(selectedReport.id, 'txt', shareScope)}
                      className={`${btnSecondary} whitespace-nowrap`}
                    >
                      <Download className="w-3.5 h-3.5 text-[#E5BC92]" />
                      <span>{isAr ? 'تحميل ملف TXT' : 'Download TXT'}</span>
                    </button>
                  </div>
                </div>

                <textarea
                  readOnly
                  value={selectedShareText}
                  rows={16}
                  dir={isAr ? 'rtl' : 'ltr'}
                  className="w-full rounded-xl bg-[#0C0A08] border border-[#2E2822] p-4 text-xs sm:text-sm font-mono leading-relaxed text-[#F5F0E8] focus:outline-none focus:border-[#D4A373]"
                />
                <p className="text-xs text-[#9C9287]">
                  {isAr
                    ? 'يمكنك لصق هذا التقرير مباشرةً في مجموعة المودات على ديسكورد أو واتساب أو تليجرام.'
                    : 'Paste this formatted report directly into your Discord, WhatsApp, or Telegram moderator group.'}
                </p>
              </div>
            ) : (
              <>

                <div className="rounded-xl bg-[#110F0D] border border-[#2C2620] overflow-hidden">
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-[#221D18] rtl:sm:divide-x-reverse font-mono tabular-nums">
                    <div className="p-3.5">
                      <div className="text-[11px] text-[#9C9287]">{isAr ? 'ذروة المشاهدين' : 'Peak Viewers'}</div>
                      <div className="mt-1 text-lg font-semibold text-[#34D399]">
                        {selectedReport.peakViewers.toLocaleString('en-US')}
                      </div>
                    </div>
                    <div className="p-3.5">
                      <div className="text-[11px] text-[#9C9287]">{isAr ? 'متوسط المشاهدين' : 'Avg Viewers'}</div>
                      <div className="mt-1 text-lg font-semibold text-[#FAF6F0]">
                        {selectedReport.avgViewers.toLocaleString('en-US')}
                      </div>
                    </div>
                    <div className="p-3.5">
                      <div className="text-[11px] text-[#9C9287]">{isAr ? 'رسائل الشات' : 'Messages'}</div>
                      <div className="mt-1 text-lg font-semibold text-[#FAF6F0]">
                        {selectedReport.totalMessages.toLocaleString('en-US')}
                      </div>
                    </div>
                    <div className="p-3.5">
                      <div className="text-[11px] text-[#9C9287]">{isAr ? 'المشاركون' : 'Chatters'}</div>
                      <div className="mt-1 text-lg font-semibold text-[#FAF6F0]">
                        {selectedReport.uniqueChatters.toLocaleString('en-US')}
                      </div>
                    </div>
                    <div className="p-3.5">
                      <div className="text-[11px] text-[#9C9287]">{isAr ? 'تايم أوت' : 'Timeouts'}</div>
                      <div className="mt-1 text-lg font-semibold text-[#FBBF24]">
                        {selectedReport.timeoutsCount}
                      </div>
                    </div>
                    <div className="p-3.5">
                      <div className="text-[11px] text-[#9C9287]">{isAr ? 'بان / حذف' : 'Bans / Del'}</div>
                      <div className="mt-1 text-lg font-semibold text-[#F87171]">
                        {selectedReport.bansCount} / {selectedReport.deletesCount}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <h4 className="text-sm font-semibold text-[#FAF6F0]">
                    {isAr ? 'كشف حضور وإنجازات المشرفين في هذا البث' : 'Moderator Attendance & Actions Sheet'}
                  </h4>
                  <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
                    <span className="inline-flex items-center gap-1.5 text-[#34D399]">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>
                        {isAr ? `حاضرون: ${selectedReport.presentModsCount}` : `Present: ${selectedReport.presentModsCount}`}
                      </span>
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-[#F87171]">
                      <XCircle className="w-3.5 h-3.5" />
                      <span>
                        {isAr ? `غائبون: ${selectedReport.absentModsCount}` : `Absent: ${selectedReport.absentModsCount}`}
                      </span>
                    </span>
                  </div>
                </div>

                {selectedReport.attendees.length === 0 ? (
                  <EmptyState
                    title={isAr ? 'لا يوجد مشرفون مسجّلون في هذا التقرير' : 'No tracked moderators in this report'}
                  />
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-[#2E2822]">
                    <table className="w-full text-xs text-start border-collapse">
                      <thead>
                        <tr className="bg-[#1C1916] text-[#B2A89C] border-b border-[#2E2822]">
                          <th className="py-2.5 px-3 text-start font-medium">{isAr ? 'المشرف' : 'Moderator'}</th>
                          <th className="py-2.5 px-3 text-start font-medium">{isAr ? 'الحالة' : 'Attendance'}</th>
                          <th className="py-2.5 px-3 text-start font-medium">{isAr ? 'مدة الحضور' : 'Time'}</th>
                          <th className="py-2.5 px-3 text-start font-medium">{isAr ? 'النسبة' : '%'}</th>
                          <th className="py-2.5 px-3 text-start font-medium">{isAr ? 'رسائل' : 'Msgs'}</th>
                          <th className="py-2.5 px-3 text-start font-medium">{isAr ? 'تايم أوت' : 'Timeouts'}</th>
                          <th className="py-2.5 px-3 text-start font-medium">{isAr ? 'بان' : 'Bans'}</th>
                          <th className="py-2.5 px-3 text-start font-medium">{isAr ? 'حذف' : 'Deletes'}</th>
                          <th className="py-2.5 px-3 text-start font-medium">{isAr ? 'فك حظر' : 'Unbans'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#25201B]">
                        {selectedReport.attendees.map((att) => (
                          <tr key={att.moderatorId} className="hover:bg-[#1B1815]">
                            <td className="py-2.5 px-3 font-medium text-[#FAF6F0]">
                              <div>{att.displayName || att.username}</div>
                              <div className="text-[11px] text-[#8C8073] font-mono">@{att.username}</div>
                            </td>
                            <td className="py-2.5 px-3">
                              <StatusText
                                tone={att.attended ? 'positive' : 'danger'}
                                label={att.attended ? (isAr ? 'حاضر' : 'Present') : isAr ? 'غائب' : 'Absent'}
                              />
                            </td>
                            <td className="py-2.5 px-3 font-mono tabular-nums text-[#E8E0D6]">
                              {att.attended ? formatDuration(att.attendedMinutes, isAr) : '0'}
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="flex items-center gap-2 min-w-[80px]">
                                <div className="flex-1 h-1.5 rounded-full bg-[#26211C] overflow-hidden">
                                  <div
                                    className={`h-full rounded-full ${
                                      att.attendancePercent >= 70
                                        ? 'bg-[#34D399]'
                                        : att.attendancePercent >= 35
                                          ? 'bg-[#FBBF24]'
                                          : 'bg-[#F87171]'
                                    }`}
                                    style={{ width: `${Math.min(100, att.attendancePercent)}%` }}
                                  />
                                </div>
                                <span className="font-mono tabular-nums text-[#E8E0D6] w-9 text-end">
                                  {att.attendancePercent}%
                                </span>
                              </div>
                            </td>
                            <td className="py-2.5 px-3 font-mono tabular-nums text-[#CFC7BD]">
                              {att.messagesCount}
                            </td>
                            <td className="py-2.5 px-3 font-mono tabular-nums text-[#FBBF24]">
                              {att.timeoutsCount}
                            </td>
                            <td className="py-2.5 px-3 font-mono tabular-nums text-[#F87171]">
                              {att.bansCount}
                            </td>
                            <td className="py-2.5 px-3 font-mono tabular-nums text-[#E5BC92]">
                              {att.deletesCount}
                            </td>
                            <td className="py-2.5 px-3 font-mono tabular-nums text-[#34D399]">
                              {att.unbansCount}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title={isAr ? 'حذف تقرير البث' : 'Delete Stream Report'}
      >
        <div className="space-y-4 text-sm text-[#D8D0C6]">
          <p>
            {isAr
              ? `هل أنت متأكد من حذف تقرير البث #${deleteTarget?.id}؟ لا يمكن التراجع عن هذه العملية.`
              : `Are you sure you want to permanently delete Stream Report #${deleteTarget?.id}? This action cannot be undone.`}
          </p>
          <div className="flex items-center justify-end gap-2">
            <button type="button" onClick={() => setDeleteTarget(null)} className={btnSecondary}>
              {t.cancel}
            </button>
            <button type="button" disabled={deleting} onClick={handleDelete} className={btnDanger}>
              <Trash2 className="w-3.5 h-3.5" />
              <span>{t.delete}</span>
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
