import React from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  Info,
  Loader2,
  MessageSquare,
  Sliders,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';

export interface ToastItem {
  id: string;
  tone: 'success' | 'error' | 'warning' | 'info';
  message: string;
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between pb-5 mb-6 border-b border-[#2E2822]">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight text-[#FAF6F0]">{title}</h1>
        {subtitle && <p className="mt-1.5 text-sm leading-relaxed text-[#B2A89C] max-w-3xl">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
}

export function SectionPanel({
  title,
  subtitle,
  action,
  children,
  className = '',
  allowOverflow = false,
}: {
  title?: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  allowOverflow?: boolean;
}) {
  return (
    <section
      className={`bg-[#161412] border border-[#2E2822] rounded-xl shadow-[0_1px_3px_rgba(0,0,0,0.38)] ${
        allowOverflow ? 'overflow-visible' : 'overflow-hidden'
      } ${className}`}
    >
      {(title || action) && (
        <div
          className={`flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 bg-[#1C1916] border-b border-[#2A241E] ${
            allowOverflow ? 'rounded-t-xl' : ''
          }`}
        >
          <div className="min-w-0">
            {title && <h2 className="text-sm font-semibold text-[#FAF6F0] tracking-tight">{title}</h2>}
            {subtitle && <p className="text-xs text-[#A89F94] mt-0.5 leading-relaxed">{subtitle}</p>}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}

export function StatMetric({
  label,
  value,
  hint,
  tone = 'neutral',
  icon: Icon,
}: {
  label: string;
  value: string | number;
  hint?: string;
  tone?: 'neutral' | 'positive' | 'warning' | 'danger' | 'brand';
  icon?: React.ComponentType<{ className?: string }>;
}) {
  const styles = {
    brand: {
      value: 'text-[#E5BC92]',
      topBar: 'bg-[#D4A373]/70',
      iconWrap: 'bg-[#D4A373]/12 text-[#E5BC92] border-[#D4A373]/25',
    },
    positive: {
      value: 'text-[#34D399]',
      topBar: 'bg-[#22C55E]/70',
      iconWrap: 'bg-[#22C55E]/12 text-[#34D399] border-[#22C55E]/25',
    },
    warning: {
      value: 'text-[#FBBF24]',
      topBar: 'bg-[#F59E0B]/70',
      iconWrap: 'bg-[#F59E0B]/12 text-[#FBBF24] border-[#F59E0B]/25',
    },
    danger: {
      value: 'text-[#F87171]',
      topBar: 'bg-[#EF4444]/70',
      iconWrap: 'bg-[#EF4444]/12 text-[#F87171] border-[#EF4444]/25',
    },
    neutral: {
      value: 'text-[#FAF6F0]',
      topBar: 'bg-[#64594E]/65',
      iconWrap: 'bg-[#25211D] text-[#C8BFB5] border-[#362F28]',
    },
  }[tone];

  return (
    <div className="relative overflow-hidden bg-[#161412] border border-[#2E2822] hover:border-[#42382E] rounded-xl px-5 py-4 transition-colors shadow-[0_1px_2px_rgba(0,0,0,0.32)]">
      <div className={`absolute inset-x-0 top-0 h-[2px] ${styles.topBar}`} aria-hidden="true" />
      <div className="flex items-start justify-between gap-3">
        <div className="text-xs font-medium text-[#B5ABA0] leading-snug">{label}</div>
        {Icon && (
          <div className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 ${styles.iconWrap}`}>
            <Icon className="w-3.5 h-3.5" />
          </div>
        )}
      </div>
      <div className={`mt-2.5 text-2xl font-semibold font-mono tabular-nums tracking-tight ${styles.value}`}>
        {value}
      </div>
      {hint && <div className="mt-1.5 text-xs text-[#9C9287] truncate">{hint}</div>}
    </div>
  );
}

export function StatusText({
  tone,
  label,
}: {
  tone: 'positive' | 'warning' | 'danger' | 'neutral' | 'brand';
  label: string;
}) {
  const map = {
    brand: { color: 'text-[#E5BC92]', Icon: CheckCircle2 },
    positive: { color: 'text-[#34D399]', Icon: CheckCircle2 },
    warning: { color: 'text-[#FBBF24]', Icon: AlertTriangle },
    danger: { color: 'text-[#F87171]', Icon: XCircle },
    neutral: { color: 'text-[#B0A69B]', Icon: Info },
  }[tone];

  const Icon = map.Icon;
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${map.color}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span>{label}</span>
    </span>
  );
}

export function ActionTypeLabel({
  actionType,
  durationMinutes,
  isAr = true,
}: {
  actionType: string;
  durationMinutes?: number | null;
  isAr?: boolean;
}) {
  const normalized = actionType.toUpperCase();
  const config =
    normalized === 'BAN'
      ? { color: 'text-[#F87171]', Icon: Ban, label: isAr ? 'حظر دائم' : 'BAN' }
      : normalized === 'TIMEOUT'
        ? { color: 'text-[#FBBF24]', Icon: Clock, label: isAr ? 'تايم أوت' : 'TIMEOUT' }
        : normalized === 'DELETE_MESSAGE'
          ? { color: 'text-[#E5BC92]', Icon: Trash2, label: isAr ? 'حذف رسالة' : 'DELETE' }
          : normalized === 'UNBAN'
            ? { color: 'text-[#34D399]', Icon: CheckCircle2, label: isAr ? 'فك حظر' : 'UNBAN' }
            : normalized === 'CHAT_MESSAGE'
              ? { color: 'text-[#93C5FD]', Icon: MessageSquare, label: isAr ? 'رسالة شات' : 'CHAT' }
              : { color: 'text-[#D6CCBF]', Icon: Sliders, label: actionType };

  const Icon = config.Icon;
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${config.color}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span>{config.label}</span>
      {durationMinutes != null && durationMinutes > 0 && (
        <span className="font-mono tabular-nums text-[11px] opacity-85">({durationMinutes}m)</span>
      )}
    </span>
  );
}

export function ErrorBanner({
  message,
  onRetry,
  retryLabel,
}: {
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-[#1F1213] border border-[#7F1D1D] text-sm text-[#FECACA]"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <XCircle className="w-4 h-4 text-[#F87171] shrink-0" />
        <span className="break-words">{message}</span>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="px-3 py-1.5 text-xs font-medium rounded-lg bg-[#2E1719] hover:bg-[#3F1F23] text-[#FEE2E2] border border-[#991B1B] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {retryLabel || 'Retry'}
        </button>
      )}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="py-12 px-6 text-center">
      <div className="text-sm font-medium text-[#E8E0D6]">{title}</div>
      {description && <p className="mt-1.5 text-xs text-[#A89F94] max-w-md mx-auto leading-relaxed">{description}</p>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

export function LoadingBlock({ label }: { label?: string }) {
  return (
    <div className="py-12 flex items-center justify-center gap-2.5 text-sm text-[#B0A69B]">
      <Loader2 className="w-4 h-4 animate-spin text-[#D4A373]" />
      <span>{label || 'Loading...'}</span>
    </div>
  );
}

export function Modal({
  open,
  title,
  onClose,
  children,
  maxWidth = 'max-w-lg',
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs">
      <div
        className={`w-full ${maxWidth} bg-[#161412] border border-[#3E352C] rounded-xl shadow-2xl max-h-[90vh] flex flex-col overflow-hidden`}
      >
        <div className="flex items-center justify-between gap-4 px-5 py-4 bg-[#1C1916] border-b border-[#2E2822]">
          <h3 className="text-base font-semibold text-[#FAF6F0]">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#B0A69B] hover:text-[#FAF6F0] hover:bg-[#26211C] transition-colors cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

export function ToastHost({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <div className="fixed bottom-4 end-4 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none">
      {toasts.map((toast) => {
        const border =
          toast.tone === 'success'
            ? 'border-[#8C6239] text-[#F5E6D3]'
            : toast.tone === 'error'
              ? 'border-[#7F1D1D] text-[#FECACA]'
              : toast.tone === 'warning'
                ? 'border-[#92400E] text-[#FDE68A]'
                : 'border-[#3E352C] text-[#EDE6DC]';
        return (
          <div
            key={toast.id}
            className={`pointer-events-auto flex items-start justify-between gap-3 px-4 py-3 rounded-xl bg-[#1A1714] border ${border} shadow-2xl text-xs`}
          >
            <span className="leading-5">{toast.message}</span>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              className="text-[#A89F94] hover:text-[#FAF6F0] shrink-0 cursor-pointer"
              aria-label="Dismiss"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export const btnPrimary =
  'inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-gradient-to-b from-[#E5BC92] to-[#C6905C] hover:from-[#EFCBA4] hover:to-[#D39E6B] text-[#0E0B08] shadow-xs disabled:opacity-50 disabled:cursor-not-allowed transition-all whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4A373]/50';

export const btnSecondary =
  'inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#201C18] hover:bg-[#2A241E] text-[#F0EAE2] border border-[#383028] hover:border-[#4D4237] disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4A373]/40';

export const btnDanger =
  'inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#2B1517] hover:bg-[#3B1C1F] text-[#FECACA] border border-[#8A2326] disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EF4444]/40';

export const inputBase =
  'w-full px-3.5 py-2 text-sm rounded-lg bg-[#0F0E0C] border border-[#332C25] text-[#FAF6F0] placeholder-[#82786D] focus:outline-none focus:border-[#D4A373] focus:ring-2 focus:ring-[#D4A373]/20 transition-all';
