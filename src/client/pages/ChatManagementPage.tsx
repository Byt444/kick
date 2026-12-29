import React, { useCallback, useEffect, useState } from 'react';
import { Ban, Clock, Link2, Radio, RefreshCw, Reply, Search, Send, Trash2, UserCheck, X } from 'lucide-react';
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
  PageHeader,
  SectionPanel,
  StatusText,
} from '../components/UiPrimitives.tsx';
import {
  WebhookStatusBar,
  type PusherChatDiagnostics,
  type WebhookDiagnostics,
} from '../components/WebhookStatusBar.tsx';

export interface ChatMessageItem {
  messageId: string;
  broadcasterUserId: string;
  senderKickId: string;
  senderUsername: string;
  senderColor: string | null;
  isModerator: boolean;
  isBroadcaster: boolean;
  content: string;
  isDeleted: boolean;
  deletedBy?: string | null;
  source: string;
  sentAt: string;
}

interface ActiveTargetInfo {
  broadcasterUserId: string;
  slug: string;
  channelName: string;
}

export function ChatManagementPage({
  canSend,
  canDelete,
  canModerate,
  liveMessages,
  onSyncMessages,
  onNavigate,
  onToast,
}: {
  canSend: boolean;
  canDelete: boolean;
  canModerate: boolean;
  liveMessages: ChatMessageItem[];
  onSyncMessages: React.Dispatch<React.SetStateAction<ChatMessageItem[]>>;
  onNavigate: (page: PageId) => void;
  onToast: (tone: 'success' | 'error' | 'warning' | 'info', msg: string) => void;
}) {
  const { t, lang, formatDateTime } = useI18n();
  const isAr = lang === 'ar';
  const [search, setSearch] = useState('');
  const [composer, setComposer] = useState('');
  const [replyTo, setReplyTo] = useState<ChatMessageItem | null>(null);
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeChannel, setActiveChannel] = useState<ActiveTargetInfo | null>(null);
  const [kickConnected, setKickConnected] = useState(false);
  const [connectedKickUsername, setConnectedKickUsername] = useState<string | null>(null);
  const [webhookUrl, setWebhookUrl] = useState<string | undefined>(undefined);
  const [webhookDiagnostics, setWebhookDiagnostics] = useState<WebhookDiagnostics | undefined>(undefined);
  const [pusherDiagnostics, setPusherDiagnostics] = useState<PusherChatDiagnostics | undefined>(undefined);

  const [targetUserId, setTargetUserId] = useState('');
  const [targetUsername, setTargetUsername] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [durationMinutes, setDurationMinutes] = useState('10');
  const [reason, setReason] = useState('');
  const [modBusy, setModBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      const res = await apiRequest<{
        activeChannel: ActiveTargetInfo | null;
        kickConnected: boolean;
        connectedKickUsername: string | null;
        webhookUrl?: string;
        webhookDiagnostics?: WebhookDiagnostics;
        pusherDiagnostics?: PusherChatDiagnostics;
        messages: ChatMessageItem[];
      }>(`/api/chat/messages?${qs.toString()}`);
      onSyncMessages(res.messages);
      setActiveChannel(res.activeChannel);
      setKickConnected(res.kickConnected);
      setConnectedKickUsername(res.connectedKickUsername);
      setWebhookUrl(res.webhookUrl);
      setWebhookDiagnostics(res.webhookDiagnostics);
      setPusherDiagnostics(res.pusherDiagnostics);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load chat history');
    } finally {
      setLoading(false);
    }
  }, [search, onSyncMessages]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = composer.trim();
    if (!text) return;
    setSending(true);
    setError(null);
    try {
      const res = await apiRequest<{ ok: boolean; message: ChatMessageItem }>('/api/chat/send', {
        method: 'POST',
        body: {
          content: text,
          replyToMessageId: replyTo?.messageId || undefined,
        },
      });
      if (res.message) {
        onSyncMessages((prev) =>
          prev.some((m) => m.messageId === res.message.messageId) ? prev : [...prev.slice(-199), res.message]
        );
      }
      setComposer('');
      setReplyTo(null);
      onToast('success', t.chat.messageSentSuccess);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Failed to send message';
      setError(msg);
      onToast('error', msg);
    } finally {
      setSending(false);
    }
  };

  const handleDeleteMsg = async (messageId: string) => {
    try {
      await apiRequest(`/api/chat/messages/${encodeURIComponent(messageId)}`, { method: 'DELETE' });
      onToast('info', 'Message deleted via Kick API');
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Failed to delete message');
    }
  };

  const handleLookupUser = async () => {
    const clean = targetUsername.trim().replace(/^@+/, '');
    if (!clean) {
      onToast('warning', isAr ? 'اكتب اسم المستخدم في Kick أولاً' : 'Enter a Kick username first');
      return;
    }
    setLookingUp(true);
    setError(null);
    try {
      const res = await apiRequest<{ user: { userId: string; username: string } }>(
        `/api/kick/lookup-user?username=${encodeURIComponent(clean)}`
      );
      setTargetUserId(res.user.userId);
      setTargetUsername(res.user.username);
      onToast(
        'success',
        isAr ? `تم العثور على @${res.user.username} (ID: ${res.user.userId})` : `Found @${res.user.username} (ID: ${res.user.userId})`
      );
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'User lookup failed';
      onToast('error', msg);
    } finally {
      setLookingUp(false);
    }
  };

  const runModAction = async (mode: 'TIMEOUT' | 'BAN' | 'UNBAN', overrideUser?: { id: string; username: string }) => {
    const uid = (overrideUser?.id ?? targetUserId).trim();
    const uname = (overrideUser?.username ?? targetUsername).trim().replace(/^@+/, '');
    if (!uid && !uname) {
      onToast(
        'warning',
        isAr ? 'أدخل اسم المستخدم في Kick أو الـ User ID أولاً.' : 'Enter a Kick username or Target User ID first.'
      );
      return;
    }

    setModBusy(true);
    setError(null);
    try {
      if (mode === 'UNBAN') {
        const res = await apiRequest<{ targetUserId?: string; targetUsername?: string }>('/api/moderation/unban', {
          method: 'POST',
          body: { targetUserId: uid || undefined, targetUsername: uname || undefined },
        });
        if (!overrideUser && res.targetUserId) setTargetUserId(res.targetUserId);
        onToast('success', `Unbanned ${res.targetUsername || uname || uid}`);
      } else {
        const mins = mode === 'TIMEOUT' ? Math.max(1, Number(durationMinutes) || 10) : undefined;
        const res = await apiRequest<{ targetUserId?: string; targetUsername?: string }>('/api/moderation/ban', {
          method: 'POST',
          body: {
            targetUserId: uid || undefined,
            targetUsername: uname || undefined,
            durationMinutes: mins,
            reason: reason.trim() || undefined,
          },
        });
        if (!overrideUser && res.targetUserId) setTargetUserId(res.targetUserId);
        const label = res.targetUsername || uname || uid;
        onToast('success', mode === 'TIMEOUT' ? `Timed out ${label} for ${mins}m` : `Banned ${label}`);
      }
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Moderation action failed';
      setError(msg);
      onToast('error', msg);
    } finally {
      setModBusy(false);
    }
  };

  const filteredMessages = search.trim()
    ? liveMessages.filter(
        (m) =>
          m.senderUsername.toLowerCase().includes(search.toLowerCase()) ||
          m.content.toLowerCase().includes(search.toLowerCase())
      )
    : liveMessages;

  const readyToSend = Boolean(activeChannel && kickConnected);

  return (
    <div>
      <PageHeader
        title={t.chat.title}
        subtitle={t.chat.subtitle}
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

      <div className="mb-5 rounded-xl bg-[#161412] border border-[#2B241D] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs shadow-sm shadow-black/20">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <div className="inline-flex items-center gap-2">
            <Radio className="w-3.5 h-3.5 text-[#D4A373]" />
            <span className="text-[#A89C8E]">{t.chat.sendingTo}:</span>
            {activeChannel ? (
              <span className="font-semibold text-[#F5F0E8]">
                {activeChannel.channelName}{' '}
                <span className="font-mono text-[#A89C8E] font-normal">#{activeChannel.broadcasterUserId}</span>
              </span>
            ) : (
              <StatusText tone="warning" label={t.noTargetSelected} />
            )}
          </div>
          <span className="text-[#4B4137] hidden sm:inline">·</span>
          <div className="inline-flex items-center gap-2">
            <Link2 className="w-3.5 h-3.5 text-[#D4A373]" />
            <span className="text-[#A89C8E]">{t.chat.sendingAs}:</span>
            {kickConnected && connectedKickUsername ? (
              <StatusText tone="positive" label={`@${connectedKickUsername}`} />
            ) : (
              <StatusText tone="warning" label={t.disconnected} />
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!kickConnected && (
            <button type="button" onClick={() => onNavigate('kick-connection')} className={btnSecondary}>
              {t.overview.configureKick}
            </button>
          )}
          {!activeChannel && (
            <button type="button" onClick={() => onNavigate('target-channel')} className={btnSecondary}>
              {t.overview.selectTarget}
            </button>
          )}
        </div>
      </div>

      <WebhookStatusBar
        webhookUrl={webhookUrl}
        diagnostics={webhookDiagnostics}
        pusherDiagnostics={pusherDiagnostics}
        context="logs"
        onToast={onToast}
        onSubscribed={load}
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">

        <div className={canModerate ? 'lg:col-span-2 space-y-4' : 'lg:col-span-3 space-y-4'}>
          <SectionPanel
            title={t.chat.title}
            action={
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={`${t.search}...`}
                className="px-3 py-1.5 text-xs rounded-lg bg-[#100E0C] border border-[#352E27] text-[#F5F0E8] placeholder-[#8E8479] focus:outline-none focus:border-[#D4A373] focus:ring-2 focus:ring-[#D4A373]/15 w-48 transition-colors"
              />
            }
          >
            {loading ? (
              <LoadingBlock label={t.loading} />
            ) : filteredMessages.length === 0 ? (
              <EmptyState title={t.noData} />
            ) : (
              <div className="max-h-[480px] overflow-y-auto divide-y divide-[#25201B]">
                {filteredMessages.map((msg) => (
                  <div
                    key={msg.messageId}
                    className={`py-2.5 px-2.5 rounded-lg flex items-start justify-between gap-3 text-xs transition-colors hover:bg-[#1E1A16] ${
                      msg.isDeleted
                        ? 'opacity-50'
                        : msg.isBroadcaster
                          ? 'bg-[#D4A373]/[0.05]'
                          : msg.isModerator
                            ? 'bg-[#22C55E]/[0.04]'
                            : ''
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono tabular-nums text-[11px] text-[#9C9287]">
                          {formatDateTime(msg.sentAt)}
                        </span>
                        <span aria-hidden="true" className="text-[#4B4137]">
                          ·
                        </span>
                        <span
                          className="font-semibold"
                          style={{ color: msg.senderColor || (msg.isModerator ? '#D4A373' : '#F5F0E8') }}
                        >
                          {msg.senderUsername}
                        </span>
                        {msg.isBroadcaster && (
                          <span className="text-[11px] font-mono text-[#D4A373]">[{t.chat.broadcasterTag}]</span>
                        )}
                        {msg.isModerator && (
                          <span className="text-[11px] font-mono text-[#22C55E]">[{t.chat.modTag}]</span>
                        )}
                      </div>
                      <p className={`mt-1 break-words text-sm ${msg.isDeleted ? 'line-through text-[#84786B]' : 'text-[#F5F0E8]'}`}>
                        {msg.content}
                      </p>
                      {msg.isDeleted && (
                        <div className="text-[11px] text-[#EF4444] mt-0.5">{t.chat.deletedLabel}</div>
                      )}
                    </div>

                    {!msg.isDeleted && (canSend || canDelete || canModerate) && (
                      <div className="flex items-center gap-1 shrink-0">
                        {canSend && (
                          <button
                            type="button"
                            title={t.chat.replyBtn}
                            onClick={() => setReplyTo(msg)}
                            className="p-1.5 rounded text-[#A89C8E] hover:text-[#D4A373] hover:bg-[#1B1714] cursor-pointer"
                          >
                            <Reply className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            title={t.chat.deleteMsg}
                            onClick={() => handleDeleteMsg(msg.messageId)}
                            className="p-1.5 rounded text-[#A89C8E] hover:text-[#FCA5A5] hover:bg-[#1B1714] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canModerate && !msg.isBroadcaster && (
                          <>
                            <button
                              type="button"
                              title={t.chat.timeoutUser}
                              onClick={() => {
                                setTargetUserId(msg.senderKickId);
                                setTargetUsername(msg.senderUsername);
                              }}
                              className="p-1.5 rounded text-[#A89C8E] hover:text-[#FCD34D] hover:bg-[#1B1714] cursor-pointer"
                            >
                              <Clock className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              title={t.chat.banUser}
                              onClick={() => runModAction('BAN', { id: msg.senderKickId, username: msg.senderUsername })}
                              className="p-1.5 rounded text-[#A89C8E] hover:text-[#EF4444] hover:bg-[#1B1714] cursor-pointer"
                            >
                              <Ban className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {canSend && (
              <form onSubmit={handleSend} className="mt-4 pt-4 border-t border-[#2B241D] space-y-2.5">
                {replyTo && (
                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#100E0C] border border-[#D4A373]/35 text-xs">
                    <span className="text-[#A89C8E] truncate">
                      <span className="text-[#D4A373] font-medium">{t.chat.replyTo} @{replyTo.senderUsername}:</span>{' '}
                      {replyTo.content}
                    </span>
                    <button
                      type="button"
                      onClick={() => setReplyTo(null)}
                      title={t.chat.cancelReply}
                      className="text-[#A89C8E] hover:text-[#F5F0E8] shrink-0 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    maxLength={500}
                    value={composer}
                    onChange={(e) => setComposer(e.target.value)}
                    placeholder={
                      !activeChannel
                        ? t.chat.selectTargetFirst
                        : !kickConnected
                          ? t.chat.connectKickFirst
                          : t.chat.composerPlaceholder
                    }
                    className={inputBase}
                  />
                  <button
                    type="submit"
                    disabled={sending || !composer.trim() || !readyToSend}
                    className={btnPrimary}
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{sending ? t.loading : t.chat.sendBtn}</span>
                  </button>
                </div>

                <div className="flex items-center justify-between text-[11px] text-[#84786B]">
                  <span>
                    {activeChannel
                      ? `${t.chat.sendingTo}: ${activeChannel.channelName}`
                      : t.chat.selectTargetFirst}
                  </span>
                  <span className="font-mono tabular-nums">{composer.length} / 500</span>
                </div>
              </form>
            )}
          </SectionPanel>
        </div>

        {canModerate && (
          <div className="space-y-4">
            <SectionPanel title={t.chat.manualModTitle}>
              <div className="space-y-3 text-xs">
                <div>
                  <label className="block text-[#A89C8E] mb-1">{t.chat.targetUsernameLabel}</label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={targetUsername}
                      onChange={(e) => setTargetUsername(e.target.value)}
                      className={`${inputBase} flex-1`}
                      placeholder="username"
                    />
                    <button
                      type="button"
                      disabled={lookingUp || !targetUsername.trim()}
                      onClick={handleLookupUser}
                      className={btnSecondary}
                      title={isAr ? 'جلب الـ Kick ID تلقائياً من الاسم' : 'Lookup Kick ID from username'}
                    >
                      <Search className="w-3.5 h-3.5" />
                      <span>{lookingUp ? '...' : isAr ? 'جلب ID' : 'Lookup'}</span>
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-[#A89C8E] mb-1">
                    {t.chat.targetUserIdLabel}{' '}
                    <span className="text-[#84786B]">({isAr ? 'اختياري — يُجلب تلقائياً' : 'optional — auto'})</span>
                  </label>
                  <input
                    type="text"
                    value={targetUserId}
                    onChange={(e) => setTargetUserId(e.target.value)}
                    className={inputBase}
                    placeholder={isAr ? 'يُجلب تلقائياً عند التنفيذ' : 'Auto-resolved from username'}
                  />
                </div>
                <div>
                  <label className="block text-[#A89C8E] mb-1">{t.chat.durationMinutesLabel}</label>
                  <input
                    type="number"
                    min={1}
                    max={10080}
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(e.target.value)}
                    className={inputBase}
                  />
                </div>
                <div>
                  <label className="block text-[#A89C8E] mb-1">{t.chat.reasonLabel}</label>
                  <input
                    type="text"
                    maxLength={100}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    className={inputBase}
                  />
                </div>
                <div className="pt-2 flex flex-col gap-2">
                  <button
                    type="button"
                    disabled={modBusy}
                    onClick={() => runModAction('TIMEOUT')}
                    className={btnSecondary}
                  >
                    <Clock className="w-3.5 h-3.5 text-[#F59E0B]" />
                    <span>{t.chat.executeTimeout}</span>
                  </button>
                  <button
                    type="button"
                    disabled={modBusy}
                    onClick={() => runModAction('BAN')}
                    className={btnDanger}
                  >
                    <Ban className="w-3.5 h-3.5" />
                    <span>{t.chat.executeBan}</span>
                  </button>
                  <button
                    type="button"
                    disabled={modBusy}
                    onClick={() => runModAction('UNBAN')}
                    className={btnSecondary}
                  >
                    <UserCheck className="w-3.5 h-3.5 text-[#22C55E]" />
                    <span>{t.chat.executeUnban}</span>
                  </button>
                </div>
              </div>
            </SectionPanel>
          </div>
        )}
      </div>
    </div>
  );
}
