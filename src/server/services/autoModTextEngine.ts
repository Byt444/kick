export const ARABIC_PREFIXES = ['وال', 'بال', 'فال', 'كال', 'لل', 'ال', 'يا', 'و', 'ف', 'ب', 'ل', 'ك'] as const;
export const ARABIC_SUFFIXES = ['ين', 'ات', 'ون', 'ها', 'هم', 'كم', 'ه', 'ك', 'ي'] as const;

const EMOTE_RE = /\[emote:\d+:[^\]]+\]/g;
const STRIP_RE = /[\u00AD\u034F\u064B-\u065F\u0670\u0640\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g;
const ARABIC_FOLD: Record<string, string> = {
  أ: 'ا',
  إ: 'ا',
  آ: 'ا',
  ٱ: 'ا',
  ى: 'ي',
  ة: 'ه',
  ؤ: 'و',
  ئ: 'ي',
};
const LEET_MAP: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '4': 'a',
  '@': 'a',
  '$': 's',
  '!': 'i',
};

export const AUTOMOD_STARTER_PACK = {
  words: [
    'حمار',
    'كلب',
    'خول',
    'متناك',
    'منيوك',
    'شرموط',
    'شرموطة',
    'عرص',
    'معرص',
    'وسخ',
    'حيوان',
    'خنزير',
    'قحبة',
    'كسمك',
    'كس امك',
    'طيز',
    'زب',
    'لبوة',
    'ابن الكلب',
    'ابن المتناكة',
    'يلعن ابوك',
    'ديوث',
    'اهبل',
    'عبيط',
    'غبي',
    'متخلف',
    '7mar',
    'kalb',
    '5wal',
    'khawal',
    'metnak',
    'sharmota',
    'sharmoot',
    'a2rs',
    'm3ars',
    'kosomak',
    'ksmk',
    'teez',
    'zeby',
    'fuck',
    'fucker',
    'shit',
    'bitch',
    'bastard',
    'asshole',
    'dick',
    'pussy',
    'whore',
    'slut',
    'retard',
    'nigga',
    'nigger',
    'faggot',
    'motherfucker',
  ],
  allow: ['خولة', 'زبون', 'زبونة'],
} as const;

function applyInWordLeet(s: string): string {
  return s.replace(/(?<=[a-z])[014@$!]+(?=[a-z])/g, (run) => [...run].map((ch) => LEET_MAP[ch] ?? ch).join(''));
}

function collapseRepeats(token: string): string {
  return token.replace(/(.)\1+/gu, '$1');
}

function mergeSingleCharRuns(tokens: string[]): string[] {
  const out: string[] = [];
  let run: string[] = [];

  const flush = () => {
    if (run.length >= 3) {
      out.push(collapseRepeats(run.join('')));
    } else {
      out.push(...run);
    }
    run = [];
  };

  for (const t of tokens) {
    if ([...t].length === 1) {
      run.push(t);
    } else {
      flush();
      out.push(t);
    }
  }
  flush();
  return out;
}

export function stripKickEmotes(input: string): string {
  return input.replace(EMOTE_RE, ' ');
}

export function normalizeTokens(input: string): string[] {
  let s = stripKickEmotes(input);
  s = s.normalize('NFKC').toLowerCase();
  s = s.replace(STRIP_RE, '');
  s = s.replace(/[أإآٱىةؤئ]/g, (ch) => ARABIC_FOLD[ch] ?? ch);
  s = applyInWordLeet(s);

  const tokens = s
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(' ')
    .filter(Boolean)
    .map(collapseRepeats);

  return mergeSingleCharRuns(tokens);
}

export function normalizeEntryText(value: string): string {
  return normalizeTokens(value).join(' ');
}

const charLen = (s: string) => [...s].length;

export function generateStemCandidates(token: string): Set<string> {
  const out = new Set<string>();
  if (charLen(token) >= 2) out.add(token);

  const stems = [token];
  for (const p of ARABIC_PREFIXES) {
    const stem = token.slice(p.length);
    if (token.startsWith(p) && charLen(stem) >= 2) {
      stems.push(stem);
    }
  }

  for (const stem of stems) {
    out.add(stem);
    for (const s of ARABIC_SUFFIXES) {
      const base = stem.slice(0, -s.length);
      if (stem.endsWith(s) && charLen(base) >= 3) {
        out.add(base);
      }
    }
  }

  return out;
}

const MAX_REGEX_PATTERN_LENGTH = 120;

function hasNestedQuantifier(pattern: string): boolean {
  const groupHasQuantifier: boolean[] = [];
  let inCharClass = false;
  let escaped = false;

  const isQuantifierAt = (idx: number): boolean => {
    const ch = pattern[idx];
    if (ch === '+' || ch === '*') return true;
    if (ch === '{') {
      const rest = pattern.slice(idx);
      return /^\{\d+,\d*\}/.test(rest);
    }
    return false;
  };

  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (inCharClass) {
      if (ch === ']') inCharClass = false;
      continue;
    }
    if (ch === '[') {
      inCharClass = true;
      continue;
    }
    if (ch === '(') {
      groupHasQuantifier.push(false);
      continue;
    }
    if (ch === ')') {
      const innerHadQuantifier = groupHasQuantifier.pop() ?? false;
      const outerQuantified = isQuantifierAt(i + 1);
      if (innerHadQuantifier && outerQuantified) {
        return true;
      }
      if ((innerHadQuantifier || outerQuantified) && groupHasQuantifier.length > 0) {
        groupHasQuantifier[groupHasQuantifier.length - 1] = true;
      }
      continue;
    }
    if (isQuantifierAt(i) && groupHasQuantifier.length > 0) {
      groupHasQuantifier[groupHasQuantifier.length - 1] = true;
    }
  }
  return false;
}

