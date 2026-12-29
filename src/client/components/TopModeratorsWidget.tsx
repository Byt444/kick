import React, { useMemo, useState } from 'react';
import {
  Activity,
  Award,
  Ban,
  BarChart3,
  CheckCircle2,
  Clock,
  MessageSquare,
  Shield,
  Trash2,
} from 'lucide-react';
import { useI18n, type PageId } from '../i18n/translations.ts';
import { btnSecondary, EmptyState, SectionPanel, StatusText } from './UiPrimitives.tsx';

export type TopModeratorsScope = 'LIVE_STREAM' | 'LAST_STREAM' | 'RECENT_24H' | 'NONE';

export interface TopModeratorEntry {
  rank: number;
  moderatorId: number;
  kickUserId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  status: 'ACTIVE' | 'INACTIVE' | 'NO_RECENT_ACTIVITY' | 'PRESENCE_UNKNOWN' | 'STREAM_OFFLINE';
  successfulInterventions: number;
  bansCount: number;
  timeoutsCount: number;
  deletesCount: number;
  unbansCount: number;
  messagesCount: number;
  totalActivities: number;
  activityFrequencyPerHour: number;
  attendedMinutes: number;
  attendancePercent: number;
  lastActivityAt: string | null;
  rankingScore: number;
}

export interface TopModeratorsSummary {
  scope: TopModeratorsScope;
  streamSessionId: number | null;
  streamTitle: string | null;
  startedAt: string | null;
  durationMinutes: number;
  totalStreamInterventions: number;
  totalStreamActivities: number;
  activeModeratorsInStream: number;
  moderators: TopModeratorEntry[];
}

type SortMode = 'rank' | 'interventions' | 'frequency';

function formatDurationCompact(minutes: number, isAr: boolean): string {
  const totalMins = Math.max(1, Math.round(minutes));
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hrs > 0) {
    return isAr ? `${hrs}س ${mins}د` : `${hrs}h ${mins}m`;
  }
  return isAr ? `${mins}د` : `${mins}m`;
}

function getRankTone(rank: number): string {
  if (rank === 1) return 'text-[#F2CFA8] font-bold';
  if (rank === 2) return 'text-[#DCD5CC] font-semibold';
  if (rank === 3) return 'text-[#C99A6E] font-semibold';
  return 'text-[#9A8F83] font-medium';
}

