import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  HardDrive,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  Wrench,
} from 'lucide-react';
import { useI18n } from '../i18n/translations.ts';
import { apiRequest, ApiError } from '../services/api.ts';
import {
  btnDanger,
  btnPrimary,
  btnSecondary,
  ErrorBanner,
  inputBase,
  LoadingBlock,
  Modal,
  PageHeader,
  SectionPanel,
  StatusText,
} from '../components/UiPrimitives.tsx';

interface SettingsData {
  moderatorActiveMinutes: number;
  moderatorInactiveAlertMinutes: number;
  defaultLanguage: 'ar' | 'en';
  categoryCacheTtlMinutes: number;
  webhookReplayWindowSeconds: number;
}

interface EnvDiag {
  nodeEnv: string;
  port: number;
  dataDirConfigured: boolean;
  kickClientIdConfigured: boolean;
  kickClientSecretConfigured: boolean;
  kickRedirectUri: string;
  encryptionKeyConfigured: boolean;
  sessionTtlHours: number;
}

interface StorageStats {
  dbSizeBytes: number;
  walSizeBytes: number;
  totalDiskBytes: number;
  counts: {
    chatMessages: number;
    webhookEvents: number;
    telemetrySamples: number;
    moderationEvents: number;
    moderatorActivities: number;
    streamSessions: number;
    streamReports?: number;
    automodLogs?: number;
    moderators?: number;
  };
}

interface HousekeepingBreakdown {
  auditLogs: number;
  automodLogs: number;
  webhookEvents: number;
  moderationEvents: number;
  moderatorActivities: number;
  modeHistory: number;
  inactiveStreamSessions: number;
  oldStreamReports: number;
  oldTelemetrySamples: number;
  oldChatMessages: number;
  expiredAuthAndCache?: number;
}

interface HousekeepingPreview {
  retentionDays: number;
  cutoffIso: string;
  totalEligibleRows: number;
  breakdown: HousekeepingBreakdown;
}

interface HousekeepingResult {
  retentionDays: number;
  cutoffIso: string;
  totalDeletedRows: number;
  breakdown: HousekeepingBreakdown;
  bytesBefore: number;
  bytesAfter: number;
  bytesReclaimed: number;
  vacuumed: boolean;
  executedAt: string;
}