export function validateSafeRegexPattern(pattern: string): void {
  const trimmed = pattern.trim();
  if (!trimmed) {
    throw new Error('Pattern cannot be empty');
  }
  if (trimmed.length > MAX_REGEX_PATTERN_LENGTH) {
    throw new Error(`Regex pattern exceeds maximum length of ${MAX_REGEX_PATTERN_LENGTH} characters`);
  }
  if (/\\[1-9]/.test(trimmed)) {
    throw new Error('Backreferences are not allowed in AutoMod regex rules');
  }
  if (/([+*?}]|\{\d+,?\d*\})\s*[+*?{]/.test(trimmed) || hasNestedQuantifier(trimmed)) {
    throw new Error('Nested or stacked quantifiers are not allowed in AutoMod regex rules');
  }
  new RegExp(trimmed, 'i');
}

export interface MatchableRule {
  id: number;
  pattern: string;
  ruleKind: 'WORD' | 'NAME' | 'ALLOW';
  matchMode: 'CONTAINS' | 'EXACT_WORD' | 'REGEX';
  isEnabled: boolean;
}

export interface AdvancedMatchResult<T extends MatchableRule> {
  matched: boolean;
  rule?: T;
  matchedToken?: string;
  tokens: string[];
}

export function matchRulesWithAntiEvasion<T extends MatchableRule>(
  rawContent: string,
  rules: T[]
): AdvancedMatchResult<T> {
  const cleanRaw = stripKickEmotes(rawContent).trim();
  const tokens = normalizeTokens(cleanRaw);
  const enabledRules = rules.filter((r) => r.isEnabled);

  if (tokens.length === 0 && !cleanRaw) {
    return { matched: false, tokens: [] };
  }

  const allowSingles = new Set<string>();
  const allowPhrases: string[][] = [];
  for (const r of enabledRules) {
    if (r.ruleKind !== 'ALLOW') continue;
    const parts = normalizeTokens(r.pattern);
    if (parts.length === 1) {
      allowSingles.add(parts[0]!);
    } else if (parts.length > 1) {
      allowPhrases.push(parts);
    }
  }

  const cands = tokens.map(generateStemCandidates);
  const allowedFlags = cands.map((c) => [...c].some((x) => allowSingles.has(x)));

  for (const ap of allowPhrases) {
    for (let i = 0; i + ap.length <= tokens.length; i++) {
      if (ap.every((p, j) => cands[i + j]!.has(p))) {
        for (let j = 0; j < ap.length; j++) {
          allowedFlags[i + j] = true;
        }
      }
    }
  }

  const blockingRules = enabledRules.filter((r) => r.ruleKind !== 'ALLOW');
  const normalizedFull = tokens.join(' ');
  const unallowedText = tokens.filter((_t, i) => !allowedFlags[i]).join(' ');

  for (const rule of blockingRules) {
    if (rule.matchMode === 'REGEX') continue;
    const parts = normalizeTokens(rule.pattern);
    if (parts.length <= 1) continue;

    for (let i = 0; i + parts.length <= tokens.length; i++) {
      const ok = parts.every((p, j) => {
        if (allowedFlags[i + j]) return false;
        return cands[i + j]!.has(p) || (rule.matchMode === 'CONTAINS' && tokens[i + j]!.includes(p));
      });
      if (ok) {
        return {
          matched: true,
          rule,
          matchedToken: tokens.slice(i, i + parts.length).join(' '),
          tokens,
        };
      }
    }
  }

  for (const rule of blockingRules) {
    if (rule.matchMode !== 'EXACT_WORD') continue;
    const parts = normalizeTokens(rule.pattern);
    if (parts.length !== 1) continue;
    const target = parts[0]!;

    for (let i = 0; i < tokens.length; i++) {
      if (allowedFlags[i]) continue;
      if (cands[i]!.has(target)) {
        return { matched: true, rule, matchedToken: tokens[i]!, tokens };
      }
    }
  }

  for (const rule of blockingRules) {
    if (rule.matchMode !== 'CONTAINS') continue;
    const parts = normalizeTokens(rule.pattern);
    if (parts.length !== 1) continue;
    const target = parts[0]!;

    for (let i = 0; i < tokens.length; i++) {
      if (allowedFlags[i]) continue;
      if (cands[i]!.has(target) || tokens[i]!.includes(target)) {
        return { matched: true, rule, matchedToken: tokens[i]!, tokens };
      }
    }
  }

  for (const rule of blockingRules) {
    if (rule.matchMode !== 'REGEX') continue;
    try {
      validateSafeRegexPattern(rule.pattern);
      const re = new RegExp(rule.pattern, 'i');
      const m = re.exec(unallowedText) ?? (unallowedText.length > 0 ? re.exec(cleanRaw) : null);
      if (m) {
        return { matched: true, rule, matchedToken: m[0] || normalizedFull, tokens };
      }
    } catch {

    }
  }

  return { matched: false, tokens };
}