export function TopModeratorsWidget({
  summary,
  onNavigate,
  className = '',
}: {
  summary: TopModeratorsSummary;
  onNavigate: (page: PageId) => void;
  className?: string;
}) {
  const { t, lang } = useI18n();
  const isAr = lang === 'ar';
  const [sortMode, setSortMode] = useState<SortMode>('rank');

  const sortedMods = useMemo(() => {
    const list = [...summary.moderators];
    if (sortMode === 'interventions') {
      list.sort(
        (a, b) =>
          b.successfulInterventions - a.successfulInterventions ||
          b.activityFrequencyPerHour - a.activityFrequencyPerHour
      );
    } else if (sortMode === 'frequency') {
      list.sort(
        (a, b) =>
          b.activityFrequencyPerHour - a.activityFrequencyPerHour ||
          b.successfulInterventions - a.successfulInterventions
      );
    } else {
      list.sort((a, b) => a.rank - b.rank);
    }
    return list;
  }, [summary.moderators, sortMode]);

  const maxFrequency = useMemo(
    () => Math.max(1, ...sortedMods.map((m) => m.activityFrequencyPerHour)),
    [sortedMods]
  );

  const scopeLabel =
    summary.scope === 'LIVE_STREAM'
      ? t.overview.topModeratorsScopeLive
      : summary.scope === 'LAST_STREAM'
        ? t.overview.topModeratorsScopeLast
        : summary.scope === 'RECENT_24H'
          ? t.overview.topModeratorsScope24h
          : t.noTargetSelected;

  const subtitleParts: string[] = [scopeLabel];
  if (summary.durationMinutes > 0 && (summary.scope === 'LIVE_STREAM' || summary.scope === 'LAST_STREAM')) {
    subtitleParts.push(formatDurationCompact(summary.durationMinutes, isAr));
  }
  if (summary.moderators.length > 0) {
    subtitleParts.push(
      isAr
        ? `${summary.totalStreamInterventions} تدخل ناجح · ${summary.totalStreamActivities} نشاط`
        : `${summary.totalStreamInterventions} successful interventions · ${summary.totalStreamActivities} events`
    );
  }

  const getStatusDisplay = (status: TopModeratorEntry['status']) => {
    if (status === 'ACTIVE') return { tone: 'positive' as const, label: t.mods.statusActive };
    if (status === 'INACTIVE') return { tone: 'warning' as const, label: t.mods.statusInactive };
    if (status === 'NO_RECENT_ACTIVITY') return { tone: 'danger' as const, label: t.mods.statusNoRecent };
    if (status === 'STREAM_OFFLINE') return { tone: 'neutral' as const, label: t.mods.statusStreamOffline };
    return { tone: 'neutral' as const, label: t.mods.statusUnknown };
  };

  return (
    <SectionPanel
      title={t.overview.topModeratorsTitle}
      subtitle={subtitleParts.join(' · ')}
      className={className}
      action={
        <div className="flex flex-wrap items-center gap-2">
          {summary.moderators.length > 1 && (
            <div className="inline-flex items-center p-0.5 rounded-lg bg-[#100E0C] border border-[#2B251F]">
              {(
                [
                  { id: 'rank' as SortMode, label: t.overview.topModeratorsRankLabel },
                  { id: 'interventions' as SortMode, label: t.overview.topModeratorsSortInterventions },
                  { id: 'frequency' as SortMode, label: t.overview.topModeratorsSortFrequency },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSortMode(opt.id)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    sortMode === opt.id
                      ? 'bg-[#251F19] text-[#F2CFA8]'
                      : 'text-[#9A8F83] hover:text-[#EAE2D8]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
          <button type="button" onClick={() => onNavigate('moderator-analytics')} className={btnSecondary}>
            <BarChart3 className="w-3.5 h-3.5 text-[#E5BC92]" />
            <span>{t.nav['moderator-analytics']}</span>
          </button>
          <button type="button" onClick={() => onNavigate('moderators')} className={btnSecondary}>
            <Shield className="w-3.5 h-3.5 text-[#A89C8E]" />
            <span>{t.overview.topModeratorsViewAll}</span>
          </button>
        </div>
      }
    >
      {sortedMods.length === 0 ? (
        <EmptyState
          title={t.overview.topModeratorsEmpty}
          description={t.overview.topModeratorsEmptyHint}
          action={
            <button type="button" onClick={() => onNavigate('moderators')} className={btnSecondary}>
              <Shield className="w-3.5 h-3.5 text-[#E5BC92]" />
              <span>{t.nav.moderators}</span>
            </button>
          }
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#2B241D] text-[#A89C8E]">
                <th className="py-2.5 text-start font-medium w-10">#</th>
                <th className="py-2.5 text-start font-medium">{t.overview.topModeratorsColMod}</th>
                <th className="py-2.5 text-start font-medium">{t.overview.topModeratorsColInterventions}</th>
                <th className="py-2.5 text-end font-medium">{t.overview.topModeratorsColFrequency}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#221D18]">
              {sortedMods.map((mod, idx) => {
                const displayRank = sortMode === 'rank' ? mod.rank : idx + 1;
                const statusInfo = getStatusDisplay(mod.status);
                const freqRatio = Math.max(8, Math.min(100, Math.round((mod.activityFrequencyPerHour / maxFrequency) * 100)));
                const initials = (mod.displayName || mod.username || 'M').slice(0, 2).toUpperCase();

                return (
                  <tr key={mod.moderatorId} className="group">

                    <td className="py-3 align-middle">
                      <span className={`inline-flex items-center gap-1 font-mono tabular-nums text-xs ${getRankTone(displayRank)}`}>
                        {displayRank === 1 && <Award className="w-3.5 h-3.5 text-[#E5BC92] shrink-0" />}
                        <span>{displayRank}</span>
                      </span>
                    </td>

                    <td className="py-3 align-middle">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {mod.avatarUrl ? (
                          <img
                            src={mod.avatarUrl}
                            alt={mod.username}
                            referrerPolicy="no-referrer"
                            className="w-8 h-8 rounded-full object-cover border border-[#342D26] shrink-0 bg-[#100E0C]"
                          />
                        ) : (
                          <div className="w-8 h-8 rounded-full border border-[#342D26] bg-[#1F1A15] text-[#E5BC92] text-[11px] font-semibold flex items-center justify-center shrink-0">
                            {initials}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="text-[13px] font-semibold text-[#FAF6F0] truncate">
                            {mod.displayName || mod.username}
                          </div>
                          <div className="flex items-center gap-1.5 text-[11px] text-[#9A8F83] mt-0.5">
                            <span className="truncate">@{mod.username}</span>
                            <span aria-hidden="true">·</span>
                            <StatusText tone={statusInfo.tone} label={statusInfo.label} />
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="py-3 align-middle">
                      <div className="flex flex-col gap-1">
                        <div className="flex items-baseline gap-1.5">
                          <span className="font-mono tabular-nums text-sm font-semibold text-[#FAF6F0]">
                            {mod.successfulInterventions}
                          </span>
                          <span className="text-[11px] text-[#9A8F83]">
                            {isAr ? 'تدخل ناجح' : mod.successfulInterventions === 1 ? 'intervention' : 'interventions'}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] font-mono tabular-nums text-[#B0A69B]">
                          {mod.bansCount > 0 && (
                            <span className="inline-flex items-center gap-1 text-[#F87171]" title={isAr ? 'حظر' : 'Bans'}>
                              <Ban className="w-3 h-3 shrink-0" />
                              <span>{mod.bansCount}</span>
                            </span>
                          )}
                          {mod.timeoutsCount > 0 && (
                            <span className="inline-flex items-center gap-1 text-[#FBBF24]" title={isAr ? 'تايم أوت' : 'Timeouts'}>
                              <Clock className="w-3 h-3 shrink-0" />
                              <span>{mod.timeoutsCount}</span>
                            </span>
                          )}
                          {mod.deletesCount > 0 && (
                            <span className="inline-flex items-center gap-1 text-[#E5BC92]" title={isAr ? 'حذف رسائل' : 'Deleted messages'}>
                              <Trash2 className="w-3 h-3 shrink-0" />
                              <span>{mod.deletesCount}</span>
                            </span>
                          )}
                          {mod.unbansCount > 0 && (
                            <span className="inline-flex items-center gap-1 text-[#34D399]" title={isAr ? 'فك حظر' : 'Unbans'}>
                              <CheckCircle2 className="w-3 h-3 shrink-0" />
                              <span>{mod.unbansCount}</span>
                            </span>
                          )}
                          {mod.messagesCount > 0 && (
                            <span className="inline-flex items-center gap-1 text-[#93C5FD]" title={isAr ? 'رسائل شات' : 'Chat messages'}>
                              <MessageSquare className="w-3 h-3 shrink-0" />
                              <span>{mod.messagesCount}</span>
                            </span>
                          )}
                        </div>
                      </div>
                    </td>

                    <td className="py-3 align-middle text-end">
                      <div className="inline-flex flex-col items-end gap-1 min-w-[110px]">
                        <div className="inline-flex items-center gap-1.5 font-mono tabular-nums text-[13px] font-semibold text-[#E5BC92]">
                          <Activity className="w-3.5 h-3.5 text-[#D4A373] shrink-0" />
                          <span>
                            {mod.activityFrequencyPerHour} {t.overview.topModeratorsPerHour}
                          </span>
                        </div>
                        <div className="w-24 h-1.5 rounded-full bg-[#241F1A] overflow-hidden" aria-hidden="true">
                          <div
                            className="h-full rounded-full bg-[#D4A373]"
                            style={{ width: `${freqRatio}%` }}
                          />
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-[#9A8F83]">
                          {mod.totalActivities} {t.overview.topModeratorsEventsUnit}
                          {mod.attendedMinutes > 0 && (
                            <>
                              {' · '}
                              {formatDurationCompact(mod.attendedMinutes, isAr)}
                            </>
                          )}
                        </div>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </SectionPanel>
  );
}
