import { useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';

export interface RealtimeHandlers {
  onChatMessage?: (msg: Record<string, unknown>) => void;
  onChatDeleted?: (evt: { messageId: string; deletedBy: string; deletedAt: string }) => void;
  onChatCleared?: (evt: Record<string, unknown>) => void;
  onModerationEvent?: (evt: Record<string, unknown>) => void;
  onModeratorActivity?: (mod: Record<string, unknown>) => void;
  onModeratorAlert?: (mod: Record<string, unknown>) => void;
  onStreamModeChanged?: (payload: Record<string, unknown>) => void;
  onStreamReportCreated?: (payload: Record<string, unknown>) => void;
  onKickConnection?: (status: Record<string, unknown>) => void;
  onTargetChannelUpdated?: (channel: Record<string, unknown>) => void;
}

export function useSocket(authenticated: boolean, handlers: RealtimeHandlers) {
  const [connected, setConnected] = useState(false);
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    if (!authenticated) {
      setConnected(false);
      return;
    }

    const socket: Socket = io({
      path: '/socket.io',
      withCredentials: true,
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 1500,
    });

    socket.on('connect', () => setConnected(true));
    socket.on('disconnect', () => setConnected(false));
    socket.on('connect_error', () => setConnected(false));

    socket.on('chat:message', (p) => handlersRef.current.onChatMessage?.(p));
    socket.on('chat:deleted', (p) => handlersRef.current.onChatDeleted?.(p));
    socket.on('chat:cleared', (p) => handlersRef.current.onChatCleared?.(p));
    socket.on('moderation:event', (p) => handlersRef.current.onModerationEvent?.(p));
    socket.on('moderator:activity', (p) => handlersRef.current.onModeratorActivity?.(p));
    socket.on('moderator:alert', (p) => handlersRef.current.onModeratorAlert?.(p));
    socket.on('stream_mode:changed', (p) => handlersRef.current.onStreamModeChanged?.(p));
    socket.on('stream:report_created', (p) => handlersRef.current.onStreamReportCreated?.(p));
    socket.on('kick:connection', (p) => handlersRef.current.onKickConnection?.(p));
    socket.on('target_channel:updated', (p) => handlersRef.current.onTargetChannelUpdated?.(p));

    return () => {
      socket.disconnect();
      setConnected(false);
    };
  }, [authenticated]);

  return { connected };
}
