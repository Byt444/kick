import type Database from 'better-sqlite3';
import type { KickApiClient } from '../kick/kickApiClient.ts';
import type { RealtimeService } from './realtimeService.ts';
import {
  AUTOMOD_STARTER_PACK,
  matchRulesWithAntiEvasion,
  normalizeEntryText,
  normalizeTokens,
  stripKickEmotes,
  validateSafeRegexPattern,
} from './autoModTextEngine.ts';

export type AutoModAction = 'DELETE' | 'TIMEOUT' | 'BAN';
export type WordMatchMode = 'CONTAINS' | 'EXACT_WORD' | 'REGEX';
export type AutoModRuleKind = 'WORD' | 'NAME' | 'ALLOW';
export type AutoModRuleType =
  | 'WORD_RULE'
  | 'NAME_RULE'
  | 'FLOOD_SPAM'
  | 'DUPLICATE_SPAM'
  | 'LINKS'
  | 'CAPS'
  | 'REPEAT_CHARS';

export interface SpamFilterConfig {
  enabled: boolean;
  action: AutoModAction;
  durationMinutes: number;
  deleteMessage: boolean;
  reason: string;
}

export interface AutoModConfig {
  enabled: boolean;
  exemptModerators: boolean;
  exemptVips: boolean;
  exemptSubscribers: boolean;
  flood: SpamFilterConfig & {
    maxMessages: number;
    windowSeconds: number;
  };
  duplicate: SpamFilterConfig & {
    maxRepeats: number;
    windowSeconds: number;
  };
  links: SpamFilterConfig & {
    allowedDomains: string[];
  };
  caps: SpamFilterConfig & {
    minLength: number;
    minPercent: number;
  };
  repeatChars: SpamFilterConfig & {
    maxConsecutive: number;
  };
}

export interface AutoModWordRule {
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

export interface AutoModLogEntry {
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

export interface IncomingChatEvent {
  broadcasterUserId: string;
  channelSlug?: string | null;
  messageId: string;
  senderKickId: string;
  senderUsername: string;
  content: string;
  isBroadcaster: boolean;
  isModerator: boolean;
  badges: Array<Record<string, unknown>>;
  sentAt: string;
}

export interface AutoModMatch {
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

export const DEFAULT_AUTOMOD_CONFIG: AutoModConfig = {
  enabled: false,
  exemptModerators: true,
  exemptVips: false,
  exemptSubscribers: false,
  flood: {
    enabled: true,
    maxMessages: 5,
    windowSeconds: 10,
    action: 'TIMEOUT',
    durationMinutes: 5,
    deleteMessage: true,
    reason: 'Chat flood spam',
  },
  duplicate: {
    enabled: true,
    maxRepeats: 3,
    windowSeconds: 30,
    action: 'TIMEOUT',
    durationMinutes: 5,
    deleteMessage: true,
    reason: 'Repeated message spam',
  },
  links: {
    enabled: true,
    allowedDomains: ['kick.com', 'youtube.com', 'youtu.be'],
    action: 'DELETE',
    durationMinutes: 10,
    deleteMessage: true,
    reason: 'Unauthorized link in chat',
  },
  caps: {
    enabled: false,
    minLength: 12,
    minPercent: 75,
    action: 'DELETE',
    durationMinutes: 2,
    deleteMessage: true,
    reason: 'Excessive CAPS in chat',
  },
  repeatChars: {
    enabled: true,
    maxConsecutive: 10,
    action: 'DELETE',
    durationMinutes: 2,
    deleteMessage: true,
    reason: 'Repeated characters spam',
  },
};

const AUTOMOD_SETTINGS_KEY = 'automod_config';
const URL_REGEX =
  /(?:https?:\/\/|www\.)[^\s]+|\b(?:discord\.gg|t\.me|bit\.ly|tinyurl\.com)\/[^\s]+|\b[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:com|net|org|io|gg|tv|me|xyz|co|info|live|shop|site|link|ru|de|uk|fr|sa|eg)\b(?:\/[^\s]*)?/gi;

export function normalizeTextForMatch(input: string): string {
  return normalizeEntryText(input);
}

function extractUrls(text: string): string[] {
  const matches = text.match(URL_REGEX);
  return matches ? matches.map((m) => m.trim()) : [];
}

function isAllowedUrl(rawUrl: string, allowedDomains: string[]): boolean {
  if (allowedDomains.length === 0) return false;
  const cleaned = rawUrl.replace(/^https?:\/\//i, '').replace(/^www\./i, '').toLowerCase();
  const host = cleaned.split('/')[0].split('?')[0].split('#')[0];
  return allowedDomains.some((d) => {
    const dom = d.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '');
    return dom.length > 0 && (host === dom || host.endsWith(`.${dom}`));
  });
}

export class AutoModService {

