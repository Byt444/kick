import React, { useCallback, useEffect, useState } from 'react';
import { BarChart3, Gavel, MessageSquare, MonitorPlay, Radio, RefreshCw, Send, Shield } from 'lucide-react';
import { useI18n, type PageId } from '../i18n/translations.ts';
import { apiRequest, ApiError } from '../services/api.ts';
import { MANSOURKO_LOGO_URL } from '../layouts/DashboardLayout.tsx';
import {
  ActionTypeLabel,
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
import { TopModeratorsWidget, type TopModeratorsSummary } from '../components/TopModeratorsWidget.tsx';

interface OverviewResponse {
  kickConnection: {
    oauthConfigured: boolean;
    connected: boolean;
    account: { kickUsername: string; kickUserId: string; scopes: string[]; isExpired: boolean } | null;
  };
  activeChannel: {
    broadcasterUserId: string;
    slug: string;
    channelName: string;
    streamTitle: string | null;
    categoryName: string | null;
    isLive: boolean;
    viewerCount: number | null;
  } | null;
  activeMode: {
    id: number;
    modeName: string;
    startedAt: string;
    scheduledEndAt: string | null;
    remainingSeconds: number | null;
  } | null;
  moderatorsSummary: {
    total: number;
    active: number;
    inactive: number;
    noRecentActivity: number;
    presenceUnknown: number;
  };
  topModerators: TopModeratorsSummary;
  inactivityAlerts: Array<{
    id: number;
    username: string;
    kickUserId: string;
    minutesSinceLastActivity: number | null;
    lastActivityAt: string | null;
  }>;
  recentModerationEvents: Array<{
    id: number;
    moderator_username: string | null;
    target_username: string | null;
    action_type: string;
    reason: string | null;
    result: string;
    occurred_at: string;
  }>;
  counts: {
    moderationEvents24h: number;
    chatMessages24h: number;
    webhooksVerifiedTotal: number;
    streamModesEnabled: number;
  };
  settings: {
    moderatorActiveMinutes: number;
    moderatorInactiveAlertMinutes: number;
  };
}

function formatSeconds(sec: number | null): string {
  if (sec == null) return '—';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function OverviewPage({
  canSendChat,
  onNavigate,
  onToast,
  refreshSignal,
}: {
  canSendChat: boolean;
  onNavigate: (page: PageId) => void;
  onToast: (tone: 'success' | 'error' | 'warning' | 'info', msg: string) => void;
  refreshSignal: number;
}) {
  const { t, lang, formatDateTime } = useI18n();
  const isAr = lang === 'ar';
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [quickMessage, setQuickMessage] = useState('');
  const [sendingQuick, setSendingQuick] = useState(false);

  const handleQuickSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const content = quickMessage.trim();
    if (!content) return;
    setSendingQuick(true);
    try {
      await apiRequest('/api/chat/send', {
        method: 'POST',
        body: { content },
      });
      setQuickMessage('');
      onToast('success', t.overview.quickChatSent);
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Failed to send message');
    } finally {
      setSendingQuick(false);
    }
  };

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiRequest<OverviewResponse>('/api/overview');
      setData(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load overview');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshSignal]);

  useEffect(() => {
    if (!data?.activeMode?.scheduledEndAt) return;
    const timer = setInterval(() => setTick((v) => v + 1), 1000);
    return () => clearInterval(timer);
  }, [data?.activeMode?.scheduledEndAt]);

  const liveRemaining = React.useMemo(() => {
    void tick;
    if (!data?.activeMode?.scheduledEndAt) return null;
    return Math.max(0, Math.floor((Date.parse(data.activeMode.scheduledEndAt) - Date.now()) / 1000));
  }, [data?.activeMode?.scheduledEndAt, tick]);

  return (
    <div>
      <PageHeader
        title={t.overview.title}
        subtitle={t.overview.subtitle}
        actions={
          <button type="button" onClick={load} className={btnSecondary}>
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{t.refresh}</span>
          </button>
        }
      />

      {error && (
        <div className="mb-5">
          <ErrorBanner message={error} onRetry={load} retryLabel={t.retry} />
        </div>
      )}

      {loading || !data ? (
        <LoadingBlock label={t.loading} />
      ) : (
        <div className="space-y-6">

          <div className="relative overflow-hidden rounded-xl border border-[#2B241D] bg-[#12100E]">
            <img
              src={MANSOURKO_LOGO_URL}
              alt="MANSOURKO CONTROL"
              className="absolute inset-0 w-full h-full object-cover object-center opacity-25 pointer-events-none select-none"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-[#090807]/95 via-[#090807]/80 to-[#090807]/90 pointer-events-none" />
            <div className="relative px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-4 min-w-0">
                <div className="w-12 h-12 rounded-lg overflow-hidden border border-[#D4A373]/40 bg-[#090807] shrink-0">
                  <img
                    src={MANSOURKO_LOGO_URL}
                    alt="MK"
                    className="w-full h-full object-cover object-center scale-[3.1]"
                  />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold tracking-[0.14em] uppercase text-[#D4A373]">
                    MANSOURKO CONTROL
                  </div>
                  <div className="text-sm font-medium text-[#F5F0E8] truncate mt-0.5">
                    {data.activeChannel
                      ? `${data.activeChannel.channelName}${data.activeChannel.categoryName ? ` · ${data.activeChannel.categoryName}` : ''}`
                      : t.noTargetSelected}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs shrink-0">
                <StatusText
                  tone={data.kickConnection.connected ? 'positive' : 'warning'}
                  label={
                    data.kickConnection.connected && data.kickConnection.account
                      ? `@${data.kickConnection.account.kickUsername}`
                      : t.disconnected
                  }
                />
                <span className="text-[#84786B]">·</span>
                <StatusText
                  tone={data.activeChannel?.isLive ? 'positive' : 'neutral'}
                  label={data.activeChannel?.isLive ? t.live : t.offline}
                />
                <button type="button" onClick={() => onNavigate('streamer-room')} className={btnPrimary}>
                  <MonitorPlay className="w-3.5 h-3.5" />
                  <span>{t.nav['streamer-room']}</span>
                </button>
                <button type="button" onClick={() => onNavigate('moderator-analytics')} className={btnSecondary}>
                  <BarChart3 className="w-3.5 h-3.5 text-[#E5BC92]" />
                  <span>{t.nav['moderator-analytics']}</span>
                </button>
                <button type="button" onClick={() => onNavigate('categories')} className={btnSecondary}>
                  {t.nav.categories}
                </button>
              </div>
            </div>
          </div>

          {canSendChat && (
            <SectionPanel
              title={t.overview.quickChatTitle}
              action={
                <button type="button" onClick={() => onNavigate('chat')} className={btnSecondary}>
                  <MessageSquare className="w-3.5 h-3.5 text-[#D4A373]" />
                  <span>{t.overview.quickChatOpenFull}</span>
                </button>
              }
            >
              {!data.kickConnection.connected ? (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-[#A89C8E]">
                  <span>{t.overview.quickChatNeedKick}</span>
                  <button type="button" onClick={() => onNavigate('kick-connection')} className={btnSecondary}>
                    {t.overview.configureKick}
                  </button>
                </div>
              ) : !data.activeChannel ? (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-[#A89C8E]">
                  <span>{t.overview.quickChatNeedTarget}</span>
                  <button type="button" onClick={() => onNavigate('target-channel')} className={btnSecondary}>
                    {t.overview.selectTarget}
                  </button>
                </div>
              ) : (
                <form onSubmit={handleQuickSend} className="space-y-2">
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                    <input
                      type="text"
                      maxLength={500}
                      value={quickMessage}
                      onChange={(e) => setQuickMessage(e.target.value)}
                      placeholder={t.overview.quickChatPlaceholder}
                      className={inputBase}
                    />
                    <button
                      type="submit"
                      disabled={sendingQuick || !quickMessage.trim()}
                      className={btnPrimary}
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{sendingQuick ? t.loading : t.overview.quickChatSend}</span>
                    </button>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-[#84786B]">
                    <span>
                      {t.chat.sendingTo}: <span className="text-[#D4A373] font-medium">{data.activeChannel.channelName}</span>
                      {data.kickConnection.account ? ` · ${t.chat.sendingAs}: @${data.kickConnection.account.kickUsername}` : ''}
                    </span>
                    <span className="font-mono tabular-nums">{quickMessage.length} / 500</span>
                  </div>
                </form>
              )}
            </SectionPanel>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <StatMetric
              label={t.overview.kpiModerators}
              value={data.moderatorsSummary.total}
              hint={`${t.overview.kpiActiveMods}: ${data.moderatorsSummary.active} · ${t.mods.statusNoRecent}: ${data.moderatorsSummary.noRecentActivity}`}
              tone={data.moderatorsSummary.active > 0 ? 'positive' : 'neutral'}
              icon={Shield}
            />
            <StatMetric
              label={t.overview.kpiModEvents24h}
              value={data.counts.moderationEvents24h}
              tone="warning"
              icon={Gavel}
            />
            <StatMetric
              label={t.overview.kpiChat24h}
              value={data.counts.chatMessages24h}
              tone="brand"
              icon={MessageSquare}
            />
            <StatMetric
              label={t.overview.kpiWebhooks}
              value={data.counts.webhooksVerifiedTotal}
              tone={data.counts.webhooksVerifiedTotal > 0 ? 'positive' : 'neutral'}
              icon={Radio}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <SectionPanel
              title={t.overview.kickAccountCard}
              action={
                <button type="button" onClick={() => onNavigate('kick-connection')} className={btnSecondary}>
                  {t.overview.configureKick}
                </button>
              }
            >
              {data.kickConnection.connected && data.kickConnection.account ? (
                <div className="space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-[#F5F0E8]">
                      @{data.kickConnection.account.kickUsername}
                    </span>
                    <StatusText
                      tone={data.kickConnection.account.isExpired ? 'warning' : 'positive'}
                      label={data.kickConnection.account.isExpired ? t.disconnected : t.connected}
                    />
                  </div>
                  <div className="text-[#A89C8E] font-mono tabular-nums">
                    ID: {data.kickConnection.account.kickUserId} · {data.kickConnection.account.scopes.length} scopes
                  </div>
                </div>
              ) : (
                <div className="space-y-2 text-xs text-[#A89C8E]">
                  <StatusText tone="warning" label={t.disconnected} />
                  <p>{t.kick.notConfiguredBody}</p>
                </div>
              )}
            </SectionPanel>

            <SectionPanel
              title={t.overview.targetChannelCard}
              action={
                <button type="button" onClick={() => onNavigate('target-channel')} className={btnSecondary}>
                  {t.overview.selectTarget}
                </button>
              }
            >
              {data.activeChannel ? (
                <div className="space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[#F5F0E8] truncate">
                      {data.activeChannel.channelName}
                    </span>
                    <StatusText
                      tone={data.activeChannel.isLive ? 'positive' : 'neutral'}
                      label={data.activeChannel.isLive ? t.live : t.offline}
                    />
                  </div>
                  <div className="text-[#A89C8E]">
                    {data.activeChannel.categoryName || '—'} ·{' '}
                    <span className="font-mono tabular-nums">ID: {data.activeChannel.broadcasterUserId}</span>
                  </div>
                  {data.activeChannel.streamTitle && (
                    <div className="text-[#D6CCBF] truncate">{data.activeChannel.streamTitle}</div>
                  )}
                </div>
              ) : (
                <div className="space-y-2 text-xs text-[#A89C8E]">
                  <StatusText tone="warning" label={t.noTargetSelected} />
                  <p>{t.target.subtitle}</p>
                </div>
              )}
            </SectionPanel>

            <SectionPanel
              title={t.overview.activeModeCard}
              action={
                <button type="button" onClick={() => onNavigate('stream-modes')} className={btnPrimary}>
                  {t.overview.openModes}
                </button>
              }
            >
              {data.activeMode ? (
                <div className="space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[#D4A373] truncate">{data.activeMode.modeName}</span>
                    <span className="font-mono tabular-nums text-sm font-semibold text-[#F5F0E8]">
                      {formatSeconds(liveRemaining)}
                    </span>
                  </div>
                  <div className="text-[#A89C8E] font-mono tabular-nums">
                    {formatDateTime(data.activeMode.startedAt)}
                  </div>
                </div>
              ) : (
                <div className="text-xs text-[#A89C8E] py-2">{t.overview.noActiveMode}</div>
              )}
            </SectionPanel>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
            <TopModeratorsWidget
              summary={data.topModerators}
              onNavigate={onNavigate}
              className="lg:col-span-2"
            />

            <SectionPanel title={t.overview.inactivityAlerts} className="lg:col-span-1">
              {data.inactivityAlerts.length === 0 ? (
                <EmptyState title={t.overview.noInactivityAlerts} />
              ) : (
                <div className="divide-y divide-[#2B241D]">
                  {data.inactivityAlerts.map((mod) => (
                    <div key={mod.id} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-[#F5F0E8] truncate">{mod.username}</div>
                        <div className="text-xs text-[#A89C8E] font-mono tabular-nums">
                          ID: {mod.kickUserId}
                        </div>
                      </div>
                      <StatusText
                        tone="warning"
                        label={
                          mod.minutesSinceLastActivity != null
                            ? `${Math.round(mod.minutesSinceLastActivity)}m`
                            : t.mods.statusNoRecent
                        }
                      />
                    </div>
                  ))}
                </div>
              )}
            </SectionPanel>
          </div>

          <SectionPanel
            title={t.overview.recentModActions}
            action={
              <button type="button" onClick={() => onNavigate('moderation-logs')} className={btnSecondary}>
                {t.nav['moderation-logs']}
              </button>
            }
          >
            {data.recentModerationEvents.length === 0 ? (
              <EmptyState title={t.noData} />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[#2B241D] text-[#A89C8E]">
                      <th className="py-2 text-start font-medium">{t.logs.actionType}</th>
                      <th className="py-2 text-start font-medium">{t.logs.moderator}</th>
                      <th className="py-2 text-start font-medium">{t.logs.targetUser}</th>
                      <th className="py-2 text-start font-medium">{t.logs.reason}</th>
                      <th className="py-2 text-start font-medium">{t.logs.result}</th>
                      <th className="py-2 text-end font-medium">{t.logs.timestamp}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#221D18]">
                    {data.recentModerationEvents.map((ev) => (
                      <tr key={ev.id}>
                        <td className="py-3">
                          <ActionTypeLabel actionType={ev.action_type} isAr={isAr} />
                        </td>
                        <td className="py-3 text-[#EAE2D8] font-medium">{ev.moderator_username || '—'}</td>
                        <td className="py-3 text-[#CFC7BD]">{ev.target_username || '—'}</td>
                        <td className="py-3 text-[#A89C8E] max-w-[260px] truncate">{ev.reason || '—'}</td>
                        <td className="py-3">
                          <StatusText
                            tone={ev.result === 'SUCCESS' ? 'positive' : 'danger'}
                            label={ev.result}
                          />
                        </td>
                        <td className="py-3 text-end font-mono tabular-nums text-[#B0A69B]">
                          {formatDateTime(ev.occurred_at)}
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
    </div>
  );
}
