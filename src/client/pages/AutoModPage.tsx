import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Bot,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  FlaskConical,
  Link2,
  ListPlus,
  MessageSquareWarning,
  Plus,
  Power,
  RefreshCw,
  Repeat,
  Save,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Type,
  UserX,
  Zap,
} from 'lucide-react';
import { useI18n, type PageId } from '../i18n/translations.ts';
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
  StatMetric,
  StatusText,
  type ToastItem,
} from '../components/UiPrimitives.tsx';
import {
  WebhookStatusBar,
  type PusherChatDiagnostics,
  type WebhookDiagnostics,
} from '../components/WebhookStatusBar.tsx';

type AutoModAction = 'DELETE' | 'TIMEOUT' | 'BAN';
type WordMatchMode = 'CONTAINS' | 'EXACT_WORD' | 'REGEX';
type AutoModRuleKind = 'WORD' | 'NAME' | 'ALLOW';
type AutoModRuleType =
  | 'WORD_RULE'
  | 'NAME_RULE'
  | 'FLOOD_SPAM'
  | 'DUPLICATE_SPAM'
  | 'LINKS'
  | 'CAPS'
  | 'REPEAT_CHARS';

interface SpamFilterConfig {
  enabled: boolean;
  action: AutoModAction;
  durationMinutes: number;
  deleteMessage: boolean;
  reason: string;
}

interface AutoModConfig {
  enabled: boolean;
  exemptModerators: boolean;
  exemptVips: boolean;
  exemptSubscribers: boolean;
  flood: SpamFilterConfig & { maxMessages: number; windowSeconds: number };
  duplicate: SpamFilterConfig & { maxRepeats: number; windowSeconds: number };
  links: SpamFilterConfig & { allowedDomains: string[] };
  caps: SpamFilterConfig & { minLength: number; minPercent: number };
  repeatChars: SpamFilterConfig & { maxConsecutive: number };
}

