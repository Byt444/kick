import React, { useEffect, useState } from 'react';
import { Check, Copy, Edit3, Radio, RefreshCw, Webhook, Wifi } from 'lucide-react';
import { useI18n } from '../i18n/translations.ts';
import { apiRequest, ApiError } from '../services/api.ts';
import { btnPrimary, btnSecondary, inputBase, StatusText } from './UiPrimitives.tsx';

export interface WebhookDiagnostics {
  verifiedTotal: number;
  rejectedTotal: number;
  lastVerifiedAt: string | null;
  lastEventType: string | null;
  lastRejectedReason: string | null;
}

export type PusherConnectionState =
  | 'IDLE'
  | 'RESOLVING_CHATROOM'
  | 'CONNECTING'
  | 'CONNECTED'
  | 'WAITING_CHATROOM_ID'
  | 'ERROR';

export interface PusherChatDiagnostics {
  state: PusherConnectionState;
  provider?: 'centrifugo' | 'pusher' | null;
  broadcasterUserId: string | null;
  channelSlug: string | null;
  chatroomId: string | null;
  kickChannelId: string | null;
  messagesReceived: number;
  modMessagesDetected: number;
  modEventsReceived: number;
  connectedAt: string | null;
  lastMessageAt: string | null;
  lastError: string | null;
}

const CORE_EVENTS = [
  { name: 'chat.message.sent', version: 1 },
  { name: 'moderation.banned', version: 1 },
  { name: 'livestream.status.updated', version: 1 },
  { name: 'livestream.metadata.updated', version: 1 },
];

