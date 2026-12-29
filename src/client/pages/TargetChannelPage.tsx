import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, RefreshCw, Search } from 'lucide-react';
import { useI18n } from '../i18n/translations.ts';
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
import {
  WebhookStatusBar,
  type PusherChatDiagnostics,
  type WebhookDiagnostics,
} from '../components/WebhookStatusBar.tsx';

interface ChannelRecord {
  broadcasterUserId: string;
  slug: string;
  channelName: string;
  streamTitle: string | null;
  categoryId: string | null;
  categoryName: string | null;
  isLive: boolean;
  viewerCount: number | null;
  bannerPicture: string | null;
  chatroomId?: string | null;
  isActive?: boolean;
  lastSyncedAt?: string | null;
}

interface TargetChannelResponse {
  activeChannel: ChannelRecord | null;
  savedChannels: ChannelRecord[];
  webhookUrl?: string;
  webhookDiagnostics?: WebhookDiagnostics;
  pusherDiagnostics?: PusherChatDiagnostics;
  permissionReadiness: {
    kickConnected: boolean;
    connectedKickUsername: string | null;
    connectedKickUserId: string | null;
    isBroadcasterOwner?: boolean;
    canReadChannel: boolean;
    canWriteChannel: boolean;
    canWriteChat: boolean;
    canDeleteMessages?: boolean;
    canBanOrTimeout: boolean;
    canSubscribeWebhooks: boolean;
  };
}

