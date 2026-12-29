import React, { useCallback, useEffect, useState } from 'react';
import { Download, Eye, RefreshCw } from 'lucide-react';
import { useI18n } from '../i18n/translations.ts';
import { apiRequest, ApiError } from '../services/api.ts';
import {
  ActionTypeLabel,
  btnSecondary,
  EmptyState,
  ErrorBanner,
  inputBase,
  LoadingBlock,
  Modal,
  PageHeader,
  SectionPanel,
  StatusText,
} from '../components/UiPrimitives.tsx';
import {
  WebhookStatusBar,
  type PusherChatDiagnostics,
  type WebhookDiagnostics,
} from '../components/WebhookStatusBar.tsx';

interface ModerationEventRow {
  id: number;
  event_id: string | null;
  broadcaster_user_id: string;
  channel_slug: string | null;
  moderator_kick_id: string | null;
  moderator_username: string | null;
  target_kick_id: string | null;
  target_username: string | null;
  action_type: string;
  reason: string | null;
  duration_minutes: number | null;
  result: string;
  source: string;
  occurred_at: string;
}

export function ModerationLogsPage({
  canExport,
  refreshSignal,
}: {
  canExport: boolean;
  refreshSignal: number;
}) {
  const { t, lang, formatDateTime } = useI18n();
  const isAr = lang === 'ar';
  const [items, setItems] = useState<ModerationEventRow[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [actionType, setActionType] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [webhookUrl, setWebhookUrl] = useState<string | undefined>(undefined);
  const [webhookDiagnostics, setWebhookDiagnostics] = useState<WebhookDiagnostics | undefined>(undefined);
  const [pusherDiagnostics, setPusherDiagnostics] = useState<PusherChatDiagnostics | undefined>(undefined);

  const [detailEvent, setDetailEvent] = useState<Record<string, unknown> | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const buildQueryString = useCallback(() => {
    const qs = new URLSearchParams();
    qs.set('page', String(page));
    qs.set('pageSize', '25');
    if (search.trim()) qs.set('search', search.trim());
    if (actionType !== 'ALL') qs.set('actionType', actionType);
    if (dateFrom) qs.set('dateFrom', dateFrom);
    if (dateTo) qs.set('dateTo', dateTo);
    return qs.toString();
  }, [page, search, actionType, dateFrom, dateTo]);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiRequest<{
        total: number;
        page: number;
        totalPages: number;
        items: ModerationEventRow[];
        webhookUrl?: string;
        webhookDiagnostics?: WebhookDiagnostics;
        pusherDiagnostics?: PusherChatDiagnostics;
      }>(`/api/moderation-logs?${buildQueryString()}`);
      setItems(res.items);
      setTotal(res.total);
      setTotalPages(res.totalPages);
      setWebhookUrl(res.webhookUrl);
      setWebhookDiagnostics(res.webhookDiagnostics);
      setPusherDiagnostics(res.pusherDiagnostics);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load moderation logs');
    } finally {
      setLoading(false);
    }
  }, [buildQueryString]);

  useEffect(() => {
    load();
  }, [load, refreshSignal]);

  const inspectEvent = async (id: number) => {
    setDetailLoading(true);
    try {
      const res = await apiRequest<{ event: Record<string, unknown> }>(`/api/moderation-logs/${id}`);
      setDetailEvent(res.event);
    } catch {
      setDetailEvent(null);
    } finally {
      setDetailLoading(false);
    }
  };

  const handleExportCsv = () => {
    const qs = buildQueryString();
    window.location.href = `/api/moderation-logs/export.csv?${qs}`;
  };

  return (
    <div>
      <PageHeader
        title={t.logs.title}
        subtitle={t.logs.subtitle}
        actions={
          <>
            <button type="button" onClick={load} className={btnSecondary}>
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{t.refresh}</span>
            </button>
            {canExport && (
              <button type="button" onClick={handleExportCsv} className={btnSecondary}>
                <Download className="w-3.5 h-3.5" />
                <span>{t.logs.exportCsv}</span>
              </button>
            )}
          </>
        }
      />

      {error && (
        <div className="mb-5">
          <ErrorBanner message={error} onRetry={load} retryLabel={t.retry} />
        </div>
      )}

      <WebhookStatusBar
        webhookUrl={webhookUrl}
        diagnostics={webhookDiagnostics}
        pusherDiagnostics={pusherDiagnostics}
        context="logs"
        onSubscribed={load}
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
        <input
          type="text"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          placeholder={t.logs.searchPlaceholder}
          className={inputBase}
        />
        <select
          value={actionType}
          onChange={(e) => {
            setActionType(e.target.value);
            setPage(1);
          }}
          className={inputBase}
        >
          <option value="ALL">{t.logs.actionAll}</option>
          <option value="BAN">BAN</option>
          <option value="TIMEOUT">TIMEOUT</option>
          <option value="UNBAN">UNBAN</option>
          <option value="DELETE_MESSAGE">DELETE_MESSAGE</option>
        </select>
        <input
          type="date"
          value={dateFrom}
          onChange={(e) => {
            setDateFrom(e.target.value);
            setPage(1);
          }}
          aria-label={t.logs.dateFrom}
          className={inputBase}
        />
        <input
          type="date"
          value={dateTo}
          onChange={(e) => {
            setDateTo(e.target.value);
            setPage(1);
          }}
          aria-label={t.logs.dateTo}
          className={inputBase}
        />
      </div>

      <SectionPanel>
        {loading ? (
          <LoadingBlock label={t.loading} />
        ) : items.length === 0 ? (
          <EmptyState title={t.noData} />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-[#2B241D] text-[#A89C8E]">
                    <th className="py-2.5 text-start font-medium">{t.logs.actionType}</th>
                    <th className="py-2.5 text-start font-medium">{t.logs.moderator}</th>
                    <th className="py-2.5 text-start font-medium">{t.logs.targetUser}</th>
                    <th className="py-2.5 text-start font-medium">{t.logs.reason}</th>
                    <th className="py-2.5 text-start font-medium">{t.logs.result}</th>
                    <th className="py-2.5 text-start font-medium">{t.logs.source}</th>
                    <th className="py-2.5 text-end font-medium">{t.logs.timestamp}</th>
                    <th className="py-2.5 text-end font-medium">{t.actions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#221D18]">
                  {items.map((row) => (
                    <tr key={row.id}>
                      <td className="py-3.5">
                        <ActionTypeLabel
                          actionType={row.action_type}
                          durationMinutes={row.duration_minutes}
                          isAr={isAr}
                        />
                      </td>
                      <td className="py-3.5 text-[#F5F0E8]">
                        <div className="font-medium">{row.moderator_username || '—'}</div>
                        {row.moderator_kick_id && (
                          <div className="font-mono text-[11px] text-[#9A8F83]">{row.moderator_kick_id}</div>
                        )}
                      </td>
                      <td className="py-3.5 text-[#F5F0E8]">
                        <div>{row.target_username || '—'}</div>
                        {row.target_kick_id && (
                          <div className="font-mono text-[11px] text-[#9A8F83]">{row.target_kick_id}</div>
                        )}
                      </td>
                      <td className="py-3.5 text-[#A89C8E] max-w-[220px] truncate">{row.reason || '—'}</td>
                      <td className="py-3.5">
                        <StatusText tone={row.result === 'SUCCESS' ? 'positive' : 'danger'} label={row.result} />
                      </td>
                      <td className="py-3.5 font-mono text-[#A89C8E]">{row.source}</td>
                      <td className="py-3.5 text-end font-mono tabular-nums text-[#A89C8E]">
                        {formatDateTime(row.occurred_at)}
                      </td>
                      <td className="py-3.5 text-end">
                        <button type="button" onClick={() => inspectEvent(row.id)} className={btnSecondary}>
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mt-4 pt-4 border-t border-[#2B241D] flex items-center justify-between text-xs text-[#A89C8E]">
              <span className="font-mono tabular-nums">
                {t.logs.pageOf.replace('{page}', String(page)).replace('{total}', String(totalPages))} · {total}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className={btnSecondary}
                >
                  {t.logs.prev}
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className={btnSecondary}
                >
                  {t.logs.next}
                </button>
              </div>
            </div>
          </>
        )}
      </SectionPanel>

      <Modal
        open={Boolean(detailEvent) || detailLoading}
        title={t.logs.inspectTitle}
        onClose={() => setDetailEvent(null)}
        maxWidth="max-w-2xl"
      >
        {detailLoading ? (
          <LoadingBlock label={t.loading} />
        ) : detailEvent ? (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="text-[#A89C8E]">{t.logs.eventId}</div>
                <div className="font-mono text-[#F5F0E8] break-all mt-0.5">{String(detailEvent.event_id || '—')}</div>
              </div>
              <div>
                <div className="text-[#A89C8E]">{t.logs.actionType}</div>
                <div className="font-mono text-[#D4A373] mt-0.5">{String(detailEvent.action_type || '—')}</div>
              </div>
              <div>
                <div className="text-[#A89C8E]">{t.logs.moderator}</div>
                <div className="text-[#F5F0E8] mt-0.5">
                  {String(detailEvent.moderator_username || '—')} ({String(detailEvent.moderator_kick_id || '—')})
                </div>
              </div>
              <div>
                <div className="text-[#A89C8E]">{t.logs.targetUser}</div>
                <div className="text-[#F5F0E8] mt-0.5">
                  {String(detailEvent.target_username || '—')} ({String(detailEvent.target_kick_id || '—')})
                </div>
              </div>
            </div>
            <div>
              <div className="text-[#A89C8E] mb-1">{t.logs.rawPayload}</div>
              <pre className="p-3 rounded-md bg-[#090807] border border-[#2B241D] font-mono text-[11px] text-[#A89C8E] overflow-x-auto max-h-72">
                {JSON.stringify(detailEvent.rawPayload ?? detailEvent, null, 2)}
              </pre>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