export function WebhookStatusBar({
  webhookUrl,
  diagnostics,
  pusherDiagnostics,
  context,
  onToast,
  onSubscribed,
}: {
  webhookUrl?: string;
  diagnostics?: WebhookDiagnostics;
  pusherDiagnostics?: PusherChatDiagnostics;
  context: 'moderators' | 'logs' | 'channel';
  onToast?: (tone: 'success' | 'error' | 'warning' | 'info', msg: string) => void;
  onSubscribed?: () => void;
}) {
  const { lang, formatDateTime } = useI18n();
  const [subscribing, setSubscribing] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [savingChatroom, setSavingChatroom] = useState(false);
  const [showChatroomEditor, setShowChatroomEditor] = useState(false);
  const [chatroomInput, setChatroomInput] = useState(pusherDiagnostics?.chatroomId ?? '');
  const [localPusher, setLocalPusher] = useState<PusherChatDiagnostics | undefined>(pusherDiagnostics);
  const [copied, setCopied] = useState(false);
  const [inlineMsg, setInlineMsg] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    setLocalPusher(pusherDiagnostics);
    if (pusherDiagnostics?.chatroomId) {
      setChatroomInput(pusherDiagnostics.chatroomId);
    }
  }, [pusherDiagnostics]);

  useEffect(() => {
    if (localPusher?.state !== 'CONNECTING' && localPusher?.state !== 'RESOLVING_CHATROOM') {
      return;
    }
    let cancelled = false;
    let attempts = 0;
    const timer = window.setInterval(async () => {
      attempts += 1;
      if (cancelled || attempts > 6) {
        window.clearInterval(timer);
        return;
      }
      try {
        const res = await apiRequest<{ pusherDiagnostics?: PusherChatDiagnostics }>('/api/kick/status');
        if (!cancelled && res.pusherDiagnostics) {
          setLocalPusher(res.pusherDiagnostics);
          if (res.pusherDiagnostics.state === 'CONNECTED' || res.pusherDiagnostics.state === 'ERROR') {
            window.clearInterval(timer);
          }
        }
      } catch {
      }
    }, 2500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [localPusher?.state]);

  if (!diagnostics && !webhookUrl && !localPusher) return null;

  const isAr = lang === 'ar';
  const verified = diagnostics?.verifiedTotal ?? 0;
  const rejected = diagnostics?.rejectedTotal ?? 0;

  const copyUrl = async () => {
    if (!webhookUrl) return;
    try {
      await navigator.clipboard.writeText(webhookUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
    }
  };

  const handlePusherReconnect = async () => {
    setReconnecting(true);
    setInlineMsg(null);
    try {
      const res = await apiRequest<{ ok: boolean; pusherDiagnostics: PusherChatDiagnostics }>(
        '/api/target-channel/pusher-reconnect',
        { method: 'POST' }
      );
      setLocalPusher(res.pusherDiagnostics);
      if (res.pusherDiagnostics.state === 'CONNECTED' || res.pusherDiagnostics.state === 'CONNECTING') {
        const msg = isAr
          ? `تم الاتصال بمحرك الشات المباشر (Chatroom #${res.pusherDiagnostics.chatroomId}).`
          : `Direct live chat stream connected (Chatroom #${res.pusherDiagnostics.chatroomId}).`;
        setInlineMsg({ tone: 'success', text: msg });
        onToast?.('success', msg);
      } else if (res.pusherDiagnostics.state === 'WAITING_CHATROOM_ID') {
        setShowChatroomEditor(true);
        const msg = isAr
          ? 'تعذّر جلب Chatroom ID تلقائياً بسبب حماية Cloudflare. أدخل رقم Chatroom ID يدوياً أدناه مرة واحدة فقط.'
          : 'Auto-lookup blocked by Cloudflare. Enter your numeric Chatroom ID below once to connect permanently.';
        setInlineMsg({ tone: 'error', text: msg });
        onToast?.('warning', msg);
      } else if (res.pusherDiagnostics.lastError) {
        setInlineMsg({ tone: 'error', text: res.pusherDiagnostics.lastError });
        onToast?.('error', res.pusherDiagnostics.lastError);
      }
      onSubscribed?.();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Failed to reconnect live chat engine';
      setInlineMsg({ tone: 'error', text: msg });
      onToast?.('error', msg);
    } finally {
      setReconnecting(false);
    }
  };

  const handleSaveChatroomId = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = chatroomInput.trim();
    if (!/^\d+$/.test(cleaned)) {
      const msg = isAr ? 'رقم Chatroom ID يجب أن يكون أرقاماً فقط (مثال: 12345678).' : 'Chatroom ID must contain digits only.';
      setInlineMsg({ tone: 'error', text: msg });
      onToast?.('error', msg);
      return;
    }
    setSavingChatroom(true);
    setInlineMsg(null);
    try {
      const res = await apiRequest<{ ok: boolean; pusherDiagnostics: PusherChatDiagnostics }>(
        '/api/target-channel/chatroom',
        { method: 'POST', body: { chatroomId: cleaned } }
      );
      setLocalPusher(res.pusherDiagnostics);
      setShowChatroomEditor(false);
      const msg = isAr
        ? `تم حفظ Chatroom ID (#${cleaned}) وربط الشات المباشر بنجاح!`
        : `Saved Chatroom ID (#${cleaned}) and connected live chat stream!`;
      setInlineMsg({ tone: 'success', text: msg });
      onToast?.('success', msg);
      onSubscribed?.();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Failed to save Chatroom ID';
      setInlineMsg({ tone: 'error', text: msg });
      onToast?.('error', msg);
    } finally {
      setSavingChatroom(false);
    }
  };

  const handleSubscribe = async () => {
    setSubscribing(true);
    setInlineMsg(null);
    try {
      const res = await apiRequest<{
        subscribedCount?: number;
        eventErrors?: Array<{ name: string; error: string }>;
      }>('/api/kick/subscriptions', {
        method: 'POST',
        body: { events: CORE_EVENTS },
      });
      const count = res.subscribedCount ?? 0;
      const errs = res.eventErrors ?? [];
      if (errs.length > 0 && count === 0) {
        const msg = errs.map((e) => `${e.name}: ${e.error}`).join(' | ');
        setInlineMsg({ tone: 'error', text: msg });
        onToast?.('error', msg);
      } else if (errs.length > 0) {
        const msg = isAr
          ? `تم تفعيل ${count} أحداث، مع أخطاء: ${errs.map((e) => `${e.name}: ${e.error}`).join(' | ')}`
          : `Subscribed ${count} events with partial errors: ${errs.map((e) => `${e.name}: ${e.error}`).join(' | ')}`;
        setInlineMsg({ tone: 'error', text: msg });
        onToast?.('warning', msg);
      } else {
        const msg = isAr
          ? 'تم تفعيل اشتراكات Kick Webhook بنجاح (الشات، التايم أوت، البان، حالة البث).'
          : 'Subscribed to Kick live webhooks (chat, timeouts, bans, livestream status).';
        setInlineMsg({ tone: 'success', text: msg });
        onToast?.('success', msg);
      }
      onSubscribed?.();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Webhook subscription failed';
      setInlineMsg({ tone: 'error', text: msg });
      onToast?.('error', msg);
    } finally {
      setSubscribing(false);
    }
  };

  const pusherStateMeta = (() => {
    const st = localPusher?.state;
    if (st === 'CONNECTED') {
      return {
        tone: 'positive' as const,
        label: isAr
          ? `متصل مباشرة · ${localPusher?.messagesReceived ?? 0} رسالة (${localPusher?.modMessagesDetected ?? 0} للمشرفين)`
          : `Connected · ${localPusher?.messagesReceived ?? 0} msgs (${localPusher?.modMessagesDetected ?? 0} mod)`,
      };
    }
    if (st === 'CONNECTING' || st === 'RESOLVING_CHATROOM') {
      return {
        tone: 'warning' as const,
        label: isAr ? 'جاري الاتصال بالشات المباشر...' : 'Connecting to live chat...',
      };
    }
    if (st === 'WAITING_CHATROOM_ID') {
      return {
        tone: 'warning' as const,
        label: isAr ? 'بانتظار رقم Chatroom ID' : 'Chatroom ID required',
      };
    }
    if (st === 'ERROR') {
      return {
        tone: 'danger' as const,
        label: isAr ? 'انقطع الاتصال — يعيد المحاولة' : 'Disconnected — retrying',
      };
    }
    return {
      tone: 'neutral' as const,
      label: isAr ? 'في وضع الانتظار' : 'Idle',
    };
  })();

  const webhookDescription =
    context === 'moderators'
      ? isAr
        ? 'محرك الشات المباشر يلتقط رسائل وحضور المشرفين تلقائياً فور كتابتهم في الشات (بشارة Mod أو من قائمة المشرفين) حتى بدون Webhooks.'
        : 'Direct Live Chat Engine captures moderator messages & attendance automatically in real time — even without external Webhooks.'
      : context === 'logs'
        ? isAr
          ? 'يلتقط محرك الشات المباشر التايم أوت والبان وحذف الرسائل فور حدوثها في شات Kick، مع دعم Webhooks كنسخة احتياطية.'
          : 'Direct Live Chat Engine captures bans, timeouts, and deletions live from Kick chat, backed up by Official Webhooks.'
        : isAr
          ? 'يعتمد البوت على اتصال مباشر بشات Kick (Pusher) لرصد الشات وحضور المشرفين، مع Kick Webhooks كمسار احتياطي متزامن.'
          : 'Uses a direct Kick Pusher chat connection for real-time chat & moderator attendance, backed by Official Kick Webhooks.';

  const needManualChatroom = localPusher?.state === 'WAITING_CHATROOM_ID' || showChatroomEditor;

  return (
    <div className="mb-5 p-4 rounded-xl bg-[#12100E] border border-[#2B241D] space-y-3">
      {localPusher && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1 min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <Wifi
                  className={`w-4 h-4 shrink-0 ${
                    localPusher.state === 'CONNECTED' ? 'text-[#34D399]' : 'text-[#D4A373]'
                  }`}
                />
                <span className="text-xs font-semibold text-[#F5F0E8]">
                  {isAr ? 'محرك الشات المباشر (Kick Live Chat Engine)' : 'Direct Live Chat Engine (Kick Pusher)'}
                </span>
                <StatusText tone={pusherStateMeta.tone} label={pusherStateMeta.label} />
                {localPusher.chatroomId && (
                  <span className="text-[11px] font-mono text-[#A89C8E]">
                    Chatroom #{localPusher.chatroomId}
                    {localPusher.provider ? ` · ${localPusher.provider === 'centrifugo' ? 'Centrifugo' : 'Pusher'}` : ''}
                  </span>
                )}
              </div>
              <p className="text-xs text-[#A89C8E] leading-relaxed">{webhookDescription}</p>
              {localPusher.lastError && localPusher.state !== 'CONNECTED' && (
                <p className="text-[11px] text-[#FBBF24]">{localPusher.lastError}</p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowChatroomEditor((v) => !v)}
                className={btnSecondary}
              >
                <Edit3 className="w-3.5 h-3.5 text-[#D4A373]" />
                <span>{isAr ? 'تحديد Chatroom ID' : 'Set Chatroom ID'}</span>
              </button>
              <button
                type="button"
                disabled={reconnecting}
                onClick={handlePusherReconnect}
                className={btnPrimary}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${reconnecting ? 'animate-spin' : ''}`} />
                <span>
                  {reconnecting
                    ? isAr
                      ? 'جاري الربط...'
                      : 'Connecting...'
                    : isAr
                      ? 'إعادة ربط الشات المباشر'
                      : 'Reconnect Live Chat'}
                </span>
              </button>
            </div>
          </div>

          {needManualChatroom && (
            <form
              onSubmit={handleSaveChatroomId}
              className="p-3 rounded-lg bg-[#090807] border border-[#3B2F22] space-y-2"
            >
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  value={chatroomInput}
                  onChange={(e) => setChatroomInput(e.target.value)}
                  placeholder={isAr ? 'أدخل رقم Chatroom ID (مثال: 12345678)' : 'Enter numeric Chatroom ID (e.g. 12345678)'}
                  className={`${inputBase} font-mono tabular-nums`}
                />
                <button type="submit" disabled={savingChatroom} className={btnPrimary}>
                  <span>{savingChatroom ? (isAr ? 'جاري الحفظ...' : 'Saving...') : isAr ? 'حفظ والاتصال فوراً' : 'Save & Connect'}</span>
                </button>
              </div>
              <p className="text-[11px] text-[#9A8F83] leading-relaxed">
                {isAr ? (
                  <>
                    للحصول على رقم <code className="text-[#E5BC92]">chatroom.id</code> في ثوانٍ: افتح في متصفحك{' '}
                    <code className="text-[#D4A373]">
                      https://kick.com/api/v2/channels/{localPusher.channelSlug || 'your_channel'}
                    </code>{' '}
                    وابحث عن <code className="text-[#E5BC92]">&quot;chatroom&quot;:{'{'}&quot;id&quot;:...</code> ثم انسخ الرقم هنا.
                  </>
                ) : (
                  <>
                    To get your <code className="text-[#E5BC92]">chatroom.id</code> in seconds: open{' '}
                    <code className="text-[#D4A373]">
                      https://kick.com/api/v2/channels/{localPusher.channelSlug || 'your_channel'}
                    </code>{' '}
                    in your browser, copy <code className="text-[#E5BC92]">&quot;chatroom&quot;:{'{'}&quot;id&quot;:...</code> and paste it above.
                  </>
                )}
              </p>
            </form>
          )}
        </div>
      )}

      {(diagnostics || webhookUrl) && (
        <div className={localPusher ? 'pt-3 border-t border-[#221D18] space-y-2.5' : 'space-y-2.5'}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 min-w-0">
              <Webhook className="w-4 h-4 text-[#A89C8E] shrink-0" />
              <span className="text-xs font-medium text-[#D6CEC5]">
                {isAr ? 'مسار Kick Webhooks الرسمي (احتياطي)' : 'Official Kick Webhooks (Backup)'}
              </span>
              <StatusText
                tone={verified > 0 ? 'positive' : 'neutral'}
                label={
                  verified > 0
                    ? isAr
                      ? `تم استلام ${verified} حدث`
                      : `${verified} events received`
                    : isAr
                      ? 'بانتظار أحداث Webhook'
                      : 'No webhook events yet'
                }
              />
            </div>

            <button type="button" disabled={subscribing} onClick={handleSubscribe} className={btnSecondary}>
              <Radio className="w-3.5 h-3.5 text-[#D4A373]" />
              <span>
                {subscribing
                  ? isAr
                    ? 'جاري التفعيل...'
                    : 'Subscribing...'
                  : isAr
                    ? 'تفعيل اشتراكات Webhook'
                    : 'Subscribe Webhooks'}
              </span>
            </button>
          </div>

          {webhookUrl && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-[#84786B]">Webhook URL:</span>
              <code className="flex-1 min-w-[220px] px-2.5 py-1.5 rounded bg-[#090807] border border-[#2B241D] font-mono text-[11px] text-[#D4A373] overflow-x-auto">
                {webhookUrl}
              </code>
              <button type="button" onClick={copyUrl} className={btnSecondary}>
                {copied ? <Check className="w-3.5 h-3.5 text-[#22C55E]" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? (isAr ? 'تم النسخ' : 'Copied') : isAr ? 'نسخ الرابط' : 'Copy URL'}</span>
              </button>
              {diagnostics?.lastVerifiedAt && (
                <span className="text-[11px] font-mono text-[#A89C8E]">
                  {diagnostics.lastEventType} · {formatDateTime(diagnostics.lastVerifiedAt)}
                </span>
              )}
              {rejected > 0 && (
                <span className="text-[11px] text-[#EF4444]">
                  {isAr ? `مرفوض (${rejected}):` : `Rejected (${rejected}):`} {diagnostics?.lastRejectedReason}
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {inlineMsg && (
        <div
          className={`px-3 py-2 rounded-md text-xs border ${
            inlineMsg.tone === 'success'
              ? 'bg-[#22C55E]/10 border-[#22C55E]/30 text-[#86EFAC]'
              : 'bg-[#EF4444]/10 border-[#EF4444]/30 text-[#FCA5A5]'
          }`}
        >
          {inlineMsg.text}
        </div>
      )}
    </div>
  );
}
