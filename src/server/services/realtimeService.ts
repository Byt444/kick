import type { IncomingMessage, Server as HttpServer } from 'http';
import { Server as SocketIOServer } from 'socket.io';
import type { AuthService } from '../auth/authService.ts';
import { SESSION_COOKIE_NAME } from '../middleware/security.ts';

function parseCookies(header: string | undefined): Record<string, string> {
  if (!header) return {};
  const result: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    try {
      result[key] = decodeURIComponent(rawVal);
    } catch {
      result[key] = rawVal;
    }
  }
  return result;
}

function isAllowedSocketOrigin(req: IncomingMessage, allowedAppUrl?: string): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;

  let originUrl: URL;
  try {
    originUrl = new URL(origin);
  } catch {
    return false;
  }

  if (allowedAppUrl) {
    try {
      const appOrigin = new URL(allowedAppUrl).origin;
      if (originUrl.origin === appOrigin) return true;
    } catch {
      // ignore invalid configured appUrl
    }
  }

  const forwardedHost = typeof req.headers['x-forwarded-host'] === 'string'
    ? req.headers['x-forwarded-host'].split(',')[0].trim().toLowerCase()
    : '';
  const directHost = typeof req.headers.host === 'string' ? req.headers.host.trim().toLowerCase() : '';
  const originHost = originUrl.host.toLowerCase();

  return Boolean((forwardedHost && originHost === forwardedHost) || (directHost && originHost === directHost));
}

export class RealtimeService {
  private io: SocketIOServer | null = null;

  attach(httpServer: HttpServer, authService: AuthService, options?: { appUrl?: string }): SocketIOServer {
    const io = new SocketIOServer(httpServer, {
      path: '/socket.io',
      allowRequest: (req, callback) => {
        if (!isAllowedSocketOrigin(req, options?.appUrl)) {
          callback('Origin not allowed', false);
          return;
        }
        callback(null, true);
      },
    });

    io.use((socket, next) => {
      const cookies = parseCookies(socket.handshake.headers.cookie);
      const token = cookies[SESSION_COOKIE_NAME];
      const session = authService.validateSessionToken(token);
      if (!session) {
        next(new Error('UNAUTHENTICATED'));
        return;
      }
      socket.data.user = session.user;
      socket.data.sessionId = session.sessionId;
      next();
    });

    io.on('connection', (socket) => {
      socket.join('authenticated');
      if (socket.data.sessionId) {
        socket.join(`session:${String(socket.data.sessionId)}`);
      }
      if (socket.data.user?.id != null) {
        socket.join(`user:${String(socket.data.user.id)}`);
      }
      socket.emit('realtime:ready', {
        connectedAt: new Date().toISOString(),
        userId: socket.data.user?.id,
      });
    });

    this.io = io;
    return io;
  }

  emit(event: string, payload: unknown): void {
    if (!this.io) return;
    this.io.to('authenticated').emit(event, payload);
  }

  disconnectSession(sessionId: string): void {
    if (!this.io || !sessionId) return;
    this.io.in(`session:${sessionId}`).disconnectSockets(true);
  }

  disconnectUser(userId: number): void {
    if (!this.io) return;
    this.io.in(`user:${String(userId)}`).disconnectSockets(true);
  }

  getConnectedCount(): number {
    if (!this.io) return 0;
    return this.io.engine.clientsCount;
  }

  close(): void {
    if (this.io) {
      this.io.close();
      this.io = null;
    }
  }
}