interface AutoModWordRule {
  id: number;
  ruleKind: AutoModRuleKind;
  pattern: string;
  matchMode: WordMatchMode;
  action: AutoModAction;
  durationMinutes: number | null;
  deleteMessage: boolean;
  reason: string | null;
  warningReply: string | null;
  isEnabled: boolean;
  triggerCount: number;
  lastTriggeredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface AutoModLogEntry {
  id: number;
  broadcasterUserId: string;
  messageId: string | null;
  senderKickId: string;
  senderUsername: string;
  messageContent: string;
  ruleType: AutoModRuleType;
  ruleLabel: string;
  actionTaken: AutoModAction;
  durationMinutes: number | null;
  reason: string | null;
  result: 'SUCCESS' | 'FAILED';
  errorMessage: string | null;
  occurredAt: string;
}

interface AutoModStats {
  totalTriggered: number;
  triggered24h: number;
  activeWordRules: number;
  activeNameRules?: number;
  activeAllowRules?: number;
  activeSpamFilters: number;
}

interface AutoModMatch {
  ruleType: AutoModRuleType;
  ruleKind?: AutoModRuleKind;
  ruleId?: number;
  ruleLabel: string;
  matchedToken?: string;
  action: AutoModAction;
  durationMinutes: number | null;
  deleteMessage: boolean;
  reason: string;
  warningReply?: string | null;
}

interface AutoModKickReadiness {
  connected: boolean;
  kickUsername: string | null;
  isExpired: boolean;
  hasDeleteMessageScope: boolean;
  hasBanScope: boolean;
  hasChatWriteScope: boolean;
}

interface AutoModResponse {
  config: AutoModConfig;
  wordRules: AutoModWordRule[];
  logs: AutoModLogEntry[];
  stats: AutoModStats;
  webhookUrl?: string;
  webhookDiagnostics?: WebhookDiagnostics;
  pusherDiagnostics?: PusherChatDiagnostics;
  kickReadiness?: AutoModKickReadiness;
}

interface WordFormState {
  id?: number;
  ruleKind: AutoModRuleKind;
  pattern: string;
  matchMode: WordMatchMode;
  action: AutoModAction;
  durationMinutes: number;
  deleteMessage: boolean;
  reason: string;
  warningReply: string;
  isEnabled: boolean;
}

const EMPTY_WORD_FORM: WordFormState = {
  ruleKind: 'WORD',
  pattern: '',
  matchMode: 'EXACT_WORD',
  action: 'TIMEOUT',
  durationMinutes: 10,
  deleteMessage: true,
  reason: '',
  warningReply: '',
  isEnabled: true,
};

function Switch({
  checked,
  disabled,
  onChange,
  label,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="inline-flex items-center gap-2.5 disabled:opacity-50 cursor-pointer select-none"
    >
      <span
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
          checked ? 'bg-[#D4A373]/25 border-[#D4A373]' : 'bg-[#090807] border-[#352C24]'
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 rounded-full transition-transform ${
            checked
              ? 'bg-[#D4A373] translate-x-4 rtl:-translate-x-4'
              : 'bg-[#73685C] translate-x-0.5 rtl:-translate-x-0.5'
          }`}
        />
      </span>
      {label && <span className="text-xs text-[#F5F0E8]">{label}</span>}
    </button>
  );
}

export function AutoModPage({
  canManage,
  onNavigate,
  onToast,
  refreshSignal,
}: {
  canManage: boolean;
  onNavigate?: (page: PageId) => void;
  onToast: (tone: ToastItem['tone'], msg: string) => void;
  refreshSignal: number;
}) {
  const { lang, formatDateTime, t } = useI18n();
  const isAr = lang === 'ar';

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [config, setConfig] = useState<AutoModConfig | null>(null);
  const [allowedDomainsText, setAllowedDomainsText] = useState('');
  const [wordRules, setWordRules] = useState<AutoModWordRule[]>([]);
  const [logs, setLogs] = useState<AutoModLogEntry[]>([]);
  const [stats, setStats] = useState<AutoModStats>({
    totalTriggered: 0,
    triggered24h: 0,
    activeWordRules: 0,
    activeNameRules: 0,
    activeAllowRules: 0,
    activeSpamFilters: 0,
  });
  const [webhookUrl, setWebhookUrl] = useState<string | undefined>(undefined);
  const [webhookDiagnostics, setWebhookDiagnostics] = useState<WebhookDiagnostics | undefined>(undefined);
  const [pusherDiagnostics, setPusherDiagnostics] = useState<PusherChatDiagnostics | undefined>(undefined);
  const [kickReadiness, setKickReadiness] = useState<AutoModKickReadiness | undefined>(undefined);

  const [savingConfig, setSavingConfig] = useState(false);
  const [togglingMaster, setTogglingMaster] = useState(false);
  const [activeListTab, setActiveListTab] = useState<AutoModRuleKind>('WORD');

  const [wordModalOpen, setWordModalOpen] = useState(false);
  const [wordForm, setWordForm] = useState<WordFormState>(EMPTY_WORD_FORM);
  const [savingWord, setSavingWord] = useState(false);
  const [wordModalError, setWordModalError] = useState<string | null>(null);

  const [bulkModalOpen, setBulkModalOpen] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const [bulkMatchMode, setBulkMatchMode] = useState<WordMatchMode>('EXACT_WORD');
  const [bulkAction, setBulkAction] = useState<AutoModAction>('DELETE');
  const [bulkDuration, setBulkDuration] = useState(10);
  const [bulkReason, setBulkReason] = useState('');
  const [savingBulk, setSavingBulk] = useState(false);

  const [starterModalOpen, setStarterModalOpen] = useState(false);
  const [starterAction, setStarterAction] = useState<AutoModAction>('DELETE');
  const [starterDuration, setStarterDuration] = useState(10);
  const [importingStarter, setImportingStarter] = useState(false);

  const [testMessage, setTestMessage] = useState('');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    matched: boolean;
    match: AutoModMatch | null;
    matchedToken: string | null;
    tokens: string[];
    masterEnabled: boolean;
  } | null>(null);

  const loadData = useCallback(async () => {
    try {
      setError(null);
      const res = await apiRequest<AutoModResponse>('/api/automod');
      setConfig(res.config);
      setAllowedDomainsText(res.config.links.allowedDomains.join(', '));
      setWordRules(res.wordRules);
      setLogs(res.logs);
      setStats(res.stats);
      setWebhookUrl(res.webhookUrl);
      setWebhookDiagnostics(res.webhookDiagnostics);
      setPusherDiagnostics(res.pusherDiagnostics);
      setKickReadiness(res.kickReadiness);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : isAr
            ? 'تعذر تحميل إعدادات البوت التلقائي'
            : 'Failed to load AutoMod settings'
      );
    } finally {
      setLoading(false);
    }
  }, [isAr]);

  useEffect(() => {
    loadData();
  }, [loadData, refreshSignal]);

  const handleToggleMaster = async (nextEnabled: boolean) => {
    if (!canManage || !config) return;
    setTogglingMaster(true);
    try {
      const res = await apiRequest<{ config: AutoModConfig; stats: AutoModStats }>('/api/automod/config', {
        method: 'PATCH',
        body: { enabled: nextEnabled },
      });
      setConfig(res.config);
      setStats(res.stats);
      onToast(
        'success',
        nextEnabled
          ? isAr
            ? 'تم تشغيل البوت التلقائي (AutoMod) بنجاح'
            : 'AutoMod Bot is now ACTIVE'
          : isAr
            ? 'تم إيقاف البوت التلقائي مؤقتاً'
            : 'AutoMod Bot has been paused'
      );
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Failed to update AutoMod state');
    } finally {
      setTogglingMaster(false);
    }
  };

  const handleSaveConfig = async () => {
    if (!canManage || !config) return;
    setSavingConfig(true);
    try {
      const parsedDomains = allowedDomainsText
        .split(/[,\n]+/)
        .map((d) => d.trim())
        .filter(Boolean);

      const payload: AutoModConfig = {
        ...config,
        links: {
          ...config.links,
          allowedDomains: parsedDomains,
        },
      };

      const res = await apiRequest<{ config: AutoModConfig; stats: AutoModStats }>('/api/automod/config', {
        method: 'PATCH',
        body: payload,
      });
      setConfig(res.config);
      setAllowedDomainsText(res.config.links.allowedDomains.join(', '));
      setStats(res.stats);
      onToast('success', isAr ? 'تم حفظ إعدادات الحماية من السبام والاستثناءات' : 'Anti-spam filters & exemptions saved');
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Failed to save AutoMod configuration');
    } finally {
      setSavingConfig(false);
    }
  };

  const openCreateWordModal = (kind: AutoModRuleKind = activeListTab) => {
    setWordForm({
      ...EMPTY_WORD_FORM,
      ruleKind: kind,
      action: kind === 'ALLOW' ? 'DELETE' : 'TIMEOUT',
      matchMode: 'EXACT_WORD',
    });
    setWordModalError(null);
    setWordModalOpen(true);
  };

  const openEditWordModal = (rule: AutoModWordRule) => {
    setWordForm({
      id: rule.id,
      ruleKind: rule.ruleKind,
      pattern: rule.pattern,
      matchMode: rule.matchMode,
      action: rule.action,
      durationMinutes: rule.durationMinutes ?? 10,
      deleteMessage: rule.deleteMessage,
      reason: rule.reason ?? '',
      warningReply: rule.warningReply ?? '',
      isEnabled: rule.isEnabled,
    });
    setWordModalError(null);
    setWordModalOpen(true);
  };

  const handleSaveWordRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    if (!wordForm.pattern.trim()) {
      setWordModalError(isAr ? 'أدخل النص أولاً' : 'Enter a term first');
      return;
    }

    setSavingWord(true);
    setWordModalError(null);
    try {
      const isAllow = wordForm.ruleKind === 'ALLOW';
      const body = {
        ruleKind: wordForm.ruleKind,
        pattern: wordForm.pattern.trim(),
        matchMode: isAllow ? 'EXACT_WORD' : wordForm.matchMode,
        action: isAllow ? 'DELETE' : wordForm.action,
        durationMinutes: !isAllow && wordForm.action === 'TIMEOUT' ? Math.max(1, Number(wordForm.durationMinutes) || 10) : null,
        deleteMessage: isAllow || wordForm.action === 'DELETE' ? true : wordForm.deleteMessage,
        reason: wordForm.reason.trim() || null,
        warningReply: isAllow ? null : wordForm.warningReply.trim() || null,
        isEnabled: wordForm.isEnabled,
      };

      if (wordForm.id) {
        const res = await apiRequest<{ rule: AutoModWordRule; stats: AutoModStats }>(
          `/api/automod/words/${wordForm.id}`,
          { method: 'PATCH', body }
        );
        setWordRules((prev) => prev.map((r) => (r.id === res.rule.id ? res.rule : r)));
        setStats(res.stats);
        onToast('success', isAr ? 'تم تحديث القاعدة بنجاح' : 'Rule updated');
      } else {
        const res = await apiRequest<{ rule: AutoModWordRule; stats: AutoModStats }>('/api/automod/words', {
          method: 'POST',
          body,
        });
        setWordRules((prev) => [res.rule, ...prev]);
        setStats(res.stats);
        onToast('success', isAr ? 'تمت الإضافة بنجاح' : 'Entry added');
      }
      setWordModalOpen(false);
    } catch (err) {
      setWordModalError(err instanceof ApiError ? err.message : 'Failed to save rule');
    } finally {
      setSavingWord(false);
    }
  };

  const handleBulkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    const patterns = bulkText
      .split(/[\n,،]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (patterns.length === 0) return;

    setSavingBulk(true);
    try {
      const res = await apiRequest<{
        added: AutoModWordRule[];
        addedCount: number;
        skipped: number;
        stats: AutoModStats;
      }>('/api/automod/words/bulk', {
        method: 'POST',
        body: {
          ruleKind: activeListTab,
          patterns,
          matchMode: activeListTab === 'ALLOW' ? 'EXACT_WORD' : bulkMatchMode,
          action: activeListTab === 'ALLOW' ? 'DELETE' : bulkAction,
          durationMinutes: activeListTab !== 'ALLOW' && bulkAction === 'TIMEOUT' ? bulkDuration : null,
          deleteMessage: true,
          reason: bulkReason.trim() || null,
        },
      });
      setWordRules((prev) => [...res.added, ...prev]);
      setStats(res.stats);
      setBulkModalOpen(false);
      setBulkText('');
      onToast(
        'success',
        isAr
          ? `تمت إضافة ${res.addedCount} عنصر بنجاح${res.skipped > 0 ? ` (تم تخطي ${res.skipped} مكرر)` : ''}`
          : `Added ${res.addedCount} entries${res.skipped > 0 ? ` (${res.skipped} duplicates skipped)` : ''}`
      );
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Bulk add failed');
    } finally {
      setSavingBulk(false);
    }
  };

  const handleImportStarterPack = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    setImportingStarter(true);
    try {
      const res = await apiRequest<{
        addedWords: number;
        addedAllow: number;
        skipped: number;
        wordRules: AutoModWordRule[];
        stats: AutoModStats;
      }>('/api/automod/starter-pack', {
        method: 'POST',
        body: {
          action: starterAction,
          durationMinutes: starterAction === 'TIMEOUT' ? starterDuration : null,
          deleteMessage: true,
        },
      });
      setWordRules(res.wordRules);
      setStats(res.stats);
      setStarterModalOpen(false);
      onToast(
        'success',
        isAr
          ? `تم استيراد ${res.addedWords} كلمة ممنوعة و ${res.addedAllow} كلمة مسموحة${res.skipped > 0 ? ` (تخطي ${res.skipped} موجودة مسبقاً)` : ''}`
          : `Imported ${res.addedWords} blocked words & ${res.addedAllow} allowlisted words (${res.skipped} skipped)`
      );
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Failed to import starter pack');
    } finally {
      setImportingStarter(false);
    }
  };

  const handleToggleWordRule = async (rule: AutoModWordRule) => {
    if (!canManage) return;
    try {
      const res = await apiRequest<{ rule: AutoModWordRule; stats: AutoModStats }>(`/api/automod/words/${rule.id}`, {
        method: 'PATCH',
        body: { isEnabled: !rule.isEnabled },
      });
      setWordRules((prev) => prev.map((r) => (r.id === res.rule.id ? res.rule : r)));
      setStats(res.stats);
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Failed to toggle rule');
    }
  };

  const handleDeleteWordRule = async (rule: AutoModWordRule) => {
    if (!canManage) return;
    try {
      const res = await apiRequest<{ ok: boolean; stats: AutoModStats }>(`/api/automod/words/${rule.id}`, {
        method: 'DELETE',
      });
      setWordRules((prev) => prev.filter((r) => r.id !== rule.id));
      setStats(res.stats);
      onToast('success', isAr ? `تم حذف "${rule.pattern}"` : `Deleted "${rule.pattern}"`);
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Failed to delete rule');
    }
  };

  const handleRunTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testMessage.trim()) return;
    setTesting(true);
    try {
      const res = await apiRequest<{
        matched: boolean;
        match: AutoModMatch | null;
        matchedToken: string | null;
        tokens: string[];
        masterEnabled: boolean;
      }>('/api/automod/test', {
        method: 'POST',
        body: { content: testMessage.trim() },
      });
      setTestResult(res);
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Test failed');
    } finally {
      setTesting(false);
    }
  };

  const formatActionLabel = (action: AutoModAction, durationMinutes?: number | null) => {
    if (action === 'DELETE') return isAr ? 'حذف الرسالة فقط' : 'Delete message';
    if (action === 'TIMEOUT') {
      return isAr ? `تايم أوت ${durationMinutes ?? 10} د` : `Timeout ${durationMinutes ?? 10}m`;
    }
    return isAr ? 'حظر دائم (Ban)' : 'Permanent Ban';
  };

  const formatMatchModeLabel = (mode: WordMatchMode) => {
    if (mode === 'EXACT_WORD') return isAr ? 'ذكي (كلمة + جذور عربية)' : 'Smart Word + Stems';
    if (mode === 'REGEX') return 'Regex';
    return isAr ? 'يحتوي على' : 'Contains';
  };

  const formatRuleTypeLabel = (type: AutoModRuleType) => {
    const map: Record<AutoModRuleType, { ar: string; en: string }> = {
      WORD_RULE: { ar: 'كلمة ممنوعة', en: 'Banned Word' },
      NAME_RULE: { ar: 'اسم ممنوع', en: 'Blocked Name' },
      FLOOD_SPAM: { ar: 'سبام سريع (Flood)', en: 'Flood Spam' },
      DUPLICATE_SPAM: { ar: 'تكرار الرسائل', en: 'Duplicate Spam' },
      LINKS: { ar: 'روابط ممنوعة', en: 'Blocked Link' },
      CAPS: { ar: 'أحرف كبيرة (CAPS)', en: 'Excessive CAPS' },
      REPEAT_CHARS: { ar: 'تطويل / رموز متكررة', en: 'Repeated Chars' },
    };
    return isAr ? map[type].ar : map[type].en;
  };

  const wordCount = wordRules.filter((r) => r.ruleKind === 'WORD').length;
  const nameCount = wordRules.filter((r) => r.ruleKind === 'NAME').length;
  const allowCount = wordRules.filter((r) => r.ruleKind === 'ALLOW').length;
  const filteredRules = wordRules.filter((r) => r.ruleKind === activeListTab);

  if (loading) return <LoadingBlock label={t.loading} />;
  if (error || !config) {
    return <ErrorBanner message={error || 'AutoMod unavailable'} onRetry={loadData} retryLabel={t.retry} />;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={isAr ? 'البوت التلقائي الذكي (AutoMod)' : 'Smart AutoMod Bot'}
        subtitle={
          isAr
            ? 'محرك عربي وإنجليزي مضاد للتحايل (يلتقط الحروف المتفرقة مثل "ك ل ب"، التطويل "حماااار"، اللواحق العربية "ياحمار"، و Leetspeak مثل "sh1t") مع عقوبة مخصصة لكل كلمة، قوائم أسماء واستثناءات، وفلاتر سبام تلقائية.'
            : 'Anti-evasion Arabic & English moderation engine (spaced letters, stretched chars, Arabic prefix/suffix stemming, leetspeak, Kick emote stripping, allowlist) with per-word punishments and anti-spam filters.'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={loadData} className={btnSecondary}>
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{t.refresh}</span>
            </button>
            {canManage && (
              <button
                type="button"
                disabled={togglingMaster}
                onClick={() => handleToggleMaster(!config.enabled)}
                className={config.enabled ? btnDanger : btnPrimary}
              >
                <Power className="w-3.5 h-3.5" />
                <span>
                  {config.enabled
                    ? isAr
                      ? 'إيقاف البوت التلقائي'
                      : 'Pause AutoMod'
                    : isAr
                      ? 'تشغيل البوت التلقائي الآن'
                      : 'Enable AutoMod Now'}
                </span>
              </button>
            )}
          </div>
        }
      />

      <WebhookStatusBar
        webhookUrl={webhookUrl}
        diagnostics={webhookDiagnostics}
        pusherDiagnostics={pusherDiagnostics}
        context="channel"
        onToast={onToast}
        onSubscribed={loadData}
      />

      {kickReadiness && (!kickReadiness.connected || !kickReadiness.hasDeleteMessageScope || !kickReadiness.hasBanScope) && (
        <div className="p-4 rounded-xl bg-[#2A1C0E]/70 border border-[#F59E0B]/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-[#FBBF24] shrink-0 mt-0.5" />
            <div className="space-y-1 text-xs">
              <div className="font-semibold text-sm text-[#FDE68A]">
                {!kickReadiness.connected
                  ? isAr
                    ? 'حساب Kick غير متصل — البوت لن يتمكن من تنفيذ الإجراءات'
                    : 'Kick Account Disconnected — AutoMod Cannot Enforce Actions'
                  : isAr
                    ? 'صلاحيات الإشراف ناقصة في ربط Kick — يلزم إعادة الربط مرة واحدة'
                    : 'Missing Kick Moderation Scopes — Reconnect Kick Once'}
              </div>
              <p className="text-[#E7D8C5] leading-relaxed">
                {!kickReadiness.connected
                  ? isAr
                    ? 'اربط حساب Kick (صاحب القناة أو مشرف في القناة) من صفحة ربط Kick حتى يتمكن البوت من حذف الرسائل وإعطاء التايم أوت والحظر.'
                    : 'Connect a Kick account (broadcaster or channel moderator) in Kick Connection so AutoMod can delete messages, timeout, and ban viewers.'
                  : isAr
                    ? `الصلاحيات الناقصة حالياً: ${[
                        !kickReadiness.hasDeleteMessageScope ? 'moderation:chat_message:manage (حذف الرسائل)' : null,
                        !kickReadiness.hasBanScope ? 'moderation:ban (التايم أوت والحظر)' : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}. اضغط "إعادة ربط Kick" من صفحة ربط Kick لتفعيلها فوراً.`
                    : `Missing Kick OAuth scope(s): ${[
                        !kickReadiness.hasDeleteMessageScope ? 'moderation:chat_message:manage (delete messages)' : null,
                        !kickReadiness.hasBanScope ? 'moderation:ban (timeout/ban)' : null,
                      ]
                        .filter(Boolean)
                        .join(', ')}. Reconnect Kick once from Kick Connection to grant them.`}
              </p>
            </div>
          </div>
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('kick-connection')}
              className={`${btnPrimary} shrink-0`}
            >
              <span>{isAr ? 'فتح صفحة ربط Kick' : 'Open Kick Connection'}</span>
            </button>
          )}
        </div>
      )}

      {logs.length > 0 && logs[0]!.result === 'FAILED' && logs[0]!.errorMessage && (
        <div className="p-4 rounded-xl bg-[#281315]/80 border border-[#7F1D1D] flex items-start gap-3 text-xs">
          <ShieldAlert className="w-5 h-5 text-[#F87171] shrink-0 mt-0.5" />
          <div className="space-y-1 min-w-0">
            <div className="font-semibold text-sm text-[#FECACA]">
              {isAr
                ? `آخر إجراء للبوت فشل (${formatActionLabel(logs[0]!.actionTaken, logs[0]!.durationMinutes)} على @${logs[0]!.senderUsername})`
                : `Latest AutoMod action failed (${formatActionLabel(logs[0]!.actionTaken, logs[0]!.durationMinutes)} on @${logs[0]!.senderUsername})`}
            </div>
            <p className="text-[#FCA5A5] break-words font-mono text-[11px]">{logs[0]!.errorMessage}</p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="relative overflow-hidden bg-[#161412] border border-[#2B241D] rounded-xl px-5 py-4 flex flex-col justify-between shadow-sm shadow-black/25">
          <div
            className={`absolute inset-x-0 top-0 h-[2px] ${config.enabled ? 'bg-[#34D399]/75' : 'bg-[#FBBF24]/75'}`}
            aria-hidden="true"
          />
          <div className="flex items-start justify-between gap-3">
            <span className="text-[12px] font-medium text-[#A89C8E] pt-0.5">
              {isAr ? 'حالة البوت التلقائي' : 'AutoMod Status'}
            </span>
            <span
              className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${
                config.enabled
                  ? 'bg-[#22C55E]/12 border-[#22C55E]/25 text-[#4ADE80]'
                  : 'bg-[#F59E0B]/12 border-[#F59E0B]/25 text-[#FBBF24]'
              }`}
            >
              <Bot className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-2.5 flex items-center justify-between gap-2">
            <StatusText
              tone={config.enabled ? 'positive' : 'warning'}
              label={
                config.enabled
                  ? isAr
                    ? 'يعمل ويراقب الشات'
                    : 'Active & Enforcing'
                  : isAr
                    ? 'متوقف حالياً'
                    : 'Paused'
              }
            />
            {canManage && (
              <Switch checked={config.enabled} disabled={togglingMaster} onChange={handleToggleMaster} />
            )}
          </div>
        </div>

        <StatMetric
          label={isAr ? 'الكلمات والأسماء المفعّلة' : 'Active Blocked Terms'}
          value={stats.activeWordRules + (stats.activeNameRules ?? 0)}
          hint={
            isAr
              ? `${wordCount} كلمة · ${nameCount} اسم · ${allowCount} مسموحة`
              : `${wordCount} words · ${nameCount} names · ${allowCount} allowlisted`
          }
          tone="brand"
          icon={ShieldAlert}
        />

        <StatMetric
          label={isAr ? 'فلاتر السبام المفعّلة' : 'Active Spam Filters'}
          value={`${stats.activeSpamFilters} / 5`}
          hint={isAr ? 'فلود، تكرار، روابط، CAPS، حروف' : 'Flood, Duplicate, Links, CAPS, Chars'}
          tone="positive"
          icon={Zap}
        />

        <StatMetric
          label={isAr ? 'إجراءات البوت (24 ساعة)' : 'AutoMod Actions (24h)'}
          value={stats.triggered24h}
          hint={isAr ? `الإجمالي: ${stats.totalTriggered}` : `All-time total: ${stats.totalTriggered}`}
          tone={stats.triggered24h > 0 ? 'warning' : 'neutral'}
          icon={MessageSquareWarning}
        />
      </div>

      <SectionPanel
        title={isAr ? 'الاستثناءات (من لا يطبق عليه البوت التلقائي)' : 'Role Exemptions'}
        subtitle={
          isAr
            ? 'المذيع (Broadcaster) مستثنى دائماً. حدد الفئات المستثناة من الفلاتر والكلمات الممنوعة.'
            : 'The channel broadcaster is always exempt. Choose additional roles exempt from AutoMod enforcement.'
        }
        action={
          canManage && (
            <button type="button" disabled={savingConfig} onClick={handleSaveConfig} className={btnPrimary}>
              <Save className="w-3.5 h-3.5" />
              <span>{savingConfig ? t.loading : isAr ? 'حفظ الإعدادات' : 'Save Settings'}</span>
            </button>
          )
        }
      >
        <div className="flex flex-wrap items-center gap-6">
          <div className="flex items-center gap-2 text-xs text-[#22C55E]">
            <ShieldCheck className="w-4 h-4" />
            <span>{isAr ? 'المذيع (مستثنى دائماً)' : 'Broadcaster (always exempt)'}</span>
          </div>

          <Switch
            checked={config.exemptModerators}
            disabled={!canManage}
            onChange={(v) => setConfig({ ...config, exemptModerators: v })}
            label={isAr ? 'استثناء المشرفين (Moderators)' : 'Exempt Moderators'}
          />

          <Switch
            checked={config.exemptVips}
            disabled={!canManage}
            onChange={(v) => setConfig({ ...config, exemptVips: v })}
            label={isAr ? 'استثناء VIP' : 'Exempt VIPs'}
          />

          <Switch
            checked={config.exemptSubscribers}
            disabled={!canManage}
            onChange={(v) => setConfig({ ...config, exemptSubscribers: v })}
            label={isAr ? 'استثناء المشتركين (Subscribers)' : 'Exempt Subscribers'}
          />
        </div>
      </SectionPanel>

      <SectionPanel
        title={isAr ? 'قوائم الفلترة الذكية (كلمات ممنوعة · أسماء ممنوعة · كلمات مسموحة)' : 'Smart Filter Lists (Words · Blocked Names · Allowlist)'}
        subtitle={
          isAr
            ? 'يتجاهل الإيموتات، التشكيل، المسافات بين الحروف، الحروف المخفية، وتكرار الحروف — مع قائمة كلمات مسموحة تمنع الحظر الخاطئ مثل "زبون" أو "خولة".'
            : 'Automatically strips Kick emotes, diacritics, zero-width chars, spaced-out letters, and leetspeak — with an Allowlist to prevent false positives.'
        }
        action={
          canManage && (
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => setStarterModalOpen(true)} className={btnSecondary}>
                <Download className="w-3.5 h-3.5 text-[#D4A373]" />
                <span>{isAr ? 'استيراد القائمة الجاهزة (54 كلمة)' : 'Import Starter Pack (54)'}</span>
              </button>
              <button type="button" onClick={() => setBulkModalOpen(true)} className={btnSecondary}>
                <ListPlus className="w-3.5 h-3.5" />
                <span>{isAr ? 'إضافة جماعية' : 'Bulk Add'}</span>
              </button>
              <button type="button" onClick={() => openCreateWordModal(activeListTab)} className={btnPrimary}>
                <Plus className="w-3.5 h-3.5" />
                <span>
                  {activeListTab === 'WORD'
                    ? isAr
                      ? 'إضافة كلمة'
                      : 'Add Word'
                    : activeListTab === 'NAME'
                      ? isAr
                        ? 'إضافة اسم'
                        : 'Add Name'
                      : isAr
                        ? 'إضافة كلمة مسموحة'
                        : 'Add Safe Word'}
                </span>
              </button>
            </div>
          )
        }
      >

        <div className="flex flex-wrap items-center gap-2 pb-4 mb-4 border-b border-[#2B241D]">
          {(
            [
              {
                id: 'WORD' as AutoModRuleKind,
                label: isAr ? 'كلمات ممنوعة' : 'Banned Words',
                count: wordCount,
                Icon: ShieldAlert,
              },
              {
                id: 'NAME' as AutoModRuleKind,
                label: isAr ? 'أسماء ممنوعة' : 'Blocked Names',
                count: nameCount,
                Icon: UserX,
              },
              {
                id: 'ALLOW' as AutoModRuleKind,
                label: isAr ? 'كلمات مسموحة (استثناءات)' : 'Allowlist (Safe Words)',
                count: allowCount,
                Icon: ShieldCheck,
              },
            ]
          ).map(({ id, label, count, Icon }) => {
            const active = activeListTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveListTab(id)}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#1D1813] border-[#D4A373]/60 text-[#E6BC91]'
                    : 'bg-[#090807] border-[#2B241D] text-[#A89C8E] hover:text-[#F5F0E8]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
                <span className="font-mono text-[11px] opacity-80">({count})</span>
              </button>
            );
          })}
        </div>

        {filteredRules.length === 0 ? (
          <EmptyState
            title={
              activeListTab === 'WORD'
                ? isAr
                  ? 'لا توجد كلمات ممنوعة بعد'
                  : 'No banned word rules yet'
                : activeListTab === 'NAME'
                  ? isAr
                    ? 'لا توجد أسماء ممنوعة بعد'
                    : 'No blocked names yet'
                  : isAr
                    ? 'لا توجد كلمات مسموحة مضافة بعد'
                    : 'No allowlisted words yet'
            }
            description={
              activeListTab === 'WORD'
                ? isAr
                  ? 'يمكنك إضافة كلماتك يدوياً مع عقوبة مخصصة لكل كلمة، أو استيراد القائمة الجاهزة (عربي + عربييزي + إنجليزي) بضغطة زر.'
                  : 'Add custom words with individual punishments, or import the curated Arabic/Arabizi/English starter pack in one click.'
                : activeListTab === 'NAME'
                  ? isAr
                    ? 'أضف أسماء أشخاص أو قنوات ممنوع ذكرها في الشات وحدد عقوبة كل اسم.'
                    : 'Add names or brands forbidden from being mentioned in chat with custom punishments.'
                  : isAr
                    ? 'أضف الكلمات العادية التي تشبه كلمات ممنوعة (مثل "زبون" أو "خولة") حتى لا يحذفها البوت بالخطأ.'
                    : 'Add legitimate words that resemble blocked stems so AutoMod never flags them falsely.'
            }
            action={
              canManage && (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {activeListTab === 'WORD' && (
                    <button type="button" onClick={() => setStarterModalOpen(true)} className={btnSecondary}>
                      <Download className="w-3.5 h-3.5 text-[#D4A373]" />
                      <span>{isAr ? 'استيراد القائمة الجاهزة' : 'Import Starter Pack'}</span>
                    </button>
                  )}
                  <button type="button" onClick={() => openCreateWordModal(activeListTab)} className={btnPrimary}>
                    <Plus className="w-3.5 h-3.5" />
                    <span>{isAr ? 'إضافة عنصر' : 'Add Entry'}</span>
                  </button>
                </div>
              )
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#2B241D] text-[#A89C8E]">
                  <th className="py-2.5 px-3 text-start font-medium">
                    {activeListTab === 'NAME'
                      ? isAr
                        ? 'الاسم الممنوع'
                        : 'Blocked Name'
                      : activeListTab === 'ALLOW'
                        ? isAr
                          ? 'الكلمة المسموحة'
                          : 'Allowed Word'
                        : isAr
                          ? 'الكلمة / النمط'
                          : 'Word / Pattern'}
                  </th>
                  {activeListTab !== 'ALLOW' && (
                    <>
                      <th className="py-2.5 px-3 text-start font-medium">{isAr ? 'طريقة المطابقة' : 'Match Mode'}</th>
                      <th className="py-2.5 px-3 text-start font-medium">{isAr ? 'العقوبة' : 'Punishment'}</th>
                      <th className="py-2.5 px-3 text-start font-medium">
                        {isAr ? 'السبب والرد التلقائي' : 'Reason & Reply'}
                      </th>
                      <th className="py-2.5 px-3 text-start font-medium">{isAr ? 'مرات الالتقاط' : 'Hits'}</th>
                    </>
                  )}
                  <th className="py-2.5 px-3 text-start font-medium">{t.status}</th>
                  {canManage && <th className="py-2.5 px-3 text-end font-medium">{t.actions}</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#221D18]">
                {filteredRules.map((rule) => (
                  <tr key={rule.id} className="hover:bg-[#171310] transition-colors">
                    <td className="py-3 px-3 font-medium text-[#F5F0E8]">
                      <div className="font-mono text-xs text-[#E6BC91] break-all">{rule.pattern}</div>
                    </td>
                    {activeListTab !== 'ALLOW' && (
                      <>
                        <td className="py-3 px-3 text-[#A89C8E] whitespace-nowrap">
                          {formatMatchModeLabel(rule.matchMode)}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1.5 font-medium ${
                              rule.action === 'BAN'
                                ? 'text-[#EF4444]'
                                : rule.action === 'TIMEOUT'
                                  ? 'text-[#F59E0B]'
                                  : 'text-[#D4A373]'
                            }`}
                          >
                            {rule.action === 'BAN' ? (
                              <Ban className="w-3.5 h-3.5" />
                            ) : rule.action === 'TIMEOUT' ? (
                              <Clock className="w-3.5 h-3.5" />
                            ) : (
                              <Trash2 className="w-3.5 h-3.5" />
                            )}
                            <span>{formatActionLabel(rule.action, rule.durationMinutes)}</span>
                          </span>
                          {rule.action !== 'DELETE' && rule.deleteMessage && (
                            <div className="text-[11px] text-[#84786B] mt-0.5">
                              {isAr ? '+ حذف الرسالة' : '+ delete message'}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 text-[#A89C8E] max-w-[240px]">
                          <div className="truncate">{rule.reason || '—'}</div>
                          {rule.warningReply && (
                            <div className="text-[11px] text-[#D4A373]/80 truncate mt-0.5">
                              {isAr ? 'رد: ' : 'Reply: '}
                              {rule.warningReply}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 font-mono text-[#F5F0E8] tabular-nums">{rule.triggerCount}</td>
                      </>
                    )}
                    <td className="py-3 px-3">
                      <Switch
                        checked={rule.isEnabled}
                        disabled={!canManage}
                        onChange={() => handleToggleWordRule(rule)}
                      />
                    </td>
                    {canManage && (
                      <td className="py-3 px-3 text-end whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditWordModal(rule)}
                            className="p-1.5 rounded-md text-[#A89C8E] hover:text-[#F5F0E8] hover:bg-[#1B1714] cursor-pointer"
                            title={t.edit}
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteWordRule(rule)}
                            className="p-1.5 rounded-md text-[#A89C8E] hover:text-[#FCA5A5] hover:bg-[#281315] cursor-pointer"
                            title={t.delete}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionPanel>

      <SectionPanel
        title={isAr ? 'فلاتر الحماية من السبام (Anti-Spam)' : 'Automated Anti-Spam Filters'}
        subtitle={
          isAr
            ? 'فعّل الفلاتر التي تريدها وحدد عقوبة كل فلتر بشكل مستقل، ثم اضغط حفظ.'
            : 'Toggle each spam detector independently with custom thresholds and punishments, then save.'
        }
        action={
          canManage && (
            <button type="button" disabled={savingConfig} onClick={handleSaveConfig} className={btnPrimary}>
              <Save className="w-3.5 h-3.5" />
              <span>{savingConfig ? t.loading : isAr ? 'حفظ فلاتر السبام' : 'Save Spam Filters'}</span>
            </button>
          )
        }
      >
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">

          <div className="p-4 rounded-lg bg-[#090807] border border-[#2B241D] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Zap className="w-4 h-4 text-[#D4A373]" />
                <span className="text-sm font-semibold text-[#F5F0E8]">
                  {isAr ? 'سبام الإغراق السريع (Flood)' : 'Rapid Flood Spam'}
                </span>
              </div>
              <Switch
                checked={config.flood.enabled}
                disabled={!canManage}
                onChange={(v) => setConfig({ ...config, flood: { ...config.flood, enabled: v } })}
              />
            </div>
            <p className="text-xs text-[#A89C8E]">
              {isAr
                ? 'يعاقب المستخدم إذا أرسل عدداً كبيراً من الرسائل المتتالية خلال ثوانٍ قليلة.'
                : 'Punishes a viewer who sends too many messages within a short sliding window.'}
            </p>
            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-[11px] text-[#A89C8E]">{isAr ? 'الحد الأقصى للرسائل' : 'Max Messages'}</span>
                <input
                  type="number"
                  min={2}
                  max={30}
                  disabled={!canManage}
                  value={config.flood.maxMessages}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      flood: { ...config.flood, maxMessages: Number(e.target.value) || 5 },
                    })
                  }
                  className={inputBase}
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] text-[#A89C8E]">{isAr ? 'خلال (ثانية)' : 'Window (seconds)'}</span>
                <input
                  type="number"
                  min={2}
                  max={120}
                  disabled={!canManage}
                  value={config.flood.windowSeconds}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      flood: { ...config.flood, windowSeconds: Number(e.target.value) || 10 },
                    })
                  }
                  className={inputBase}
                />
              </label>
            </div>
            <SpamActionControls
              filter={config.flood}
              canManage={canManage}
              isAr={isAr}
              onChange={(next) => setConfig({ ...config, flood: { ...config.flood, ...next } })}
            />
          </div>

          <div className="p-4 rounded-lg bg-[#090807] border border-[#2B241D] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Repeat className="w-4 h-4 text-[#D4A373]" />
                <span className="text-sm font-semibold text-[#F5F0E8]">
                  {isAr ? 'تكرار نفس الرسالة (Duplicate)' : 'Repeated / Duplicate Messages'}
                </span>
              </div>
              <Switch
                checked={config.duplicate.enabled}
                disabled={!canManage}
                onChange={(v) => setConfig({ ...config, duplicate: { ...config.duplicate, enabled: v } })}
              />
            </div>
            <p className="text-xs text-[#A89C8E]">
              {isAr
                ? 'يرصد النسخ واللصق المتكرر لنفس الرسالة من نفس المستخدم خلال فترة زمنية.'
                : 'Catches copy-paste spam when the same viewer repeats identical messages.'}
            </p>
            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-[11px] text-[#A89C8E]">{isAr ? 'عدد التكرارات' : 'Max Repeats'}</span>
                <input
                  type="number"
                  min={2}
                  max={20}
                  disabled={!canManage}
                  value={config.duplicate.maxRepeats}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      duplicate: { ...config.duplicate, maxRepeats: Number(e.target.value) || 3 },
                    })
                  }
                  className={inputBase}
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] text-[#A89C8E]">{isAr ? 'خلال (ثانية)' : 'Window (seconds)'}</span>
                <input
                  type="number"
                  min={5}
                  max={300}
                  disabled={!canManage}
                  value={config.duplicate.windowSeconds}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      duplicate: { ...config.duplicate, windowSeconds: Number(e.target.value) || 30 },
                    })
                  }
                  className={inputBase}
                />
              </label>
            </div>
            <SpamActionControls
              filter={config.duplicate}
              canManage={canManage}
              isAr={isAr}
              onChange={(next) => setConfig({ ...config, duplicate: { ...config.duplicate, ...next } })}
            />
          </div>

          <div className="p-4 rounded-lg bg-[#090807] border border-[#2B241D] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Link2 className="w-4 h-4 text-[#D4A373]" />
                <span className="text-sm font-semibold text-[#F5F0E8]">
                  {isAr ? 'منع الروابط والدعايات (Links)' : 'Links & Invites Blocker'}
                </span>
              </div>
              <Switch
                checked={config.links.enabled}
                disabled={!canManage}
                onChange={(v) => setConfig({ ...config, links: { ...config.links, enabled: v } })}
              />
            </div>
            <p className="text-xs text-[#A89C8E]">
              {isAr
                ? 'يحذف أو يعاقب أي رابط في الشات (مثل discord.gg أو مواقع خارجية) باستثناء النطاقات المسموحة أدناه.'
                : 'Blocks unauthorized URLs and Discord/Telegram invites except whitelisted domains below.'}
            </p>
            <label className="block space-y-1">
              <span className="text-[11px] text-[#A89C8E]">
                {isAr ? 'النطاقات المسموح بها (مفصولة بفاصلة)' : 'Allowed Domains (comma-separated)'}
              </span>
              <input
                type="text"
                disabled={!canManage}
                value={allowedDomainsText}
                onChange={(e) => setAllowedDomainsText(e.target.value)}
                placeholder="kick.com, youtube.com, youtu.be"
                className={`${inputBase} font-mono text-xs`}
                dir="ltr"
              />
            </label>
            <SpamActionControls
              filter={config.links}
              canManage={canManage}
              isAr={isAr}
              onChange={(next) => setConfig({ ...config, links: { ...config.links, ...next } })}
            />
          </div>

          <div className="p-4 rounded-lg bg-[#090807] border border-[#2B241D] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MessageSquareWarning className="w-4 h-4 text-[#D4A373]" />
                <span className="text-sm font-semibold text-[#F5F0E8]">
                  {isAr ? 'منع تكرار الحروف والرموز' : 'Repeated Characters / Symbol Flood'}
                </span>
              </div>
              <Switch
                checked={config.repeatChars.enabled}
                disabled={!canManage}
                onChange={(v) => setConfig({ ...config, repeatChars: { ...config.repeatChars, enabled: v } })}
              />
            </div>
            <p className="text-xs text-[#A89C8E]">
              {isAr
                ? 'يمنع التطويل المزعج مثل "ههههههههههههههه" أو "!!!!!!!!!!!!" (مع تجاهل إيموتات Kick).'
                : 'Blocks elongated spam like "aaaaaaaaaaaa" or "!!!!!!!!!!!!" (Kick emotes ignored).'}
            </p>
            <label className="block space-y-1">
              <span className="text-[11px] text-[#A89C8E]">
                {isAr ? 'أقصى عدد لتكرار نفس الحرف متتالياً' : 'Max Consecutive Identical Characters'}
              </span>
              <input
                type="number"
                min={3}
                max={50}
                disabled={!canManage}
                value={config.repeatChars.maxConsecutive}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    repeatChars: { ...config.repeatChars, maxConsecutive: Number(e.target.value) || 10 },
                  })
                }
                className={inputBase}
              />
            </label>
            <SpamActionControls
              filter={config.repeatChars}
              canManage={canManage}
              isAr={isAr}
              onChange={(next) => setConfig({ ...config, repeatChars: { ...config.repeatChars, ...next } })}
            />
          </div>

          <div className="p-4 rounded-lg bg-[#090807] border border-[#2B241D] space-y-3 lg:col-span-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Type className="w-4 h-4 text-[#D4A373]" />
                <span className="text-sm font-semibold text-[#F5F0E8]">
                  {isAr ? 'منع الأحرف الإنجليزية الكبيرة المفرطة (CAPS)' : 'Excessive CAPS Lock Filter'}
                </span>
              </div>
              <Switch
                checked={config.caps.enabled}
                disabled={!canManage}
                onChange={(v) => setConfig({ ...config, caps: { ...config.caps, enabled: v } })}
              />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-[11px] text-[#A89C8E]">{isAr ? 'أقل طول للرسالة' : 'Min Length'}</span>
                  <input
                    type="number"
                    min={4}
                    max={200}
                    disabled={!canManage}
                    value={config.caps.minLength}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        caps: { ...config.caps, minLength: Number(e.target.value) || 12 },
                      })
                    }
                    className={inputBase}
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-[#A89C8E]">{isAr ? 'نسبة الأحرف الكبيرة %' : 'Min CAPS %'}</span>
                  <input
                    type="number"
                    min={50}
                    max={100}
                    disabled={!canManage}
                    value={config.caps.minPercent}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        caps: { ...config.caps, minPercent: Number(e.target.value) || 75 },
                      })
                    }
                    className={inputBase}
                  />
                </label>
              </div>
              <SpamActionControls
                filter={config.caps}
                canManage={canManage}
                isAr={isAr}
                onChange={(next) => setConfig({ ...config, caps: { ...config.caps, ...next } })}
              />
            </div>
          </div>
        </div>
      </SectionPanel>

      <SectionPanel
        title={isAr ? 'محاكي اختبار الفلترة الذكية (بدون حظر فعلي)' : 'Smart Filter Simulator (Safe Dry-Run)'}
        subtitle={
          isAr
            ? 'جرّب أي رسالة (مثل "ك ل ب" أو "ياحماااار" أو "sh1t" أو "زبون") لترى كيف يفككها المحرك وما القاعدة التي تنطبق عليها.'
            : 'Test evasion tricks (spaced letters, stretched chars, leetspeak, Arabic prefixes, allowlist) and inspect the decoded tokens.'
        }
      >
        <form onSubmit={handleRunTest} className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            value={testMessage}
            onChange={(e) => setTestMessage(e.target.value)}
            placeholder={
              isAr
                ? 'اكتب رسالة لتجربتها... مثل: ياحماااار أو ك ل ب أو discord.gg/abc'
                : 'Type a sample message... e.g. sh1t, spaced letters, or discord.gg/abc'
            }
            className={`${inputBase} flex-1`}
          />
          <button type="submit" disabled={testing || !testMessage.trim()} className={btnPrimary}>
            <FlaskConical className="w-3.5 h-3.5" />
            <span>{testing ? t.loading : isAr ? 'اختبار الرسالة' : 'Test Message'}</span>
          </button>
        </form>

        {testResult && (
          <div
            className={`mt-4 p-4 rounded-lg border text-xs space-y-2 ${
              testResult.matched
                ? 'bg-[#281315]/70 border-[#7F1D1D] text-[#FECACA]'
                : 'bg-[#0F1F15] border-[#166534] text-[#BBF7D0]'
            }`}
          >
            {testResult.matched && testResult.match ? (
              <>
                <div className="flex flex-wrap items-center gap-2 font-semibold text-sm">
                  <ShieldAlert className="w-4 h-4 text-[#EF4444]" />
                  <span>
                    {isAr ? 'تم التقاط الرسالة!' : 'Message Caught!'} — {formatRuleTypeLabel(testResult.match.ruleType)}
                  </span>
                </div>
                <div className="flex flex-wrap gap-x-5 gap-y-1 text-[#FCA5A5]">
                  <span>
                    {isAr ? 'القاعدة المطابقة: ' : 'Matched rule: '}
                    <span className="font-mono text-[#F5F0E8]">{testResult.match.ruleLabel}</span>
                  </span>
                  {testResult.matchedToken && (
                    <span>
                      {isAr ? 'الكلمة بعد التطبيع: ' : 'Caught token: '}
                      <span className="font-mono text-[#FDE68A]">{testResult.matchedToken}</span>
                    </span>
                  )}
                </div>
                <div>
                  {isAr ? 'العقوبة المقررة: ' : 'Punishment: '}
                  <span className="font-semibold text-[#FDE68A]">
                    {formatActionLabel(testResult.match.action, testResult.match.durationMinutes)}
                  </span>
                  {testResult.match.action !== 'DELETE' && testResult.match.deleteMessage && (
                    <span className="ms-2 text-[#A89C8E]">
                      ({isAr ? 'مع حذف الرسالة' : 'with message deletion'})
                    </span>
                  )}
                </div>
                <div>
                  {isAr ? 'السبب: ' : 'Reason: '}
                  <span className="text-[#F5F0E8]">{testResult.match.reason}</span>
                </div>
                {!testResult.masterEnabled && (
                  <div className="pt-1 text-[#F59E0B]">
                    {isAr
                      ? 'تنبيه: البوت التلقائي متوقف حالياً — اضغط "تشغيل البوت التلقائي الآن" بالأعلى ليبدأ التنفيذ الفعلي.'
                      : 'Note: AutoMod master switch is currently OFF — enable it above for live enforcement.'}
                  </div>
                )}
              </>
            ) : (
              <div className="flex items-center gap-2 font-medium">
                <CheckCircle2 className="w-4 h-4 text-[#22C55E]" />
                <span>
                  {isAr
                    ? 'الرسالة سليمة — لم تطابق أي قاعدة ممنوعة أو مسموحة ضمن الاستثناءات.'
                    : 'Clean message — passed all blocked rules and content filters.'}
                </span>
              </div>
            )}

            {testResult.tokens.length > 0 && (
              <div className="pt-2 border-t border-white/10 flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-[#A89C8E]">
                  {isAr ? 'تحليل المحرك للرسالة:' : 'Decoded tokens:'}
                </span>
                {testResult.tokens.map((tok, idx) => (
                  <code
                    key={`${tok}-${idx}`}
                    className={`px-2 py-0.5 rounded font-mono text-[11px] border ${
                      testResult.matchedToken && testResult.matchedToken.includes(tok)
                        ? 'bg-[#7F1D1D]/60 border-[#EF4444]/60 text-[#FECACA]'
                        : 'bg-[#090807] border-[#2B241D] text-[#F5F0E8]'
                    }`}
                  >
                    {tok}
                  </code>
                ))}
              </div>
            )}
          </div>
        )}
      </SectionPanel>

      <SectionPanel
        title={isAr ? 'سجل إجراءات البوت التلقائي' : 'Recent AutoMod Actions'}
        subtitle={
          isAr
            ? 'جميع الرسائل والعقوبات التي نفّذها البوت تلقائياً (وتُحفظ أيضاً في سجل الإشراف الرئيسي).'
            : 'Every automated delete, timeout, and ban executed by AutoMod (also mirrored in Moderation Logs).'
        }
      >
        {logs.length === 0 ? (
          <EmptyState
            title={isAr ? 'لا توجد إجراءات تلقائية مسجلة بعد' : 'No AutoMod actions recorded yet'}
            description={
              isAr
                ? 'عند تشغيل البوت التلقائي وتفعيل Webhooks، ستظهر هنا كل مخالفة يلتقطها البوت فوراً.'
                : 'Once AutoMod is enabled and chat webhooks are active, automated actions appear here in real time.'
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#2B241D] text-[#A89C8E]">
                  <th className="py-2.5 px-3 text-start font-medium">{isAr ? 'الوقت' : 'Time'}</th>
                  <th className="py-2.5 px-3 text-start font-medium">{isAr ? 'المستخدم' : 'Viewer'}</th>
                  <th className="py-2.5 px-3 text-start font-medium">{isAr ? 'الرسالة المخالفة' : 'Message'}</th>
                  <th className="py-2.5 px-3 text-start font-medium">{isAr ? 'القاعدة' : 'Triggered Rule'}</th>
                  <th className="py-2.5 px-3 text-start font-medium">{isAr ? 'العقوبة' : 'Action'}</th>
                  <th className="py-2.5 px-3 text-start font-medium">{isAr ? 'النتيجة' : 'Result'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#221D18]">
                {logs.map((entry) => (
                  <tr key={entry.id} className="hover:bg-[#171310] transition-colors">
                    <td className="py-2.5 px-3 font-mono text-[11px] text-[#A89C8E] whitespace-nowrap">
                      {formatDateTime(entry.occurredAt)}
                    </td>
                    <td className="py-2.5 px-3 font-medium text-[#F5F0E8] whitespace-nowrap">
                      @{entry.senderUsername}
                    </td>
                    <td className="py-2.5 px-3 text-[#F5F0E8] max-w-[260px] truncate" title={entry.messageContent}>
                      {entry.messageContent}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="text-[#D4A373] font-medium">{formatRuleTypeLabel(entry.ruleType)}</div>
                      <div className="text-[11px] text-[#84786B] font-mono truncate max-w-[180px]">{entry.ruleLabel}</div>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap text-[#F5F0E8]">
                      {formatActionLabel(entry.actionTaken, entry.durationMinutes)}
                    </td>
                    <td className="py-2.5 px-3 align-top">
                      <StatusText
                        tone={entry.result === 'SUCCESS' ? 'positive' : 'danger'}
                        label={entry.result === 'SUCCESS' ? (isAr ? 'تم التنفيذ' : 'Executed') : isAr ? 'فشل' : 'Failed'}
                      />
                      {entry.errorMessage && (
                        <div className="text-[11px] text-[#FCA5A5] max-w-[340px] whitespace-normal break-words mt-1">
                          {entry.errorMessage}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionPanel>

      <Modal
        open={wordModalOpen}
        onClose={() => setWordModalOpen(false)}
        title={
          wordForm.id
            ? isAr
              ? 'تعديل القاعدة'
              : 'Edit Rule'
            : wordForm.ruleKind === 'ALLOW'
              ? isAr
                ? 'إضافة كلمة مسموحة (استثناء)'
                : 'Add Allowlisted Word'
              : wordForm.ruleKind === 'NAME'
                ? isAr
                  ? 'إضافة اسم ممنوع وعقوبته'
                  : 'Add Blocked Name'
                : isAr
                  ? 'إضافة كلمة ممنوعة مع عقوبتها'
                  : 'Add Banned Word Rule'
        }
      >
        <form onSubmit={handleSaveWordRule} className="space-y-4">
          {wordModalError && <ErrorBanner message={wordModalError} />}

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-[#F5F0E8]">{isAr ? 'نوع القائمة' : 'List Category'}</span>
            <select
              value={wordForm.ruleKind}
              onChange={(e) => setWordForm({ ...wordForm, ruleKind: e.target.value as AutoModRuleKind })}
              className={inputBase}
            >
              <option value="WORD">{isAr ? 'كلمة / جملة ممنوعة' : 'Banned Word / Phrase'}</option>
              <option value="NAME">{isAr ? 'اسم ممنوع' : 'Blocked Name'}</option>
              <option value="ALLOW">{isAr ? 'كلمة مسموحة (تستثنى من الحظر)' : 'Allowlist (Safe Word)'}</option>
            </select>
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-[#F5F0E8]">
              {wordForm.ruleKind === 'ALLOW'
                ? isAr
                  ? 'الكلمة المسموحة'
                  : 'Safe Word'
                : isAr
                  ? 'الكلمة أو الجملة أو الاسم'
                  : 'Blocked Term / Phrase / Regex'}
            </span>
            <input
              type="text"
              required
              value={wordForm.pattern}
              onChange={(e) => setWordForm({ ...wordForm, pattern: e.target.value })}
              placeholder={
                wordForm.ruleKind === 'ALLOW'
                  ? isAr
                    ? 'مثال: زبون أو خولة'
                    : 'e.g. safe word'
                  : isAr
                    ? 'مثال: كلمة مسيئة أو اشتراك مجاني...'
                    : 'e.g. badword or free followers...'
              }
              className={inputBase}
            />
          </label>

          {wordForm.ruleKind !== 'ALLOW' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-[#F5F0E8]">{isAr ? 'طريقة المطابقة' : 'Match Mode'}</span>
                  <select
                    value={wordForm.matchMode}
                    onChange={(e) => setWordForm({ ...wordForm, matchMode: e.target.value as WordMatchMode })}
                    className={inputBase}
                  >
                    <option value="EXACT_WORD">
                      {isAr ? 'ذكي: كلمة + جذور ولواحق عربية (موصى به)' : 'Smart Word + Arabic Stems (Recommended)'}
                    </option>
                    <option value="CONTAINS">{isAr ? 'يحتوي على الكلمة في أي جزء' : 'Contains anywhere in word'}</option>
                    <option value="REGEX">{isAr ? 'تعبير نمطي (Regex)' : 'Regular Expression (Regex)'}</option>
                  </select>
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-[#F5F0E8]">
                    {isAr ? 'العقوبة المخصصة' : 'Punishment'}
                  </span>
                  <select
                    value={wordForm.action}
                    onChange={(e) => setWordForm({ ...wordForm, action: e.target.value as AutoModAction })}
                    className={inputBase}
                  >
                    <option value="DELETE">{isAr ? 'حذف الرسالة فقط' : 'Delete message only'}</option>
                    <option value="TIMEOUT">{isAr ? 'تايم أوت (Timeout)' : 'Timeout user'}</option>
                    <option value="BAN">{isAr ? 'حظر دائم (Permanent Ban)' : 'Permanent Ban'}</option>
                  </select>
                </label>
              </div>

              {wordForm.action === 'TIMEOUT' && (
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-[#F5F0E8]">
                    {isAr ? 'مدة التايم أوت (بالدقائق)' : 'Timeout Duration (minutes)'}
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={10080}
                    value={wordForm.durationMinutes}
                    onChange={(e) => setWordForm({ ...wordForm, durationMinutes: Number(e.target.value) || 10 })}
                    className={inputBase}
                  />
                </label>
              )}

              {wordForm.action !== 'DELETE' && (
                <label className="flex items-center gap-2.5 text-xs text-[#F5F0E8] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={wordForm.deleteMessage}
                    onChange={(e) => setWordForm({ ...wordForm, deleteMessage: e.target.checked })}
                    className="accent-[#D4A373]"
                  />
                  <span>
                    {isAr ? 'حذف الرسالة المخالفة أيضاً قبل التايم أوت / الحظر' : 'Also delete the offending message'}
                  </span>
                </label>
              )}

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-[#F5F0E8]">
                  {isAr ? 'سبب العقوبة (اختياري)' : 'Moderation Reason (optional)'}
                </span>
                <input
                  type="text"
                  maxLength={120}
                  value={wordForm.reason}
                  onChange={(e) => setWordForm({ ...wordForm, reason: e.target.value })}
                  placeholder={isAr ? 'مثال: استخدام ألفاظ مخالفة لقوانين البث' : 'e.g. Prohibited language in chat'}
                  className={inputBase}
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-[#F5F0E8]">
                  {isAr
                    ? 'رد تحذيري تلقائي في الشات (اختياري — يدعم {user})'
                    : 'Optional Warning Reply in Chat (supports {user} & {reason})'}
                </span>
                <input
                  type="text"
                  maxLength={240}
                  value={wordForm.warningReply}
                  onChange={(e) => setWordForm({ ...wordForm, warningReply: e.target.value })}
                  placeholder={isAr ? 'مثال: @{user} ممنوع استخدام هذه الكلمة في الشات.' : 'e.g. @{user} please follow chat rules.'}
                  className={inputBase}
                />
              </label>
            </>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#2B241D]">
            <button type="button" onClick={() => setWordModalOpen(false)} className={btnSecondary}>
              {t.cancel}
            </button>
            <button type="submit" disabled={savingWord} className={btnPrimary}>
              <Save className="w-3.5 h-3.5" />
              <span>{savingWord ? t.loading : t.save}</span>
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={bulkModalOpen}
        onClose={() => setBulkModalOpen(false)}
        title={
          activeListTab === 'ALLOW'
            ? isAr
              ? 'إضافة جماعية — كلمات مسموحة'
              : 'Bulk Add — Allowlist'
            : activeListTab === 'NAME'
              ? isAr
                ? 'إضافة جماعية — أسماء ممنوعة'
                : 'Bulk Add — Blocked Names'
              : isAr
                ? 'إضافة جماعية — كلمات ممنوعة'
                : 'Bulk Add — Banned Words'
        }
      >
        <form onSubmit={handleBulkSubmit} className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-[#F5F0E8]">
              {isAr ? 'الصق الكلمات (كلمة في كل سطر أو مفصولة بفاصلة)' : 'Paste terms (one per line or comma-separated)'}
            </span>
            <textarea
              rows={6}
              required
              value={bulkText}
              onChange={(e) => setBulkText(e.target.value)}
              placeholder={isAr ? 'كلمة1\nكلمة2\nكلمة3' : 'word1\nword2\nword3'}
              className={inputBase}
            />
          </label>

          {activeListTab !== 'ALLOW' && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs text-[#A89C8E]">{isAr ? 'المطابقة' : 'Match Mode'}</span>
                  <select
                    value={bulkMatchMode}
                    onChange={(e) => setBulkMatchMode(e.target.value as WordMatchMode)}
                    className={inputBase}
                  >
                    <option value="EXACT_WORD">{isAr ? 'ذكي (كلمة + جذور)' : 'Smart Word'}</option>
                    <option value="CONTAINS">{isAr ? 'يحتوي على' : 'Contains'}</option>
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-[#A89C8E]">{isAr ? 'العقوبة لكل القائمة' : 'Punishment'}</span>
                  <select
                    value={bulkAction}
                    onChange={(e) => setBulkAction(e.target.value as AutoModAction)}
                    className={inputBase}
                  >
                    <option value="DELETE">{isAr ? 'حذف الرسالة' : 'Delete'}</option>
                    <option value="TIMEOUT">{isAr ? 'تايم أوت' : 'Timeout'}</option>
                    <option value="BAN">{isAr ? 'حظر دائم' : 'Ban'}</option>
                  </select>
                </label>
              </div>
              {bulkAction === 'TIMEOUT' && (
                <label className="block space-y-1">
                  <span className="text-xs text-[#A89C8E]">{isAr ? 'مدة التايم أوت (بالدقائق)' : 'Minutes'}</span>
                  <input
                    type="number"
                    min={1}
                    max={10080}
                    value={bulkDuration}
                    onChange={(e) => setBulkDuration(Number(e.target.value) || 10)}
                    className={inputBase}
                  />
                </label>
              )}
              <label className="block space-y-1">
                <span className="text-xs text-[#A89C8E]">{isAr ? 'السبب (اختياري)' : 'Reason (optional)'}</span>
                <input
                  type="text"
                  maxLength={120}
                  value={bulkReason}
                  onChange={(e) => setBulkReason(e.target.value)}
                  className={inputBase}
                />
              </label>
            </>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#2B241D]">
            <button type="button" onClick={() => setBulkModalOpen(false)} className={btnSecondary}>
              {t.cancel}
            </button>
            <button type="submit" disabled={savingBulk || !bulkText.trim()} className={btnPrimary}>
              <ListPlus className="w-3.5 h-3.5" />
              <span>{savingBulk ? t.loading : isAr ? 'إضافة الكل' : 'Add All'}</span>
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={starterModalOpen}
        onClose={() => setStarterModalOpen(false)}
        title={isAr ? 'استيراد القائمة الجاهزة (عربي + عربييزي + إنجليزي)' : 'Import Starter Word Pack'}
      >
        <form onSubmit={handleImportStarterPack} className="space-y-4">
          <p className="text-xs text-[#A89C8E] leading-relaxed">
            {isAr
              ? 'ستتم إضافة 54 كلمة شائعة مسيئة (عربي + عربييزي + إنجليزي) مع 3 كلمات استثناء مسموحة (خولة، زبون، زبونة) بدون تكرار أي كلمة موجودة لديك مسبقاً، ويمكنك تعديل عقوبة أي كلمة لاحقاً.'
              : 'Imports 54 curated Arabic, Arabizi, and English blocked terms plus 3 allowlist entries without duplicating existing rules. You can customize any word punishment afterward.'}
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-[#F5F0E8]">
                {isAr ? 'العقوبة الافتراضية للقائمة' : 'Default Punishment'}
              </span>
              <select
                value={starterAction}
                onChange={(e) => setStarterAction(e.target.value as AutoModAction)}
                className={inputBase}
              >
                <option value="DELETE">{isAr ? 'حذف الرسالة فقط' : 'Delete message only'}</option>
                <option value="TIMEOUT">{isAr ? 'تايم أوت (Timeout)' : 'Timeout user'}</option>
                <option value="BAN">{isAr ? 'حظر دائم (Ban)' : 'Permanent Ban'}</option>
              </select>
            </label>

            {starterAction === 'TIMEOUT' && (
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-[#F5F0E8]">
                  {isAr ? 'مدة التايم أوت (دقائق)' : 'Duration (minutes)'}
                </span>
                <input
                  type="number"
                  min={1}
                  max={10080}
                  value={starterDuration}
                  onChange={(e) => setStarterDuration(Number(e.target.value) || 10)}
                  className={inputBase}
                />
              </label>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#2B241D]">
            <button type="button" onClick={() => setStarterModalOpen(false)} className={btnSecondary}>
              {t.cancel}
            </button>
            <button type="submit" disabled={importingStarter} className={btnPrimary}>
              <Download className="w-3.5 h-3.5" />
              <span>{importingStarter ? t.loading : isAr ? 'استيراد القائمة الآن' : 'Import Now'}</span>
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

function SpamActionControls({
  filter,
  canManage,
  isAr,
  onChange,
}: {
  filter: SpamFilterConfig;
  canManage: boolean;
  isAr: boolean;
  onChange: (patch: Partial<SpamFilterConfig>) => void;
}) {
  return (
    <div className="space-y-2.5 pt-2 border-t border-[#2B241D]">
      <div className="grid grid-cols-2 gap-3">
        <label className="block space-y-1">
          <span className="text-[11px] text-[#A89C8E]">{isAr ? 'العقوبة' : 'Action'}</span>
          <select
            disabled={!canManage}
            value={filter.action}
            onChange={(e) => onChange({ action: e.target.value as AutoModAction })}
            className={inputBase}
          >
            <option value="DELETE">{isAr ? 'حذف الرسالة' : 'Delete'}</option>
            <option value="TIMEOUT">{isAr ? 'تايم أوت' : 'Timeout'}</option>
            <option value="BAN">{isAr ? 'حظر دائم' : 'Ban'}</option>
          </select>
        </label>

        {filter.action === 'TIMEOUT' ? (
          <label className="block space-y-1">
            <span className="text-[11px] text-[#A89C8E]">{isAr ? 'المدة (دقائق)' : 'Minutes'}</span>
            <input
              type="number"
              min={1}
              max={10080}
              disabled={!canManage}
              value={filter.durationMinutes}
              onChange={(e) => onChange({ durationMinutes: Number(e.target.value) || 5 })}
              className={inputBase}
            />
          </label>
        ) : (
          <label className="block space-y-1">
            <span className="text-[11px] text-[#A89C8E]">{isAr ? 'السبب' : 'Reason'}</span>
            <input
              type="text"
              maxLength={120}
              disabled={!canManage}
              value={filter.reason}
              onChange={(e) => onChange({ reason: e.target.value })}
              className={inputBase}
            />
          </label>
        )}
      </div>

      {filter.action === 'TIMEOUT' && (
        <label className="block space-y-1">
          <span className="text-[11px] text-[#A89C8E]">{isAr ? 'سبب التايم أوت' : 'Timeout Reason'}</span>
          <input
            type="text"
            maxLength={120}
            disabled={!canManage}
            value={filter.reason}
            onChange={(e) => onChange({ reason: e.target.value })}
            className={inputBase}
          />
        </label>
      )}

      {filter.action !== 'DELETE' && (
        <label className="flex items-center gap-2 text-[11px] text-[#A89C8E] cursor-pointer">
          <input
            type="checkbox"
            disabled={!canManage}
            checked={filter.deleteMessage}
            onChange={(e) => onChange({ deleteMessage: e.target.checked })}
            className="accent-[#D4A373]"
          />
          <span>{isAr ? 'حذف الرسالة المخالفة أيضاً' : 'Also delete offending message'}</span>
        </label>
      )}
    </div>
  );
}