  private readonly recentMessages = new Map<string, Array<{ ts: number; normalized: string }>>();
  private readonly lastReplyAt = new Map<string, number>();
  private lastStatePruneAt = Date.now();
  private readonly maxTrackedKeys = 4000;

  constructor(
    private readonly db: Database.Database,
    private readonly kickApi: KickApiClient,
    private readonly realtime: RealtimeService
  ) {}

  private pruneStateMaps(now: number, maxWindowMs: number): void {
    const msgCutoff = now - Math.max(maxWindowMs, 60_000);
    for (const [k, entries] of this.recentMessages) {
      const kept = entries.filter((e) => e.ts >= msgCutoff);
      if (kept.length === 0) {
        this.recentMessages.delete(k);
      } else if (kept.length !== entries.length) {
        this.recentMessages.set(k, kept);
      }
    }
    while (this.recentMessages.size > this.maxTrackedKeys) {
      const oldestKey = this.recentMessages.keys().next().value;
      if (oldestKey === undefined) break;
      this.recentMessages.delete(oldestKey);
    }

    const replyCutoff = now - 60_000;
    for (const [k, ts] of this.lastReplyAt) {
      if (ts < replyCutoff) {
        this.lastReplyAt.delete(k);
      }
    }
    while (this.lastReplyAt.size > this.maxTrackedKeys) {
      const oldestKey = this.lastReplyAt.keys().next().value;
      if (oldestKey === undefined) break;
      this.lastReplyAt.delete(oldestKey);
    }

    this.lastStatePruneAt = now;
  }

  getConfig(): AutoModConfig {
    const row = this.db.prepare('SELECT value_json FROM settings WHERE key = ?').get(AUTOMOD_SETTINGS_KEY) as
      | { value_json: string }
      | undefined;
    if (!row) return structuredClone(DEFAULT_AUTOMOD_CONFIG);
    try {
      const parsed = JSON.parse(row.value_json) as Partial<AutoModConfig>;
      return mergeConfig(DEFAULT_AUTOMOD_CONFIG, parsed);
    } catch {
      return structuredClone(DEFAULT_AUTOMOD_CONFIG);
    }
  }

  updateConfig(patch: Partial<AutoModConfig>): AutoModConfig {
    const current = this.getConfig();
    const merged = mergeConfig(current, patch);
    this.db
      .prepare(
        `INSERT INTO settings (key, value_json, updated_at)
         VALUES (?, ?, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')`
      )
      .run(AUTOMOD_SETTINGS_KEY, JSON.stringify(merged));
    return merged;
  }

