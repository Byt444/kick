import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useI18n } from '../i18n/translations.ts';
import { apiRequest, ApiError } from '../services/api.ts';
import {
  btnSecondary,
  EmptyState,
  ErrorBanner,
  inputBase,
  LoadingBlock,
  PageHeader,
  SectionPanel,
} from '../components/UiPrimitives.tsx';

interface AuditRow {
  id: number;
  actor_username: string;
  actor_role: string;
  action: string;
  resource_type: string;
  resource_id: string | null;
  details: unknown;
  ip_address: string | null;
  created_at: string;
}

export function AuditLogsPage() {
  const { t, formatDateTime } = useI18n();
  const [items, setItems] = useState<AuditRow[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const limit = 40;

  const load = useCallback(async () => {
    setError(null);
    try {
      const qs = new URLSearchParams({ limit: String(limit), offset: String(offset) });
      if (search.trim()) qs.set('search', search.trim());
      const res = await apiRequest<{ total: number; items: AuditRow[] }>(`/api/audit-logs?${qs.toString()}`);
      setItems(res.items);
      setTotal(res.total);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load audit logs');
    } finally {
      setLoading(false);
    }
  }, [offset, search]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div>
      <PageHeader
        title={t.audit.title}
        subtitle={t.audit.subtitle}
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

      <div className="mb-5 max-w-md">
        <input
          type="text"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setOffset(0);
          }}
          placeholder={t.audit.searchPlaceholder}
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
                    <th className="py-2.5 text-start font-medium">{t.audit.actor}</th>
                    <th className="py-2.5 text-start font-medium">{t.audit.action}</th>
                    <th className="py-2.5 text-start font-medium">{t.audit.resource}</th>
                    <th className="py-2.5 text-start font-medium">{t.audit.details}</th>
                    <th className="py-2.5 text-start font-medium">{t.audit.ip}</th>
                    <th className="py-2.5 text-end font-medium">{t.audit.time}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#221D18]">
                  {items.map((row) => (
                    <tr key={row.id} className="hover:bg-[#1B1714]/60">
                      <td className="py-2.5 text-[#F5F0E8]">
                        <span className="font-medium">{row.actor_username}</span>
                        <span className="text-[#84786B] font-mono"> · {row.actor_role}</span>
                      </td>
                      <td className="py-2.5 font-mono text-[#D4A373]">{row.action}</td>
                      <td className="py-2.5 font-mono text-[#A89C8E]">
                        {row.resource_type}
                        {row.resource_id ? `:${row.resource_id}` : ''}
                      </td>
                      <td className="py-2.5 font-mono text-[11px] text-[#A89C8E] max-w-xs truncate">
                        {row.details ? JSON.stringify(row.details) : '—'}
                      </td>
                      <td className="py-2.5 font-mono tabular-nums text-[#A89C8E]">{row.ip_address || '—'}</td>
                      <td className="py-2.5 text-end font-mono tabular-nums text-[#A89C8E]">
                        {formatDateTime(row.created_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mt-4 pt-4 border-t border-[#2B241D] flex items-center justify-between text-xs text-[#A89C8E]">
              <span className="font-mono tabular-nums">
                {offset + 1}–{Math.min(offset + items.length, total)} / {total}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={offset <= 0}
                  onClick={() => setOffset((o) => Math.max(0, o - limit))}
                  className={btnSecondary}
                >
                  {t.logs.prev}
                </button>
                <button
                  type="button"
                  disabled={offset + limit >= total}
                  onClick={() => setOffset((o) => o + limit)}
                  className={btnSecondary}
                >
                  {t.logs.next}
                </button>
              </div>
            </div>
          </>
        )}
      </SectionPanel>
    </div>
  );
}
