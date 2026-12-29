import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { parseUtcTimestampMs } from '../components/HeaderStreamStatusWidget.tsx';

export interface AppStreamStateContextValue {

  stream_start_time: string | null;

  streamStartTimeMs: number | null;

  setStreamStartTime: (value: string | null) => void;
}

const AppStreamStateContext = createContext<AppStreamStateContextValue | null>(null);

export function calculateRelativeStreamDurationMs(
  messageTimestamp: string | number | null | undefined,
  stream_start_time: string | null | undefined
): number | null {
  const startMs = parseUtcTimestampMs(stream_start_time);
  if (startMs === null) return null;

  const pointMs =
    typeof messageTimestamp === 'number'
      ? Number.isFinite(messageTimestamp)
        ? messageTimestamp
        : null
      : parseUtcTimestampMs(messageTimestamp);

  if (pointMs === null) return null;
  return Math.max(0, pointMs - startMs);
}

export function formatRelativeStreamDurationAxis(diffMs: number): string {
  const totalMinutes = Math.max(0, Math.floor(diffMs / 60_000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

export function formatRelativeStreamTimeLabel(
  messageTimestamp: string | number | null | undefined,
  stream_start_time: string | null | undefined,
  fallbackElapsedSeconds?: number
): string {
  const diffMs = calculateRelativeStreamDurationMs(messageTimestamp, stream_start_time);
  if (diffMs !== null) {
    return formatRelativeStreamDurationAxis(diffMs);
  }
  if (typeof fallbackElapsedSeconds === 'number' && Number.isFinite(fallbackElapsedSeconds)) {
    return formatRelativeStreamDurationAxis(Math.max(0, fallbackElapsedSeconds) * 1000);
  }
  return '00:00';
}

export function AppStreamStateProvider({ children }: { children: React.ReactNode }) {
  const [stream_start_time, setStreamStartTimeState] = useState<string | null>(null);

  const setStreamStartTime = useCallback((value: string | null) => {
    const trimmed = typeof value === 'string' ? value.trim() : '';
    const next = trimmed.length > 0 ? trimmed : null;
    setStreamStartTimeState((prev) => (prev === next ? prev : next));
  }, []);

  const streamStartTimeMs = useMemo(
    () => parseUtcTimestampMs(stream_start_time),
    [stream_start_time]
  );

  const value = useMemo<AppStreamStateContextValue>(
    () => ({
      stream_start_time,
      streamStartTimeMs,
      setStreamStartTime,
    }),
    [stream_start_time, streamStartTimeMs, setStreamStartTime]
  );

  return <AppStreamStateContext.Provider value={value}>{children}</AppStreamStateContext.Provider>;
}

export function useAppStreamState(): AppStreamStateContextValue {
  const ctx = useContext(AppStreamStateContext);
  if (!ctx) {
    throw new Error('useAppStreamState must be used inside AppStreamStateProvider');
  }
  return ctx;
}