  listWordRules(): AutoModWordRule[] {
    const rows = this.db
      .prepare('SELECT * FROM automod_word_rules ORDER BY is_enabled DESC, id DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map(mapWordRule);
  }

  createWordRule(
    input: {
      ruleKind?: AutoModRuleKind;
      pattern: string;
      matchMode: WordMatchMode;
      action: AutoModAction;
      durationMinutes?: number | null;
      deleteMessage?: boolean;
      reason?: string | null;
      warningReply?: string | null;
      isEnabled?: boolean;
    },
    actorUserId?: number
  ): AutoModWordRule {
    const ruleKind: AutoModRuleKind = input.ruleKind ?? 'WORD';
    const matchMode: WordMatchMode = ruleKind === 'ALLOW' ? 'EXACT_WORD' : input.matchMode;
    const action: AutoModAction = ruleKind === 'ALLOW' ? 'DELETE' : input.action;

    if (matchMode === 'REGEX') {
      validateSafeRegexPattern(input.pattern);
    }
    const res = this.db
      .prepare(
        `INSERT INTO automod_word_rules (
           rule_kind, pattern, match_mode, action, duration_minutes, delete_message, reason, warning_reply, is_enabled, created_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        ruleKind,
        input.pattern.trim(),
        matchMode,
        action,
        action === 'TIMEOUT' ? input.durationMinutes ?? 10 : null,
        input.deleteMessage === false ? 0 : 1,
        input.reason?.trim() || null,
        input.warningReply?.trim() || null,
        input.isEnabled === false ? 0 : 1,
        actorUserId ?? null
      );

    const row = this.db
      .prepare('SELECT * FROM automod_word_rules WHERE id = ?')
      .get(Number(res.lastInsertRowid)) as Record<string, unknown>;
    return mapWordRule(row);
  }

  bulkCreateWordRules(
    input: {
      ruleKind: AutoModRuleKind;
      patterns: string[];
      matchMode: WordMatchMode;
      action: AutoModAction;
      durationMinutes?: number | null;
      deleteMessage?: boolean;
      reason?: string | null;
      warningReply?: string | null;
    },
    actorUserId?: number
  ): { added: AutoModWordRule[]; skipped: number } {
    const existing = this.listWordRules().filter((r) => r.ruleKind === input.ruleKind);
    const seen = new Set(
      existing.map((r) => (r.matchMode === 'REGEX' ? r.pattern.toLowerCase() : normalizeEntryText(r.pattern)))
    );

    const added: AutoModWordRule[] = [];
    let skipped = 0;

    const tx = this.db.transaction(() => {
      for (const raw of input.patterns) {
        const cleaned = raw.trim();
        if (!cleaned) continue;
        const key = input.matchMode === 'REGEX' ? cleaned.toLowerCase() : normalizeEntryText(cleaned);
        if (!key || seen.has(key)) {
          skipped += 1;
          continue;
        }
        seen.add(key);
        const created = this.createWordRule(
          {
            ruleKind: input.ruleKind,
            pattern: cleaned,
            matchMode: input.matchMode,
            action: input.action,
            durationMinutes: input.durationMinutes,
            deleteMessage: input.deleteMessage,
            reason: input.reason,
            warningReply: input.warningReply,
            isEnabled: true,
          },
          actorUserId
        );
        added.push(created);
      }
    });

    tx();
    return { added, skipped };
  }

  importStarterPack(
    options: {
      action?: AutoModAction;
      durationMinutes?: number | null;
      deleteMessage?: boolean;
      reason?: string | null;
    },
    actorUserId?: number
  ): { addedWords: number; addedAllow: number; skipped: number } {
    const wordsRes = this.bulkCreateWordRules(
      {
        ruleKind: 'WORD',
        patterns: [...AUTOMOD_STARTER_PACK.words],
        matchMode: 'EXACT_WORD',
        action: options.action ?? 'DELETE',
        durationMinutes: options.action === 'TIMEOUT' ? options.durationMinutes ?? 10 : null,
        deleteMessage: options.deleteMessage !== false,
        reason: options.reason?.trim() || 'Blocked language (Starter Pack)',
      },
      actorUserId
    );

    const allowRes = this.bulkCreateWordRules(
      {
        ruleKind: 'ALLOW',
        patterns: [...AUTOMOD_STARTER_PACK.allow],
        matchMode: 'EXACT_WORD',
        action: 'DELETE',
        reason: 'Safe allowlisted word',
      },
      actorUserId
    );

    return {
      addedWords: wordsRes.added.length,
      addedAllow: allowRes.added.length,
      skipped: wordsRes.skipped + allowRes.skipped,
    };
  }

  updateWordRule(
    id: number,
    patch: {
      ruleKind?: AutoModRuleKind;
      pattern?: string;
      matchMode?: WordMatchMode;
      action?: AutoModAction;
      durationMinutes?: number | null;
      deleteMessage?: boolean;
      reason?: string | null;
      warningReply?: string | null;
      isEnabled?: boolean;
    }
  ): AutoModWordRule | null {
    const existing = this.db.prepare('SELECT * FROM automod_word_rules WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) return null;

    const current = mapWordRule(existing);
    const nextKind = patch.ruleKind ?? current.ruleKind;
    const nextPattern = patch.pattern !== undefined ? patch.pattern.trim() : current.pattern;
    const nextMode = nextKind === 'ALLOW' ? 'EXACT_WORD' : (patch.matchMode ?? current.matchMode);
    const nextAction = nextKind === 'ALLOW' ? 'DELETE' : (patch.action ?? current.action);
    if (nextMode === 'REGEX') {
      validateSafeRegexPattern(nextPattern);
    }

    this.db
      .prepare(
        `UPDATE automod_word_rules
         SET rule_kind = ?, pattern = ?, match_mode = ?, action = ?, duration_minutes = ?,
             delete_message = ?, reason = ?, warning_reply = ?, is_enabled = ?,
             updated_at = datetime('now')
         WHERE id = ?`
      )
      .run(
        nextKind,
        nextPattern,
        nextMode,
        nextAction,
        nextAction === 'TIMEOUT' ? (patch.durationMinutes !== undefined ? patch.durationMinutes : current.durationMinutes ?? 10) : null,
        patch.deleteMessage !== undefined ? (patch.deleteMessage ? 1 : 0) : current.deleteMessage ? 1 : 0,
        patch.reason !== undefined ? patch.reason?.trim() || null : current.reason,
        patch.warningReply !== undefined ? patch.warningReply?.trim() || null : current.warningReply,
        patch.isEnabled !== undefined ? (patch.isEnabled ? 1 : 0) : current.isEnabled ? 1 : 0,
        id
      );

    const updated = this.db.prepare('SELECT * FROM automod_word_rules WHERE id = ?').get(id) as Record<string, unknown>;
    return mapWordRule(updated);
  }

  deleteWordRule(id: number): boolean {
    const res = this.db.prepare('DELETE FROM automod_word_rules WHERE id = ?').run(id);
    return res.changes > 0;
  }

  listLogs(limit = 50): AutoModLogEntry[] {
    const rows = this.db
      .prepare('SELECT * FROM automod_logs ORDER BY occurred_at DESC, id DESC LIMIT ?')
      .all(Math.min(Math.max(limit, 1), 200)) as Array<Record<string, unknown>>;
    return rows.map(mapLogEntry);
  }

  getStats(): {
    totalTriggered: number;
    triggered24h: number;
    activeWordRules: number;
    activeNameRules: number;
    activeAllowRules: number;
    activeSpamFilters: number;
  } {
    const total = (this.db.prepare('SELECT COUNT(*) AS count FROM automod_logs').get() as { count: number }).count;
    const cutoff24hIso = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
    const last24h = (
      this.db
        .prepare("SELECT COUNT(*) AS count FROM automod_logs WHERE replace(occurred_at, ' ', 'T') >= ?")
        .get(cutoff24hIso) as { count: number }
    ).count;
    const activeWords = (
      this.db
        .prepare("SELECT COUNT(*) AS count FROM automod_word_rules WHERE is_enabled = 1 AND rule_kind = 'WORD'")
        .get() as { count: number }
    ).count;
    const activeNames = (
      this.db
        .prepare("SELECT COUNT(*) AS count FROM automod_word_rules WHERE is_enabled = 1 AND rule_kind = 'NAME'")
        .get() as { count: number }
    ).count;
    const activeAllow = (
      this.db
        .prepare("SELECT COUNT(*) AS count FROM automod_word_rules WHERE is_enabled = 1 AND rule_kind = 'ALLOW'")
        .get() as { count: number }
    ).count;
    const cfg = this.getConfig();
    const activeSpamFilters = [
      cfg.flood.enabled,
      cfg.duplicate.enabled,
      cfg.links.enabled,
      cfg.caps.enabled,
      cfg.repeatChars.enabled,
    ].filter(Boolean).length;

    return {
      totalTriggered: total,
      triggered24h: last24h,
      activeWordRules: activeWords,
      activeNameRules: activeNames,
      activeAllowRules: activeAllow,
      activeSpamFilters,
    };
  }

  evaluateMessageWithDiagnostics(
    msg: {
      broadcasterUserId: string;
      senderKickId: string;
      content: string;
      isBroadcaster?: boolean;
      isModerator?: boolean;
      badges?: Array<Record<string, unknown>>;
    },
    options?: { dryRun?: boolean; ignoreMasterSwitch?: boolean; nowMs?: number }
  ): { match: AutoModMatch | null; tokens: string[] } {
    const tokens = normalizeTokens(msg.content);
    const match = this.evaluateMessage(msg, options);
    return { match, tokens };
  }

  evaluateMessage(
    msg: {
      broadcasterUserId: string;
      senderKickId: string;
      content: string;
      isBroadcaster?: boolean;
      isModerator?: boolean;
      badges?: Array<Record<string, unknown>>;
    },
    options?: { dryRun?: boolean; ignoreMasterSwitch?: boolean; nowMs?: number }
  ): AutoModMatch | null {
    const cfg = this.getConfig();
    if (!options?.ignoreMasterSwitch && !cfg.enabled) {
      return null;
    }

    if (msg.isBroadcaster) return null;

    const badgeTypes = new Set(
      (msg.badges ?? []).map((b) => String(b.type ?? b.name ?? b.text ?? '').toLowerCase())
    );
    if (cfg.exemptModerators && (msg.isModerator || badgeTypes.has('moderator') || badgeTypes.has('mod'))) {
      return null;
    }
    if (cfg.exemptVips && badgeTypes.has('vip')) {
      return null;
    }
    if (cfg.exemptSubscribers && (badgeTypes.has('subscriber') || badgeTypes.has('sub_gifter'))) {
      return null;
    }

    const rawWithoutEmotes = stripKickEmotes(msg.content).trim();
    if (!rawWithoutEmotes) return null;
    const normalized = normalizeTextForMatch(rawWithoutEmotes);

    const rules = this.listWordRules();
    const advancedHit = matchRulesWithAntiEvasion(msg.content, rules);
    if (advancedHit.matched && advancedHit.rule) {
      const rule = advancedHit.rule;
      return {
        ruleType: rule.ruleKind === 'NAME' ? 'NAME_RULE' : 'WORD_RULE',
        ruleKind: rule.ruleKind,
        ruleId: rule.id,
        ruleLabel: rule.pattern,
        matchedToken: advancedHit.matchedToken,
        action: rule.action,
        durationMinutes: rule.action === 'TIMEOUT' ? rule.durationMinutes ?? 10 : null,
        deleteMessage: rule.deleteMessage,
        reason:
          rule.reason ||
          (rule.ruleKind === 'NAME' ? `Blocked name: ${rule.pattern}` : `Blocked term: ${rule.pattern}`),
        warningReply: rule.warningReply,
      };
    }

    if (cfg.links.enabled) {
      const urls = extractUrls(rawWithoutEmotes);
      const blockedUrl = urls.find((u) => !isAllowedUrl(u, cfg.links.allowedDomains));
      if (blockedUrl) {
        return {
          ruleType: 'LINKS',
          ruleLabel: `Link: ${blockedUrl.slice(0, 60)}`,
          matchedToken: blockedUrl,
          action: cfg.links.action,
          durationMinutes: cfg.links.action === 'TIMEOUT' ? cfg.links.durationMinutes : null,
          deleteMessage: cfg.links.deleteMessage,
          reason: cfg.links.reason || 'Unauthorized link in chat',
        };
      }
    }

    if (cfg.repeatChars.enabled && cfg.repeatChars.maxConsecutive >= 3) {
      const repeatRegex = new RegExp(`(.)\\1{${cfg.repeatChars.maxConsecutive - 1},}`, 'u');
      if (repeatRegex.test(rawWithoutEmotes)) {
        return {
          ruleType: 'REPEAT_CHARS',
          ruleLabel: `Repeated characters (>=${cfg.repeatChars.maxConsecutive})`,
          action: cfg.repeatChars.action,
          durationMinutes: cfg.repeatChars.action === 'TIMEOUT' ? cfg.repeatChars.durationMinutes : null,
          deleteMessage: cfg.repeatChars.deleteMessage,
          reason: cfg.repeatChars.reason || 'Repeated characters spam',
        };
      }
    }

    if (cfg.caps.enabled && rawWithoutEmotes.length >= cfg.caps.minLength) {
      const letters = rawWithoutEmotes.match(/[A-Za-z]/g) ?? [];
      if (letters.length >= Math.min(cfg.caps.minLength, 6)) {
        const upper = letters.filter((c) => c >= 'A' && c <= 'Z').length;
        const pct = Math.round((upper / letters.length) * 100);
        if (pct >= cfg.caps.minPercent) {
          return {
            ruleType: 'CAPS',
            ruleLabel: `CAPS ${pct}%`,
            action: cfg.caps.action,
            durationMinutes: cfg.caps.action === 'TIMEOUT' ? cfg.caps.durationMinutes : null,
            deleteMessage: cfg.caps.deleteMessage,
            reason: cfg.caps.reason || 'Excessive CAPS in chat',
          };
        }
      }
    }

    if (!options?.dryRun && (cfg.flood.enabled || cfg.duplicate.enabled)) {
      const now = options?.nowMs ?? Date.now();
      const key = `${msg.broadcasterUserId}:${msg.senderKickId}`;
      const maxWindowMs = Math.max(cfg.flood.windowSeconds, cfg.duplicate.windowSeconds) * 1000;
      if (this.recentMessages.size > 500 || this.lastReplyAt.size > 500 || now - this.lastStatePruneAt > 60_000) {
        this.pruneStateMaps(now, maxWindowMs);
      }
      const history = (this.recentMessages.get(key) ?? []).filter((entry) => now - entry.ts <= maxWindowMs);
      history.push({ ts: now, normalized });
      this.recentMessages.set(key, history);

      if (cfg.duplicate.enabled) {
        const dupWindowMs = cfg.duplicate.windowSeconds * 1000;
        const sameCount = history.filter((e) => now - e.ts <= dupWindowMs && e.normalized === normalized).length;
        if (sameCount >= cfg.duplicate.maxRepeats) {
          return {
            ruleType: 'DUPLICATE_SPAM',
            ruleLabel: `Duplicate message (${sameCount}x / ${cfg.duplicate.windowSeconds}s)`,
            action: cfg.duplicate.action,
            durationMinutes: cfg.duplicate.action === 'TIMEOUT' ? cfg.duplicate.durationMinutes : null,
            deleteMessage: cfg.duplicate.deleteMessage,
            reason: cfg.duplicate.reason || 'Repeated message spam',
          };
        }
      }

      if (cfg.flood.enabled) {
        const floodWindowMs = cfg.flood.windowSeconds * 1000;
        const rapidCount = history.filter((e) => now - e.ts <= floodWindowMs).length;
        if (rapidCount >= cfg.flood.maxMessages) {
          return {
            ruleType: 'FLOOD_SPAM',
            ruleLabel: `Flood (${rapidCount} msgs / ${cfg.flood.windowSeconds}s)`,
            action: cfg.flood.action,
            durationMinutes: cfg.flood.action === 'TIMEOUT' ? cfg.flood.durationMinutes : null,
            deleteMessage: cfg.flood.deleteMessage,
            reason: cfg.flood.reason || 'Chat flood spam',
          };
        }
      }
    }

    return null;
  }

  async enforceOnIncomingMessage(msg: IncomingChatEvent): Promise<AutoModLogEntry | null> {
    const match = this.evaluateMessage(msg);
    if (!match) return null;

    const occurredAt = new Date().toISOString();
    let result: 'SUCCESS' | 'FAILED' = 'SUCCESS';
    let errorMessage: string | null = null;

    try {

      if ((match.action === 'DELETE' || match.deleteMessage) && msg.messageId) {
        try {
          await this.kickApi.deleteChatMessage(msg.messageId);
          this.db
            .prepare("UPDATE chat_messages SET is_deleted = 1, deleted_by = 'AutoMod', deleted_at = ? WHERE message_id = ?")
            .run(occurredAt, msg.messageId);
          this.realtime.emit('chat:deleted', {
            messageId: msg.messageId,
            deletedBy: 'AutoMod',
            deletedAt: occurredAt,
          });
        } catch (delErr) {
          if (match.action === 'DELETE') throw delErr;

        }
      }

      if (match.action === 'TIMEOUT') {
        await this.kickApi.banOrTimeoutUser({
          broadcasterUserId: msg.broadcasterUserId,
          targetUserId: msg.senderKickId,
          durationMinutes: match.durationMinutes ?? 10,
          reason: match.reason,
        });
      } else if (match.action === 'BAN') {
        await this.kickApi.banOrTimeoutUser({
          broadcasterUserId: msg.broadcasterUserId,
          targetUserId: msg.senderKickId,
          reason: match.reason,
        });
      }

      if (match.warningReply && match.warningReply.trim()) {
        const replyNow = Date.now();
        if (this.lastReplyAt.size > 500 || replyNow - this.lastStatePruneAt > 60_000) {
          this.pruneStateMaps(replyNow, 60_000);
        }
        const replyKey = `${msg.broadcasterUserId}:${msg.senderKickId}`;
        const lastTs = this.lastReplyAt.get(replyKey) ?? 0;
        if (replyNow - lastTs > 15_000) {
          this.lastReplyAt.set(replyKey, replyNow);
          const replyText = match.warningReply
            .replace(/\{user\}/gi, msg.senderUsername)
            .replace(/\{reason\}/gi, match.reason)
            .slice(0, 500);
          try {
            await this.kickApi.sendChatMessage({
              broadcasterUserId: msg.broadcasterUserId,
              content: replyText,
            });
          } catch {

          }
        }
      }
    } catch (err) {
      result = 'FAILED';
      errorMessage = err instanceof Error ? err.message : 'AutoMod enforcement failed';
      console.error(
        `[AutoMod] FAILED ${match.action} on @${msg.senderUsername} (uid=${msg.senderKickId}, bid=${msg.broadcasterUserId}): ${errorMessage}`
      );
    }

    if (match.ruleId) {
      this.db
        .prepare(
          `UPDATE automod_word_rules
           SET trigger_count = trigger_count + 1, last_triggered_at = ?, updated_at = datetime('now')
           WHERE id = ?`
        )
        .run(occurredAt, match.ruleId);
    }

    const logRes = this.db
      .prepare(
        `INSERT INTO automod_logs (
           broadcaster_user_id, message_id, sender_kick_id, sender_username, message_content,
           rule_type, rule_label, action_taken, duration_minutes, reason, result, error_message, occurred_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        msg.broadcasterUserId,
        msg.messageId,
        msg.senderKickId,
        msg.senderUsername,
        msg.content.slice(0, 500),
        match.ruleType,
        match.ruleLabel,
        match.action,
        match.durationMinutes,
        match.reason,
        result,
        errorMessage,
        occurredAt
      );

    const modEventId = `automod-${match.ruleType.toLowerCase()}-${msg.messageId || Date.now()}-${logRes.lastInsertRowid}`;
    const modActionType = match.action === 'DELETE' ? 'DELETE_MESSAGE' : match.action;
    this.db
      .prepare(
        `INSERT OR IGNORE INTO moderation_events (
           event_id, broadcaster_user_id, channel_slug, moderator_kick_id, moderator_username,
           target_kick_id, target_username, action_type, reason, duration_minutes,
           result, source, raw_payload_json, occurred_at
         ) VALUES (?, ?, ?, NULL, 'AutoMod Bot', ?, ?, ?, ?, ?, ?, 'automod', ?, ?)`
      )
      .run(
        modEventId,
        msg.broadcasterUserId,
        msg.channelSlug ?? null,
        msg.senderKickId,
        msg.senderUsername,
        modActionType,
        match.reason,
        match.durationMinutes,
        result,
        JSON.stringify({ ruleType: match.ruleType, ruleLabel: match.ruleLabel, content: msg.content, errorMessage }),
        occurredAt
      );

    const logRow = this.db
      .prepare('SELECT * FROM automod_logs WHERE id = ?')
      .get(Number(logRes.lastInsertRowid)) as Record<string, unknown>;
    const mappedLog = mapLogEntry(logRow);

    this.realtime.emit('moderation:event', {
      eventId: modEventId,
      broadcasterUserId: msg.broadcasterUserId,
      moderatorUsername: 'AutoMod Bot',
      targetUsername: msg.senderUsername,
      actionType: modActionType,
      reason: match.reason,
      durationMinutes: match.durationMinutes,
      result,
      source: 'automod',
      occurredAt,
    });

    return mappedLog;
  }
}

function mergeConfig(base: AutoModConfig, patch: Partial<AutoModConfig>): AutoModConfig {
  return {
    enabled: patch.enabled ?? base.enabled,
    exemptModerators: patch.exemptModerators ?? base.exemptModerators,
    exemptVips: patch.exemptVips ?? base.exemptVips,
    exemptSubscribers: patch.exemptSubscribers ?? base.exemptSubscribers,
    flood: { ...base.flood, ...(patch.flood ?? {}) },
    duplicate: { ...base.duplicate, ...(patch.duplicate ?? {}) },
    links: {
      ...base.links,
      ...(patch.links ?? {}),
      allowedDomains: Array.isArray(patch.links?.allowedDomains)
        ? patch.links.allowedDomains
        : base.links.allowedDomains,
    },
    caps: { ...base.caps, ...(patch.caps ?? {}) },
    repeatChars: { ...base.repeatChars, ...(patch.repeatChars ?? {}) },
  };
}

function mapWordRule(row: Record<string, unknown>): AutoModWordRule {
  const rawKind = String(row.rule_kind ?? 'WORD');
  const ruleKind: AutoModRuleKind = rawKind === 'NAME' || rawKind === 'ALLOW' ? rawKind : 'WORD';
  return {
    id: Number(row.id),
    ruleKind,
    pattern: String(row.pattern),
    matchMode: String(row.match_mode) as WordMatchMode,
    action: String(row.action) as AutoModAction,
    durationMinutes: row.duration_minutes != null ? Number(row.duration_minutes) : null,
    deleteMessage: Number(row.delete_message) === 1,
    reason: row.reason != null ? String(row.reason) : null,
    warningReply: row.warning_reply != null ? String(row.warning_reply) : null,
    isEnabled: Number(row.is_enabled) === 1,
    triggerCount: Number(row.trigger_count ?? 0),
    lastTriggeredAt: row.last_triggered_at != null ? String(row.last_triggered_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapLogEntry(row: Record<string, unknown>): AutoModLogEntry {
  return {
    id: Number(row.id),
    broadcasterUserId: String(row.broadcaster_user_id),
    messageId: row.message_id != null ? String(row.message_id) : null,
    senderKickId: String(row.sender_kick_id),
    senderUsername: String(row.sender_username),
    messageContent: String(row.message_content),
    ruleType: String(row.rule_type) as AutoModRuleType,
    ruleLabel: String(row.rule_label),
    actionTaken: String(row.action_taken) as AutoModAction,
    durationMinutes: row.duration_minutes != null ? Number(row.duration_minutes) : null,
    reason: row.reason != null ? String(row.reason) : null,
    result: String(row.result) === 'FAILED' ? 'FAILED' : 'SUCCESS',
    errorMessage: row.error_message != null ? String(row.error_message) : null,
    occurredAt: String(row.occurred_at),
  };
}