export function TargetChannelPage({
  onToast,
  onChannelChanged,
  refreshSignal,
}: {
  onToast: (tone: 'success' | 'error' | 'warning' | 'info', msg: string) => void;
  onChannelChanged: () => void;
  refreshSignal: number;
}) {
  const { t, lang, formatDateTime } = useI18n();
  const isAr = lang === 'ar';
  const [data, setData] = useState<TargetChannelResponse | null>(null);
  const [slugQuery, setSlugQuery] = useState('');
  const [idQuery, setIdQuery] = useState('');
  const [searchResults, setSearchResults] = useState<ChannelRecord[]>([]);
  const [searching, setSearching] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiRequest<TargetChannelResponse>('/api/target-channel');
      setData(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load target channel');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshSignal]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!slugQuery.trim() && !idQuery.trim()) return;
    setSearching(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (slugQuery.trim()) qs.set('slug', slugQuery.trim());
      if (idQuery.trim()) qs.set('broadcasterUserId', idQuery.trim());
      const res = await apiRequest<{ channels: ChannelRecord[] }>(`/api/target-channel/search?${qs.toString()}`);
      setSearchResults(res.channels);
      if (res.channels.length === 0) {
        onToast('info', 'No Kick channels matched your query.');
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Kick channel search failed');
    } finally {
      setSearching(false);
    }
  };

  const handleSelect = async (ch: ChannelRecord) => {
    setError(null);
    try {
      const res = await apiRequest<{
        activeChannel: ChannelRecord;
        webhookSync?: { attempted: boolean; subscribedCount: number; errors: string[]; webhookUrl: string };
      }>('/api/target-channel/select', {
        method: 'POST',
        body: {
          broadcasterUserId: ch.broadcasterUserId,
          slug: ch.slug,
          channelName: ch.channelName,
          streamTitle: ch.streamTitle,
          categoryId: ch.categoryId,
          categoryName: ch.categoryName,
          isLive: ch.isLive,
          viewerCount: ch.viewerCount,
          bannerPicture: ch.bannerPicture,
        },
      });
      if (res.webhookSync?.attempted && res.webhookSync.errors.length > 0) {
        onToast(
          'warning',
          `Target set to ${ch.channelName}. Webhook note: ${res.webhookSync.errors[0]}`
        );
      } else if (res.webhookSync?.attempted && res.webhookSync.subscribedCount > 0) {
        onToast(
          'success',
          `Target set to ${ch.channelName} & ${res.webhookSync.subscribedCount} live webhooks activated`
        );
      } else {
        onToast('success', `Target channel set to ${ch.channelName}`);
      }
      await load();
      onChannelChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to select target channel');
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    setError(null);
    try {
      await apiRequest('/api/target-channel/sync', { method: 'POST' });
      onToast('success', 'Channel metadata synced from Kick API');
      await load();
      onChannelChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Channel sync failed');
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div>
      <PageHeader
        title={t.target.title}
        subtitle={t.target.subtitle}
        actions={
          data?.activeChannel ? (
            <button type="button" disabled={syncing} onClick={handleSync} className={btnSecondary}>
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>{t.target.syncBtn}</span>
            </button>
          ) : null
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

          <SectionPanel title={t.overview.targetChannelCard}>
            {data.activeChannel ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5 text-xs">
                <div>
                  <div className="text-[#A89C8E] mb-1">{t.target.selectedBadge}</div>
                  <div className="text-base font-semibold text-[#F5F0E8]">{data.activeChannel.channelName}</div>
                  <div className="font-mono text-[#A89C8E] mt-0.5">
                    @{data.activeChannel.slug} · ID: {data.activeChannel.broadcasterUserId}
                  </div>
                </div>
                <div>
                  <div className="text-[#A89C8E] mb-1">{t.target.category}</div>
                  <div className="text-sm font-medium text-[#D4A373]">{data.activeChannel.categoryName || '—'}</div>
                  {data.activeChannel.categoryId && (
                    <div className="font-mono text-[#84786B] mt-0.5">ID: {data.activeChannel.categoryId}</div>
                  )}
                </div>
                <div>
                  <div className="text-[#A89C8E] mb-1">{t.status}</div>
                  <StatusText
                    tone={data.activeChannel.isLive ? 'positive' : 'neutral'}
                    label={data.activeChannel.isLive ? t.live : t.offline}
                  />
                  {data.activeChannel.viewerCount != null && (
                    <div className="font-mono tabular-nums text-[#A89C8E] mt-1">
                      {t.target.viewers}: {data.activeChannel.viewerCount}
                    </div>
                  )}
                </div>
                <div>
                  <div className="text-[#A89C8E] mb-1">{t.target.streamTitle}</div>
                  <div className="text-[#A89C8E]">{data.activeChannel.streamTitle || '—'}</div>
                  <div className="text-[#84786B] font-mono tabular-nums mt-1">
                    {formatDateTime(data.activeChannel.lastSyncedAt)}
                  </div>
                </div>
              </div>
            ) : (
              <EmptyState title={t.noTargetSelected} description={t.target.subtitle} />
            )}
          </SectionPanel>

          {data.activeChannel &&
            data.permissionReadiness.kickConnected &&
            data.permissionReadiness.isBroadcasterOwner === false && (
              <div className="p-4 rounded-xl bg-[#F59E0B]/10 border border-[#F59E0B]/35 flex items-start gap-3 text-xs text-[#FDE68A]">
                <AlertTriangle className="w-4 h-4 text-[#F59E0B] shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-semibold text-[#FEF3C7]">
                    {isAr
                      ? 'تنبيه هام بخصوص تغيير التصنيف (Category) وعنوان البث'
                      : 'Important: Broadcaster Account Required to Change Category & Title'}
                  </div>
                  <p className="leading-relaxed text-[#FDE68A]/90">
                    {isAr
                      ? `أنت متصل حالياً بحساب Kick "@${data.permissionReadiness.connectedKickUsername ?? '—'}" (ID: ${data.permissionReadiness.connectedKickUserId ?? '—'}) بينما القناة المستهدفة هي "${data.activeChannel.channelName}" (ID: ${data.activeChannel.broadcasterUserId}). في Kick API الرسمي، لا يمكن لحساب بوت أو مشرف تغيير الكاتوجري (Category) أو عنوان البث — يجب ربط حساب الستريمر صاحب القناة نفسه من صفحة Kick Connection ليتمكن البوت من تغيير التصنيف.`
                      : `You are currently connected as "@${data.permissionReadiness.connectedKickUsername ?? '—'}" (ID: ${data.permissionReadiness.connectedKickUserId ?? '—'}), whereas the target channel is "${data.activeChannel.channelName}" (ID: ${data.activeChannel.broadcasterUserId}). Kick's official API only allows the channel owner (broadcaster) OAuth token to update category/title. Reconnect using the broadcaster's own Kick account in Kick Connection to enable category switching.`}
                  </p>
                </div>
              </div>
            )}

          {data.activeChannel && (
            <WebhookStatusBar
              webhookUrl={data.webhookUrl}
              diagnostics={data.webhookDiagnostics}
              pusherDiagnostics={data.pusherDiagnostics}
              context="channel"
              onToast={onToast}
              onSubscribed={load}
            />
          )}

          <SectionPanel title={t.target.searchBtn}>
            <form onSubmit={handleSearch} className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-4">
              <input
                type="text"
                value={slugQuery}
                onChange={(e) => setSlugQuery(e.target.value)}
                placeholder={t.target.searchPlaceholder}
                className={inputBase}
              />
              <input
                type="text"
                value={idQuery}
                onChange={(e) => setIdQuery(e.target.value)}
                placeholder={t.target.searchByIdPlaceholder}
                className={inputBase}
              />
              <button type="submit" disabled={searching} className={btnPrimary}>
                <Search className="w-3.5 h-3.5" />
                <span>{searching ? t.loading : t.target.searchBtn}</span>
              </button>
            </form>

            {searchResults.length > 0 && (
              <div className="divide-y divide-[#221D18] border-t border-[#2B241D]">
                {searchResults.map((ch) => (
                  <div key={ch.broadcasterUserId} className="py-3.5 flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[#F5F0E8]">
                        {ch.channelName}{' '}
                        <span className="font-mono text-xs text-[#A89C8E]">#{ch.broadcasterUserId}</span>
                      </div>
                      <div className="text-xs text-[#A89C8E] mt-0.5">
                        {ch.categoryName || '—'} · {ch.isLive ? t.live : t.offline}
                        {ch.streamTitle ? ` · ${ch.streamTitle}` : ''}
                      </div>
                    </div>
                    <button type="button" onClick={() => handleSelect(ch)} className={btnPrimary}>
                      {t.target.selectBtn}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </SectionPanel>

          <SectionPanel title={t.target.readinessTitle}>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              {[
                { label: t.target.permReadChannel, ok: data.permissionReadiness.canReadChannel },
                { label: t.target.permWriteChannel, ok: data.permissionReadiness.canWriteChannel },
                { label: t.target.permWriteChat, ok: data.permissionReadiness.canWriteChat },
                { label: t.target.permDeleteChat, ok: Boolean(data.permissionReadiness.canDeleteMessages) },
                { label: t.target.permBan, ok: data.permissionReadiness.canBanOrTimeout },
                { label: t.target.permWebhooks, ok: data.permissionReadiness.canSubscribeWebhooks },
              ].map((item) => (
                <div
                  key={item.label}
                  className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-md bg-[#090807] border border-[#2B241D]"
                >
                  <span className="text-[#A89C8E]">{item.label}</span>
                  <StatusText tone={item.ok ? 'positive' : 'warning'} label={item.ok ? t.kick.granted : t.kick.missing} />
                </div>
              ))}
            </div>
          </SectionPanel>

          {data.savedChannels.length > 0 && (
            <SectionPanel title={t.target.savedChannels}>
              <div className="divide-y divide-[#221D18]">
                {data.savedChannels.map((ch) => (
                  <div key={ch.broadcasterUserId} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-[#F5F0E8]">
                        {ch.channelName}{' '}
                        <span className="font-mono text-xs text-[#A89C8E]">ID: {ch.broadcasterUserId}</span>
                      </div>
                      <div className="text-xs text-[#A89C8E]">
                        {ch.categoryName || '—'} · {ch.isLive ? t.live : t.offline}
                      </div>
                    </div>
                    {ch.isActive ? (
                      <StatusText tone="positive" label={t.target.selectedBadge} />
                    ) : (
                      <button type="button" onClick={() => handleSelect(ch)} className={btnSecondary}>
                        {t.target.selectBtn}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </SectionPanel>
          )}
        </div>
      )}
    </div>
  );
}