const HOST_LIMIT_BYTES = 1024 * 1024 * 1024;

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function SettingsPage({
  canManage,
  isOwner = false,
  onToast,
}: {
  canManage: boolean;
  isOwner?: boolean;
  onToast: (tone: 'success' | 'error' | 'warning' | 'info', msg: string) => void;
}) {
  const { t, lang, setLang, formatDateTime } = useI18n();
  const isAr = lang === 'ar';
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const [envDiag, setEnvDiag] = useState<EnvDiag | null>(null);
  const [storage, setStorage] = useState<StorageStats | null>(null);
  const [housekeepingPreview, setHousekeepingPreview] = useState<HousekeepingPreview | null>(null);
  const [lastHousekeeping, setLastHousekeeping] = useState<HousekeepingResult | null>(null);
  const [housekeepingConfirmOpen, setHousekeepingConfirmOpen] = useState(false);
  const [runningHousekeeping, setRunningHousekeeping] = useState(false);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [res, storageRes, previewRes] = await Promise.all([
        apiRequest<{ settings: SettingsData; environmentDiagnostics: EnvDiag }>('/api/settings'),
        apiRequest<{ storage: StorageStats }>('/api/storage/stats').catch(() => null),
        isOwner
          ? apiRequest<{ preview: HousekeepingPreview; storage: StorageStats }>(
              '/api/storage/housekeeping/preview?retentionDays=30'
            ).catch(() => null)
          : Promise.resolve(null),
      ]);
      setSettings(res.settings);
      setEnvDiag(res.environmentDiagnostics);
      if (previewRes?.preview) setHousekeepingPreview(previewRes.preview);
      if (previewRes?.storage) {
        setStorage(previewRes.storage);
      } else if (storageRes?.storage) {
        setStorage(storageRes.storage);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load settings');
    } finally {
      setLoading(false);
    }
  }, [isOwner]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    setError(null);
    try {
      const res = await apiRequest<{ settings: SettingsData }>('/api/settings', {
        method: 'PATCH',
        body: settings,
      });
      setSettings(res.settings);
      setLang(res.settings.defaultLanguage);
      onToast('success', t.settings.savedSuccess);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Failed to save settings';
      setError(msg);
      onToast('error', msg);
    } finally {
      setSaving(false);
    }
  };

  const handleCleanupStorage = async () => {
    setCleaning(true);
    try {
      const res = await apiRequest<{
        cleanup: {
          deletedChatMessages: number;
          deletedWebhookEvents: number;
          deletedTelemetrySamples: number;
          vacuumed: boolean;
        };
        storage: StorageStats;
      }>('/api/storage/cleanup', { method: 'POST' });
      setStorage(res.storage);
      onToast(
        'success',
        isAr
          ? `تم تنظيف المساحة: حذف ${res.cleanup.deletedChatMessages} رسالة شات و ${res.cleanup.deletedWebhookEvents} سجل Webhook قديم.`
          : `Storage cleaned: removed ${res.cleanup.deletedChatMessages} chat messages and ${res.cleanup.deletedWebhookEvents} old webhook logs.`
      );
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Failed to clean storage');
    } finally {
      setCleaning(false);
    }
  };

  const handleRunHousekeeping = async () => {
    setRunningHousekeeping(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        result: HousekeepingResult;
        preview: HousekeepingPreview;
        storage: StorageStats;
      }>('/api/storage/housekeeping', {
        method: 'POST',
        body: { retentionDays: 30 },
      });
      setLastHousekeeping(res.result);
      setHousekeepingPreview(res.preview);
      setStorage(res.storage);
      setHousekeepingConfirmOpen(false);
      onToast(
        'success',
        isAr
          ? `اكتملت صيانة التنظيف (أقدم من 30 يوماً): تم حذف ${res.result.totalDeletedRows.toLocaleString('en-US')} سجل واستعادة ${formatBytes(res.result.bytesReclaimed)}.`
          : `Housekeeping complete (>30 days): removed ${res.result.totalDeletedRows.toLocaleString('en-US')} records and reclaimed ${formatBytes(res.result.bytesReclaimed)}.`
      );
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Housekeeping task failed');
    } finally {
      setRunningHousekeeping(false);
    }
  };

  const handleResetTestData = async () => {
    setResetting(true);
    try {
      const res = await apiRequest<{
        reset: {
          preservedModeratorsCount: number;
          deletedModerationEvents: number;
          deletedStreamSessions: number;
          deletedStreamReports: number;
          deletedChatMessages: number;
        };
        storage: StorageStats;
      }>('/api/storage/reset-test-data', { method: 'POST' });
      setStorage(res.storage);
      setResetOpen(false);
      onToast(
        'success',
        isAr
          ? `تم تصفير جميع بيانات التجربة (بان/تايم/سجلات/بثوث) وتقليص القاعدة مع الاحتفاظ بـ ${res.reset.preservedModeratorsCount} مشرف.`
          : `All test data wiped & compacted while preserving ${res.reset.preservedModeratorsCount} tracked moderators.`
      );
      if (isOwner) {
        const previewRes = await apiRequest<{ preview: HousekeepingPreview }>(
          '/api/storage/housekeeping/preview?retentionDays=30'
        ).catch(() => null);
        if (previewRes?.preview) setHousekeepingPreview(previewRes.preview);
      }
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Failed to reset test data');
    } finally {
      setResetting(false);
    }
  };

  const dbUsagePct = storage
    ? Math.min(100, Math.round((storage.totalDiskBytes / HOST_LIMIT_BYTES) * 10000) / 100)
    : 0;

  const eligibleLogsCount = housekeepingPreview
    ? housekeepingPreview.breakdown.auditLogs +
      housekeepingPreview.breakdown.automodLogs +
      housekeepingPreview.breakdown.webhookEvents +
      housekeepingPreview.breakdown.moderationEvents +
      housekeepingPreview.breakdown.moderatorActivities +
      housekeepingPreview.breakdown.modeHistory
    : 0;

  const eligibleSnapshotsCount = housekeepingPreview
    ? housekeepingPreview.breakdown.inactiveStreamSessions +
      housekeepingPreview.breakdown.oldStreamReports +
      housekeepingPreview.breakdown.oldTelemetrySamples +
      housekeepingPreview.breakdown.oldChatMessages
    : 0;

  return (
    <div className="space-y-6">
      <PageHeader title={t.settings.title} subtitle={t.settings.subtitle} />

      {error && (
        <div>
          <ErrorBanner message={error} onRetry={load} retryLabel={t.retry} />
        </div>
      )}

      {loading || !settings || !envDiag ? (
        <LoadingBlock label={t.loading} />
      ) : (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <SectionPanel title={t.settings.title}>
              <form onSubmit={handleSave} className="space-y-4 text-xs">
                <div>
                  <label className="block text-[#A89C8E] mb-1.5">{t.settings.activeWindowLabel}</label>
                  <input
                    type="number"
                    min={1}
                    max={120}
                    disabled={!canManage}
                    value={settings.moderatorActiveMinutes}
                    onChange={(e) =>
                      setSettings({ ...settings, moderatorActiveMinutes: Number(e.target.value) })
                    }
                    className={inputBase}
                  />
                </div>

                <div>
                  <label className="block text-[#A89C8E] mb-1.5">{t.settings.inactiveAlertLabel}</label>
                  <input
                    type="number"
                    min={2}
                    max={1440}
                    disabled={!canManage}
                    value={settings.moderatorInactiveAlertMinutes}
                    onChange={(e) =>
                      setSettings({ ...settings, moderatorInactiveAlertMinutes: Number(e.target.value) })
                    }
                    className={inputBase}
                  />
                </div>

                <div>
                  <label className="block text-[#A89C8E] mb-1.5">{t.settings.defaultLangLabel}</label>
                  <select
                    disabled={!canManage}
                    value={settings.defaultLanguage}
                    onChange={(e) => setSettings({ ...settings, defaultLanguage: e.target.value as 'ar' | 'en' })}
                    className={inputBase}
                  >
                    <option value="ar">العربية (RTL)</option>
                    <option value="en">English (LTR)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[#A89C8E] mb-1.5">{t.settings.categoryTtlLabel}</label>
                  <input
                    type="number"
                    min={5}
                    max={1440}
                    disabled={!canManage}
                    value={settings.categoryCacheTtlMinutes}
                    onChange={(e) =>
                      setSettings({ ...settings, categoryCacheTtlMinutes: Number(e.target.value) })
                    }
                    className={inputBase}
                  />
                </div>

                <div>
                  <label className="block text-[#A89C8E] mb-1.5">{t.settings.replayWindowLabel}</label>
                  <input
                    type="number"
                    min={30}
                    max={1800}
                    disabled={!canManage}
                    value={settings.webhookReplayWindowSeconds}
                    onChange={(e) =>
                      setSettings({ ...settings, webhookReplayWindowSeconds: Number(e.target.value) })
                    }
                    className={inputBase}
                  />
                </div>

                {canManage && (
                  <div className="pt-2">
                    <button type="submit" disabled={saving} className={btnPrimary}>
                      <Save className="w-3.5 h-3.5" />
                      <span>{saving ? t.loading : t.save}</span>
                    </button>
                  </div>
                )}
              </form>
            </SectionPanel>

            <SectionPanel title={t.settings.envTitle}>
              <div className="divide-y divide-[#221D18] text-xs">
                {[
                  { key: 'NODE_ENV', value: envDiag.nodeEnv, ok: true },
                  { key: 'PORT', value: String(envDiag.port), ok: true },
                  {
                    key: 'DATA_DIR',
                    value: envDiag.dataDirConfigured ? t.settings.configured : t.settings.notConfigured,
                    ok: envDiag.dataDirConfigured,
                  },
                  {
                    key: 'KICK_CLIENT_ID',
                    value: envDiag.kickClientIdConfigured ? t.settings.configured : t.settings.notConfigured,
                    ok: envDiag.kickClientIdConfigured,
                  },
                  {
                    key: 'KICK_CLIENT_SECRET',
                    value: envDiag.kickClientSecretConfigured ? t.settings.configured : t.settings.notConfigured,
                    ok: envDiag.kickClientSecretConfigured,
                  },
                  {
                    key: 'ENCRYPTION_KEY',
                    value: envDiag.encryptionKeyConfigured ? t.settings.configured : t.settings.notConfigured,
                    ok: envDiag.encryptionKeyConfigured,
                  },
                  { key: 'SESSION_TTL_HOURS', value: `${envDiag.sessionTtlHours}h`, ok: true },
                ].map((item) => (
                  <div key={item.key} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                    <span className="font-mono text-[#A89C8E]">{item.key}</span>
                    <StatusText tone={item.ok ? 'positive' : 'warning'} label={item.value} />
                  </div>
                ))}
              </div>
            </SectionPanel>
          </div>

          {isOwner && (
            <SectionPanel
              title={isAr ? 'الصيانة والتنظيف الدوري (Housekeeping — أقدم من 30 يوماً)' : 'Maintenance & 30-Day Housekeeping'}
              subtitle={
                isAr
                  ? 'مخصص لمالك النظام فقط — يحذف السجلات القديمة ولقطات البثوث المنتهية الأقدم من 30 يوماً مع ضغط القاعدة للحفاظ على حد مساحة 1 GB.'
                  : 'Owner-only maintenance task — purges logs and inactive stream snapshots older than 30 days and compacts SQLite to stay well under the 1 GB disk limit.'
              }
              action={
                <button
                  type="button"
                  disabled={runningHousekeeping}
                  onClick={() => setHousekeepingConfirmOpen(true)}
                  className={`${btnPrimary} whitespace-nowrap`}
                >
                  <Wrench className="w-3.5 h-3.5" />
                  <span>
                    {runningHousekeeping
                      ? t.loading
                      : isAr
                        ? 'تشغيل صيانة التنظيف (> 30 يوماً)'
                        : 'Run Housekeeping (> 30 Days)'}
                  </span>
                </button>
              }
            >
              <div className="space-y-4">

                {storage && (
                  <div className="space-y-1.5 text-xs font-mono tabular-nums">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[#A89C8E]">
                        {isAr ? 'استهلاك قاعدة البيانات من حد 1 GB' : 'Database Footprint vs 1 GB Limit'}
                      </span>
                      <span className="text-[#FAF6F0]">
                        {formatBytes(storage.totalDiskBytes)}{' '}
                        <span className="text-[#84786B]">/ 1,024 MB ({dbUsagePct.toFixed(2)}%)</span>
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-[#1C1814] overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          dbUsagePct >= 75 ? 'bg-[#F87171]' : dbUsagePct >= 40 ? 'bg-[#FBBF24]' : 'bg-[#34D399]'
                        }`}
                        style={{ width: `${Math.max(1, dbUsagePct)}%` }}
                      />
                    </div>
                  </div>
                )}

                {housekeepingPreview && (
                  <div className="rounded-xl bg-[#110F0D] border border-[#2B241D] overflow-hidden">
                    <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#221D18] rtl:sm:divide-x-reverse font-mono tabular-nums text-xs">
                      <div className="p-4">
                        <div className="text-[#9A8F83]">
                          {isAr ? 'إجمالي السجلات المؤهلة للحذف' : 'Total Eligible (> 30 Days)'}
                        </div>
                        <div className="mt-1.5 text-xl font-semibold text-[#E5BC92]">
                          {housekeepingPreview.totalEligibleRows.toLocaleString('en-US')}
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#84786B]">
                          {isAr ? 'أقدم من:' : 'Older than:'} {formatDateTime(housekeepingPreview.cutoffIso)}
                        </div>
                      </div>
                      <div className="p-4">
                        <div className="text-[#9A8F83]">
                          {isAr ? 'السجلات القديمة (Logs)' : 'Aged Logs (> 30 Days)'}
                        </div>
                        <div className="mt-1.5 text-xl font-semibold text-[#FAF6F0]">
                          {eligibleLogsCount.toLocaleString('en-US')}
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#84786B]">
                          {isAr
                            ? `تدقيق ${housekeepingPreview.breakdown.auditLogs} · AutoMod ${housekeepingPreview.breakdown.automodLogs} · أحداث ${housekeepingPreview.breakdown.moderationEvents + housekeepingPreview.breakdown.moderatorActivities}`
                            : `Audit ${housekeepingPreview.breakdown.auditLogs} · AutoMod ${housekeepingPreview.breakdown.automodLogs} · Mod Logs ${housekeepingPreview.breakdown.moderationEvents + housekeepingPreview.breakdown.moderatorActivities}`}
                        </div>
                      </div>
                      <div className="p-4">
                        <div className="text-[#9A8F83]">
                          {isAr ? 'لقطات البثوث غير النشطة' : 'Inactive Stream Snapshots'}
                        </div>
                        <div className="mt-1.5 text-xl font-semibold text-[#FAF6F0]">
                          {eligibleSnapshotsCount.toLocaleString('en-US')}
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#84786B]">
                          {isAr
                            ? `جلسات ${housekeepingPreview.breakdown.inactiveStreamSessions} · تقارير ${housekeepingPreview.breakdown.oldStreamReports} · قراءات ${housekeepingPreview.breakdown.oldTelemetrySamples}`
                            : `Sessions ${housekeepingPreview.breakdown.inactiveStreamSessions} · Reports ${housekeepingPreview.breakdown.oldStreamReports} · Telemetry ${housekeepingPreview.breakdown.oldTelemetrySamples}`}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-t border-[#221D18] bg-[#14120F] text-xs text-[#9A8F83]">
                      <span className="inline-flex items-center gap-1.5 text-[#34D399]">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>
                          {isAr
                            ? 'يُحافظ بالكامل على البث المباشر الحالي، بيانات آخر 30 يوماً، أسماء المودات، الحسابات، والقواعد.'
                            : 'Preserves active live streams, the last 30 days of records, tracked moderators, accounts & AutoMod rules.'}
                        </span>
                      </span>
                      <span className="font-mono tabular-nums text-[#84786B]">
                        {isAr ? 'يشمل SQLite VACUUM تلقائي' : 'Includes automatic SQLite VACUUM'}
                      </span>
                    </div>
                  </div>
                )}

                {lastHousekeeping && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#122017] border border-[#1E4D30] px-4 py-3 text-xs text-[#BBF7D0] font-mono tabular-nums">
                    <div className="inline-flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-[#34D399] shrink-0" />
                      <span>
                        {isAr
                          ? `آخر تشغيل (${formatDateTime(lastHousekeeping.executedAt)}): حذف ${lastHousekeeping.totalDeletedRows.toLocaleString('en-US')} سجل قديم`
                          : `Last run (${formatDateTime(lastHousekeeping.executedAt)}): pruned ${lastHousekeeping.totalDeletedRows.toLocaleString('en-US')} aged records`}
                      </span>
                    </div>
                    <span>
                      {isAr ? 'المساحة المستعادة:' : 'Reclaimed:'}{' '}
                      <strong>{formatBytes(lastHousekeeping.bytesReclaimed)}</strong>
                      {lastHousekeeping.vacuumed ? ' · VACUUM' : ''}
                    </span>
                  </div>
                )}
              </div>
            </SectionPanel>
          )}

          {storage && (
            <SectionPanel
              title={isAr ? 'إدارة المساحة وتوفير التخزين (اقتصاد 1 GB)' : 'Storage & 1 GB Disk Economy'}
              subtitle={
                isAr
                  ? 'يتم حذف رسائل الشات وقراءات البث المنتهي تلقائياً بعد حفظ التقرير وتقليص قاعدة البيانات بـ VACUUM لتوفير أقصى مساحة على الاستضافة.'
                  : 'Chat messages & raw ended-stream telemetry are automatically purged after archiving each compact Stream Report, followed by SQLite VACUUM.'
              }
              action={
                canManage ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={cleaning}
                      onClick={handleCleanupStorage}
                      className={`${btnSecondary} whitespace-nowrap`}
                    >
                      <Trash2 className="w-3.5 h-3.5 text-[#E5BC92]" />
                      <span>
                        {cleaning
                          ? t.loading
                          : isAr
                            ? 'تنظيف المؤقت الآن'
                            : 'Clean Temp Data'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setResetOpen(true)}
                      className={`${btnDanger} whitespace-nowrap`}
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>
                        {isAr ? 'تصفير بيانات التجربة (مع حفظ المودات)' : 'Reset Test Data (Keep Mods)'}
                      </span>
                    </button>
                  </div>
                ) : undefined
              }
            >
              <div className="rounded-xl bg-[#110F0D] border border-[#2B251F] overflow-hidden">
                <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 divide-x divide-[#221D18] rtl:divide-x-reverse text-xs font-mono tabular-nums">
                  <div className="p-3.5">
                    <div className="flex items-center gap-1.5 text-[#9A8F83] mb-1 font-sans">
                      <HardDrive className="w-3.5 h-3.5 text-[#D4A373]" />
                      <span>{isAr ? 'حجم قاعدة البيانات' : 'Database Size'}</span>
                    </div>
                    <div className="text-sm font-semibold text-[#FAF6F0]">
                      {formatBytes(storage.totalDiskBytes)}
                    </div>
                  </div>
                  <div className="p-3.5">
                    <div className="text-[#9A8F83] mb-1 font-sans">{isAr ? 'المشرفون المحفوظون' : 'Saved Moderators'}</div>
                    <div className="text-sm font-semibold text-[#34D399]">
                      {(storage.counts.moderators ?? 0).toLocaleString('en-US')}
                    </div>
                  </div>
                  <div className="p-3.5">
                    <div className="text-[#9A8F83] mb-1 font-sans">{isAr ? 'أحداث البان والتايم' : 'Mod Events'}</div>
                    <div className="text-sm font-semibold text-[#FAF6F0]">
                      {storage.counts.moderationEvents.toLocaleString('en-US')}
                    </div>
                  </div>
                  <div className="p-3.5">
                    <div className="text-[#9A8F83] mb-1 font-sans">{isAr ? 'تقارير البثوث' : 'Stream Reports'}</div>
                    <div className="text-sm font-semibold text-[#E5BC92]">
                      {(storage.counts.streamReports ?? 0).toLocaleString('en-US')}
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 divide-x divide-[#221D18] rtl:divide-x-reverse border-t border-[#221D18] text-xs font-mono tabular-nums">
                  <div className="p-3.5">
                    <div className="text-[#9A8F83] mb-1 font-sans">{isAr ? 'رسائل الشات المخزنة' : 'Stored Chat Rows'}</div>
                    <div className="text-sm font-semibold text-[#FAF6F0]">
                      {storage.counts.chatMessages.toLocaleString('en-US')}
                    </div>
                  </div>
                  <div className="p-3.5">
                    <div className="text-[#9A8F83] mb-1 font-sans">{isAr ? 'قراءات المشاهدين' : 'Telemetry Samples'}</div>
                    <div className="text-sm font-semibold text-[#FAF6F0]">
                      {storage.counts.telemetrySamples.toLocaleString('en-US')}
                    </div>
                  </div>
                  <div className="p-3.5">
                    <div className="text-[#9A8F83] mb-1 font-sans">{isAr ? 'سجلات Webhook' : 'Webhook Logs'}</div>
                    <div className="text-sm font-semibold text-[#FAF6F0]">
                      {storage.counts.webhookEvents.toLocaleString('en-US')}
                    </div>
                  </div>
                  <div className="p-3.5">
                    <div className="text-[#9A8F83] mb-1 font-sans">{isAr ? 'جلسات البثوث' : 'Recorded Streams'}</div>
                    <div className="text-sm font-semibold text-[#FAF6F0]">
                      {storage.counts.streamSessions.toLocaleString('en-US')}
                    </div>
                  </div>
                </div>
              </div>
            </SectionPanel>
          )}

          <Modal
            open={housekeepingConfirmOpen}
            onClose={() => !runningHousekeeping && setHousekeepingConfirmOpen(false)}
            title={isAr ? 'تأكيد تشغيل صيانة التنظيف (أقدم من 30 يوماً)' : 'Confirm 30-Day Housekeeping Task'}
          >
            <div className="space-y-4 text-xs leading-relaxed text-[#D8D0C6]">
              <p>
                {isAr
                  ? 'ستقوم هذه المهمة بحذف جميع السجلات (التدقيق، AutoMod، Webhooks، النشاطات) ولقطات البثوث غير النشطة الأقدم من 30 يوماً ثم تنفيذ SQLite VACUUM لتقليص حجم الملف الفعلي على القرص.'
                  : 'This maintenance task will permanently remove logs (audit, AutoMod, webhook, moderation activity) and inactive stream snapshots older than 30 days, then run SQLite VACUUM to reclaim disk space.'}
              </p>

              {housekeepingPreview && (
                <div className="rounded-xl bg-[#110F0D] border border-[#2B241D] p-3.5 space-y-2 font-mono tabular-nums">
                  <div className="flex items-center justify-between text-[#FAF6F0]">
                    <span>{isAr ? 'السجلات المؤهلة للحذف (> 30 يوماً)' : 'Eligible rows (> 30 days)'}</span>
                    <strong className="text-[#E5BC92]">
                      {housekeepingPreview.totalEligibleRows.toLocaleString('en-US')}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between text-[#A89C8E]">
                    <span>{isAr ? 'السجلات القديمة (Logs)' : 'Aged logs'}</span>
                    <span>{eligibleLogsCount.toLocaleString('en-US')}</span>
                  </div>
                  <div className="flex items-center justify-between text-[#A89C8E]">
                    <span>{isAr ? 'لقطات البثوث المنتهية' : 'Inactive stream snapshots'}</span>
                    <span>{eligibleSnapshotsCount.toLocaleString('en-US')}</span>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={runningHousekeeping}
                  onClick={() => setHousekeepingConfirmOpen(false)}
                  className={btnSecondary}
                >
                  {t.cancel}
                </button>
                <button
                  type="button"
                  disabled={runningHousekeeping}
                  onClick={handleRunHousekeeping}
                  className={btnPrimary}
                >
                  <Wrench className="w-3.5 h-3.5" />
                  <span>
                    {runningHousekeeping
                      ? t.loading
                      : isAr
                        ? 'تشغيل التنظيف الآن'
                        : 'Run Housekeeping Now'}
                  </span>
                </button>
              </div>
            </div>
          </Modal>

          <Modal
            open={resetOpen}
            onClose={() => !resetting && setResetOpen(false)}
            title={isAr ? 'تصفير بيانات التجربة (مع حفظ أسماء المودات)' : 'Reset Test Data (Keep Moderators)'}
          >
            <div className="space-y-4 text-xs leading-relaxed text-[#D8D0C6]">
              <div className="flex items-start gap-3 p-3.5 rounded-xl bg-[#261617] border border-[#7F1D1D] text-[#FECACA]">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#F87171]" />
                <div>
                  <div className="font-semibold mb-1">
                    {isAr ? 'سيتم حذف البيانات التجريبية التالية نهائياً:' : 'The following trial/test records will be wiped:'}
                  </div>
                  <ul className="list-disc list-inside space-y-0.5 opacity-90">
                    <li>{isAr ? 'جميع أحداث البان والتايم أوت وحذف الرسائل التجريبية' : 'All moderation events (bans, timeouts, deletes)'}</li>
                    <li>{isAr ? 'سجلات نشاط المشرفين وحضور البثوث السابقة وتقارير التجربة' : 'Moderator activity logs, stream sessions & test reports'}</li>
                    <li>{isAr ? 'جميع رسائل الشات وقراءات المشاهدين وسجلات Webhook و AutoMod' : 'All chat rows, viewer telemetry, webhook & AutoMod logs'}</li>
                    <li>{isAr ? 'تصفير عدّادات المشرفين إلى 0 ليبدأوا من جديد بشكل نظيف' : 'Reset moderator counters to 0 for a fresh start'}</li>
                  </ul>
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-[#122017] border border-[#1E4D30] text-[#BBF7D0]">
                <div className="font-semibold mb-1">
                  {isAr ? 'سيتم الاحتفاظ بالكامل بـ:' : '100% Preserved:'}
                </div>
                <ul className="list-disc list-inside space-y-0.5 opacity-90">
                  <li>{isAr ? 'أسماء ومعرّفات جميع المشرفين المسجّلين (Moderators)' : 'All tracked moderator names, Kick IDs, avatars & notes'}</li>
                  <li>{isAr ? 'حسابات لوحة التحكم وربط Kick OAuth والقناة المستهدفة' : 'Dashboard users, Kick OAuth connection & target channel'}</li>
                  <li>{isAr ? 'أوضاع البث (Stream Modes) وقواعد كلمات AutoMod والإعدادات' : 'Stream Modes, AutoMod word rules & system settings'}</li>
                </ul>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={resetting}
                  onClick={() => setResetOpen(false)}
                  className={btnSecondary}
                >
                  {t.cancel}
                </button>
                <button
                  type="button"
                  disabled={resetting}
                  onClick={handleResetTestData}
                  className={btnDanger}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>
                    {resetting
                      ? t.loading
                      : isAr
                        ? 'تأكيد التصفير وحفظ أسماء المودات'
                        : 'Confirm Reset & Keep Moderators'}
                  </span>
                </button>
              </div>
            </div>
          </Modal>
        </>
      )}
    </div>
  );
}
