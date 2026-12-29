export function parseUtcMs(raw: string | number | null | undefined): number {
  if (raw == null) return NaN;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return NaN;
    return raw > 1e12 ? raw : raw * 1000;
  }

  const trimmed = raw.trim();
  if (!trimmed) return NaN;

  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    if (!Number.isFinite(num)) return NaN;
    return num > 1e12 ? num : num * 1000;
  }

  if (/(Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
    const normalized = trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T');
    return Date.parse(normalized);
  }

  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(trimmed)) {
    return Date.parse(`${trimmed.replace(' ', 'T')}Z`);
  }

  return Date.parse(trimmed);
}

export function toCanonicalUtcIso(raw: string | number | null | undefined, fallbackMs = Date.now()): string {
  const ms = parseUtcMs(raw);
  if (Number.isFinite(ms)) {
    return new Date(ms).toISOString();
  }
  return new Date(fallbackMs).toISOString();
}

export function toOptionalCanonicalUtcIso(raw: string | number | null | undefined): string | null {
  const ms = parseUtcMs(raw);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export function chooseAdaptiveBucketMinutes(durationMinutes: number): number {
  const dur = Math.max(1, durationMinutes);
  if (dur <= 30) return 1;
  if (dur <= 90) return 3;
  if (dur <= 180) return 5;
  if (dur <= 360) return 10;
  if (dur <= 720) return 20;
  if (dur <= 1440) return 30;
  if (dur <= 2880) return 60;
  return Math.max(60, Math.ceil(dur / 48 / 60) * 60);
}

export function formatElapsedStreamLabel(elapsedMinutes: number): string {
  const safeTotalMin = Math.max(0, Math.floor(elapsedMinutes));
  const hours = Math.floor(safeTotalMin / 60);
  const mins = safeTotalMin % 60;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

export function computeStreamAnchoredIso(streamStartMs: number, elapsedMs: number): string {
  const safeElapsed = Math.max(0, Math.round(elapsedMs));
  return new Date(streamStartMs + safeElapsed).toISOString();
}
