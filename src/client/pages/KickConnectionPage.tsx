import React, { useCallback, useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, RefreshCw, Trash2, Unlink } from 'lucide-react';
import { useI18n } from '../i18n/translations.ts';
import { apiRequest, ApiError } from '../services/api.ts';
import {
  btnDanger,
  btnPrimary,
  btnSecondary,
  EmptyState,
  ErrorBanner,
  LoadingBlock,
  Modal,
  PageHeader,
  SectionPanel,
  StatusText,
} from '../components/UiPrimitives.tsx';

interface KickStatusResponse {
  oauthConfigured: boolean;
  connected: boolean;
  redirectUri: string;
  webhookUrl: string;
  encryptionKeyConfigured: boolean;
  officialScopes: string[];
  account: {
    kickUserId: string;
    kickUsername: string;
    kickEmail: string | null;
    profilePicture: string | null;
    scopes: string[];
    missingRecommendedScopes: string[];
    expiresAt: string | null;
    isExpired: boolean;
    hasRefreshToken: boolean;
    connectedAt: string;
    updatedAt: string;
  } | null;
}

const CORE_WEBHOOK_EVENTS = [
  { name: 'chat.message.sent', version: 1 },
  { name: 'moderation.banned', version: 1 },
  { name: 'livestream.status.updated', version: 1 },
  { name: 'livestream.metadata.updated', version: 1 },
];

export function KickConnectionPage({
  onToast,
  refreshSignal,
}: {
  onToast: (tone: 'success' | 'error' | 'warning' | 'info', msg: string) => void;
  refreshSignal: number;
}) {
  const { t, formatDateTime } = useI18n();
  const [status, setStatus] = useState<KickStatusResponse | null>(null);
  const [subscriptions, setSubscriptions] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [subsLoading, setSubsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  const loadStatus = useCallback(async () => {
    setError(null);
    try {
      const res = await apiRequest<KickStatusResponse>('/api/kick/status');
      setStatus(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load Kick status');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadSubscriptions = useCallback(async () => {
    setSubsLoading(true);
    try {
      const res = await apiRequest<{ subscriptions: Array<Record<string, unknown>> }>('/api/kick/subscriptions');
      setSubscriptions(res.subscriptions);
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Failed to load Kick webhook subscriptions');
    } finally {
      setSubsLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    loadStatus();
  }, [loadStatus, refreshSignal]);

  useEffect(() => {
    const handleOAuthEvent = (data: { type?: string; message?: string } | null | undefined) => {
      if (data?.type === 'KICK_OAUTH_SUCCESS') {
        onToast('success', data.message || 'Kick connected');
        loadStatus();
      } else if (data?.type === 'KICK_OAUTH_ERROR') {
        onToast('error', data.message || 'Kick OAuth failed');
      }
    };
    const onMsg = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      handleOAuthEvent(event.data);
    };
    window.addEventListener('message', onMsg);

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel('mansourko-kick-oauth');
      channel.onmessage = (event: MessageEvent) => handleOAuthEvent(event.data);
    }

    return () => {
      window.removeEventListener('message', onMsg);
      channel?.close();
    };
  }, [loadStatus, onToast]);

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(key);
      setTimeout(() => setCopiedField(null), 1500);
    } catch {
      onToast('error', 'Clipboard copy failed');
    }
  };

  const handleConnect = async () => {
    setBusy(true);
    setError(null);
    try {
      const { url } = await apiRequest<{ url: string }>('/api/kick/auth-url', {
        method: 'POST',
        body: {},
      });
      const popup = window.open(url, 'kick_oauth_popup', 'width=600,height=740');
      if (!popup) {
        setError('Popup blocked by browser. Please allow popups for this site and click Connect again.');
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to initiate Kick OAuth');
    } finally {
      setBusy(false);
    }
  };

  const handleRefreshToken = async () => {
    setBusy(true);
    setError(null);
    try {
      await apiRequest('/api/kick/refresh', { method: 'POST' });
      onToast('success', 'Kick token refreshed successfully');
      await loadStatus();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Token refresh failed');
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async () => {
    setBusy(true);
    setConfirmDisconnect(false);
    try {
      await apiRequest('/api/kick/disconnect', { method: 'POST' });
      onToast('info', 'Kick account disconnected');
      setSubscriptions([]);
      await loadStatus();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Disconnect failed');
    } finally {
      setBusy(false);
    }
  };

  const handleSubscribeCore = async () => {
    setSubsLoading(true);
    try {
      const res = await apiRequest<{
        subscribedCount?: number;
        eventErrors?: Array<{ name: string; error: string }>;
      }>('/api/kick/subscriptions', {
        method: 'POST',
        body: { events: CORE_WEBHOOK_EVENTS },
      });
      const errs = res.eventErrors ?? [];
      const count = res.subscribedCount ?? 0;
      if (errs.length > 0 && count === 0) {
        onToast('error', errs.map((e) => `${e.name}: ${e.error}`).join(' | '));
      } else if (errs.length > 0) {
        onToast('warning', `Subscribed ${count} events. Errors: ${errs.map((e) => `${e.name}: ${e.error}`).join(' | ')}`);
      } else {
        onToast('success', 'Subscribed to core Kick moderation and chat webhooks');
      }
      await loadSubscriptions();
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Webhook subscription failed');
    } finally {
      setSubsLoading(false);
    }
  };

  const handleDeleteSubscription = async (id: string) => {
    setSubsLoading(true);
    try {
      await apiRequest(`/api/kick/subscriptions/${encodeURIComponent(id)}`, { method: 'DELETE' });
      onToast('info', 'Subscription removed');
      await loadSubscriptions();
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Failed to remove subscription');
    } finally {
      setSubsLoading(false);
    }
  };

  return (
    <div>
      <PageHeader
        title={t.kick.title}
        subtitle={t.kick.subtitle}
        actions={
          <button type="button" onClick={loadStatus} className={btnSecondary}>
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{t.refresh}</span>
          </button>
        }
      />

      {error && (
        <div className="mb-5">
          <ErrorBanner message={error} onRetry={loadStatus} retryLabel={t.retry} />
        </div>
      )}

      {loading || !status ? (
        <LoadingBlock label={t.loading} />
      ) : (
        <div className="space-y-6">
          {!status.oauthConfigured && (
            <div className="p-4 rounded-xl bg-[#D4A373]/10 border border-[#D4A373]/35 text-xs text-[#F5F0E8] space-y-1">
              <div className="font-semibold text-sm text-[#D4A373]">{t.kick.notConfiguredTitle}</div>
              <p className="text-[#A89C8E]">{t.kick.notConfiguredBody}</p>
            </div>
          )}

          <SectionPanel
            title={t.overview.kickAccountCard}
            action={
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busy || !status.oauthConfigured}
                  onClick={handleConnect}
                  className={btnPrimary}
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>{status.connected ? t.kick.reconnectBtn : t.kick.connectBtn}</span>
                </button>
                {status.connected && (
                  <>
                    <button type="button" disabled={busy} onClick={handleRefreshToken} className={btnSecondary}>
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>{t.kick.refreshTokenBtn}</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmDisconnect(true)}
                      className={btnDanger}
                    >
                      <Unlink className="w-3.5 h-3.5" />
                      <span>{t.kick.disconnectBtn}</span>
                    </button>
                  </>
                )}
              </div>
            }
          >
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5 text-xs">
              <div>
                <div className="text-[#A89C8E] mb-1">{t.status}</div>
                {status.connected && status.account ? (
                  <div className="space-y-1">
                    <StatusText
                      tone={status.account.isExpired ? 'warning' : 'positive'}
                      label={status.account.isExpired ? t.disconnected : t.connected}
                    />
                    <div className="text-sm font-semibold text-[#F5F0E8]">@{status.account.kickUsername}</div>
                    <div className="font-mono text-[#A89C8E] tabular-nums">ID: {status.account.kickUserId}</div>
                  </div>
                ) : (
                  <StatusText tone="neutral" label={t.disconnected} />
                )}
              </div>

              <div>
                <div className="text-[#A89C8E] mb-1">{t.kick.tokenExpiry}</div>
                <div className="font-mono tabular-nums text-[#F5F0E8]">
                  {status.account?.expiresAt ? formatDateTime(status.account.expiresAt) : '—'}
                </div>
                <div className="text-[#84786B] mt-1">
                  {status.account
                    ? status.account.hasRefreshToken
                      ? 'Refresh token stored (encrypted)'
                      : 'No refresh token'
                    : '—'}
                </div>
              </div>

              <div>
                <div className="text-[#A89C8E] mb-1">{t.kick.encryptionStatus}</div>
                <StatusText
                  tone={status.encryptionKeyConfigured ? 'positive' : 'warning'}
                  label={status.encryptionKeyConfigured ? t.kick.encryptionEnvOk : t.kick.encryptionLocalWarn}
                />
              </div>
            </div>
          </SectionPanel>

          <SectionPanel title="Kick Developer App URLs">
            <div className="space-y-4">
              <div>
                <label className="block text-xs text-[#A89C8E] mb-1.5">{t.kick.callbackUrlLabel}</label>
                <div className="flex items-center gap-2">
                  <code className="flex-1 px-3 py-2 rounded-md bg-[#090807] border border-[#2B241D] font-mono text-xs text-[#A89C8E] overflow-x-auto">
                    {status.redirectUri}
                  </code>
                  <button
                    type="button"
                    onClick={() => handleCopy('redirect', status.redirectUri)}
                    className={btnSecondary}
                  >
                    {copiedField === 'redirect' ? <Check className="w-3.5 h-3.5 text-[#22C55E]" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedField === 'redirect' ? t.copied : t.copy}</span>
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs text-[#A89C8E] mb-1.5">{t.kick.webhookUrlLabel}</label>
                <div className="flex items-center gap-2">
                  <code className="flex-1 px-3 py-2 rounded-md bg-[#090807] border border-[#2B241D] font-mono text-xs text-[#A89C8E] overflow-x-auto">
                    {status.webhookUrl}
                  </code>
                  <button
                    type="button"
                    onClick={() => handleCopy('webhook', status.webhookUrl)}
                    className={btnSecondary}
                  >
                    {copiedField === 'webhook' ? <Check className="w-3.5 h-3.5 text-[#22C55E]" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedField === 'webhook' ? t.copied : t.copy}</span>
                  </button>
                </div>
              </div>
            </div>
          </SectionPanel>

          <SectionPanel title={t.kick.scopesTitle}>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {status.officialScopes.map((scope) => {
                const granted = status.account?.scopes.includes(scope) ?? false;
                return (
                  <div
                    key={scope}
                    className="flex items-center justify-between px-3.5 py-2.5 rounded-md bg-[#090807] border border-[#2B241D]"
                  >
                    <span className="font-mono text-xs text-[#F5F0E8]">{scope}</span>
                    <StatusText tone={granted ? 'positive' : 'neutral'} label={granted ? t.kick.granted : t.kick.missing} />
                  </div>
                );
              })}
            </div>
          </SectionPanel>

          <SectionPanel
            title={t.kick.subscriptionsTitle}
            action={
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!status.connected || subsLoading}
                  onClick={loadSubscriptions}
                  className={btnSecondary}
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{t.kick.loadSubsBtn}</span>
                </button>
                <button
                  type="button"
                  disabled={!status.connected || subsLoading}
                  onClick={handleSubscribeCore}
                  className={btnPrimary}
                >
                  <span>{t.kick.subscribeCoreBtn}</span>
                </button>
              </div>
            }
          >
            {subsLoading ? (
              <LoadingBlock label={t.loading} />
            ) : subscriptions.length === 0 ? (
              <EmptyState title={t.kick.noSubs} />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[#2B241D] text-[#A89C8E]">
                      <th className="py-2 text-start font-medium">Event</th>
                      <th className="py-2 text-start font-medium">Subscription ID</th>
                      <th className="py-2 text-start font-medium">Broadcaster ID</th>
                      <th className="py-2 text-end font-medium">{t.actions}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#221D18]">
                    {subscriptions.map((sub, idx) => {
                      const id = String(sub.id ?? idx);
                      return (
                        <tr key={id} className="hover:bg-[#1B1714]/60">
                          <td className="py-2.5 font-mono text-[#F5F0E8]">{String(sub.event ?? sub.name ?? '—')}</td>
                          <td className="py-2.5 font-mono text-[#A89C8E]">{id}</td>
                          <td className="py-2.5 font-mono text-[#A89C8E]">{String(sub.broadcaster_user_id ?? '—')}</td>
                          <td className="py-2.5 text-end">
                            <button
                              type="button"
                              onClick={() => handleDeleteSubscription(id)}
                              className={btnDanger}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </SectionPanel>
        </div>
      )}

      <Modal open={confirmDisconnect} title={t.kick.disconnectBtn} onClose={() => setConfirmDisconnect(false)}>
        <p className="text-sm text-[#A89C8E] mb-5">{t.kick.disconnectConfirm}</p>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={() => setConfirmDisconnect(false)} className={btnSecondary}>
            {t.cancel}
          </button>
          <button type="button" onClick={handleDisconnect} className={btnDanger}>
            {t.confirm}
          </button>
        </div>
      </Modal>
    </div>
  );
}
