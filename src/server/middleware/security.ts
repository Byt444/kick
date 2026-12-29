import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { ZodError } from 'zod';
import type { AppConfig } from '../config/env.ts';
import { AuthError, type AuthService, type SessionContext } from '../auth/authService.ts';
import type { PermissionKey, UserRole } from '../auth/permissions.ts';
import { safeEqual } from '../utils/crypto.ts';

export const SESSION_COOKIE_NAME = 'mc_session';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      sessionContext?: SessionContext;
    }
  }
}

export function getClientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

export function getCookieOptions(req: Request, config: AppConfig, maxAgeMs: number) {
  const isHttps =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    config.appUrl.startsWith('https://');

  const secure =
    config.cookieSecure === 'true' ? true : config.cookieSecure === 'false' ? false : isHttps;

  return {
    httpOnly: true,
    secure,
    sameSite: (secure ? 'none' : 'lax') as 'none' | 'lax',
    path: '/',
    maxAge: maxAgeMs,
  };
}

export function createSessionMiddleware(authService: AuthService): RequestHandler {
  return (req, _res, next) => {
    const cookieToken = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    if (cookieToken) {
      const ctx = authService.validateSessionToken(cookieToken);
      if (ctx) {
        req.sessionContext = ctx;
      }
    }
    next();
  };
}

export function requireAuth(): RequestHandler {
  return (req, res, next) => {
    if (!req.sessionContext) {
      res.status(401).json({
        error: 'Authentication required',
        code: 'UNAUTHENTICATED',
      });
      return;
    }
    next();
  };
}

export function requireCsrf(): RequestHandler {
  return (req, res, next) => {
    const method = req.method.toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
      next();
      return;
    }
    if (!req.sessionContext) {
      res.status(401).json({ error: 'Authentication required', code: 'UNAUTHENTICATED' });
      return;
    }
    const headerToken = req.header('x-csrf-token') ?? '';
    if (!headerToken || !safeEqual(headerToken, req.sessionContext.csrfToken)) {
      res.status(403).json({
        error: 'Invalid or missing CSRF token',
        code: 'CSRF_INVALID',
      });
      return;
    }
    next();
  };
}

export function requirePermission(...required: PermissionKey[]): RequestHandler {
  return (req, res, next) => {
    if (!req.sessionContext) {
      res.status(401).json({ error: 'Authentication required', code: 'UNAUTHENTICATED' });
      return;
    }
    if (req.sessionContext.user.role === 'OWNER') {
      next();
      return;
    }
    const userPerms = new Set(req.sessionContext.user.permissions);
    const missing = required.filter((p) => !userPerms.has(p));
    if (missing.length > 0) {
      res.status(403).json({
        error: 'You do not have permission to perform this action',
        code: 'FORBIDDEN',
        missingPermissions: missing,
      });
      return;
    }
    next();
  };
}

export function requireRole(...roles: UserRole[]): RequestHandler {
  return (req, res, next) => {
    if (!req.sessionContext) {
      res.status(401).json({ error: 'Authentication required', code: 'UNAUTHENTICATED' });
      return;
    }
    if (!roles.includes(req.sessionContext.user.role)) {
      res.status(403).json({
        error: 'Insufficient role privilege',
        code: 'ROLE_FORBIDDEN',
      });
      return;
    }
    next();
  };
}

export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private lastPruneAt = Date.now();
  private readonly maxKeys = 5000;

  constructor(
    private readonly windowMs: number,
    private readonly maxAttempts: number
  ) {}

  private prune(now: number, cutoff: number): void {
    for (const [k, timestamps] of this.hits) {
      const kept = timestamps.filter((ts) => ts > cutoff);
      if (kept.length === 0) {
        this.hits.delete(k);
      } else if (kept.length !== timestamps.length) {
        this.hits.set(k, kept);
      }
    }
    while (this.hits.size > this.maxKeys) {
      const oldestKey = this.hits.keys().next().value;
      if (oldestKey === undefined) break;
      this.hits.delete(oldestKey);
    }
    this.lastPruneAt = now;
  }

  check(key: string): { allowed: boolean; remaining: number; retryAfterSeconds: number } {
    const now = Date.now();
    const cutoff = now - this.windowMs;
    if (this.hits.size > 500 || now - this.lastPruneAt > this.windowMs) {
      this.prune(now, cutoff);
    }

    const recent = (this.hits.get(key) ?? []).filter((ts) => ts > cutoff);

    if (recent.length >= this.maxAttempts) {
      const oldest = recent[0];
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      this.hits.set(key, recent);
      return { allowed: false, remaining: 0, retryAfterSeconds };
    }

    recent.push(now);
    this.hits.set(key, recent);
    return { allowed: true, remaining: this.maxAttempts - recent.length, retryAfterSeconds: 0 };
  }

  reset(key: string): void {
    this.hits.delete(key);
  }
}

export function createRateLimitMiddleware(limiter: SlidingWindowRateLimiter, keyFn?: (req: Request) => string): RequestHandler {
  return (req, res, next) => {
    const key = keyFn ? keyFn(req) : getClientIp(req);
    const result = limiter.check(key);
    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
      res.status(429).json({
        error: 'Too many requests. Please wait before trying again.',
        code: 'RATE_LIMITED',
        retryAfterSeconds: result.retryAfterSeconds,
      });
      return;
    }
    next();
  };
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof ZodError) {
    res.status(400).json({
      error: 'Validation failed',
      code: 'VALIDATION_ERROR',
      issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
    return;
  }

  if (err instanceof AuthError) {
    res.status(err.statusCode).json({
      error: err.message,
      code: err.code,
    });
    return;
  }

  if (err && typeof err === 'object' && 'statusCode' in err && typeof (err as { statusCode: unknown }).statusCode === 'number') {
    const typed = err as { statusCode: number; message?: string; code?: string; details?: unknown };
    res.status(typed.statusCode).json({
      error: typed.message || 'Request failed',
      code: typed.code || 'REQUEST_ERROR',
      details: typed.details,
    });
    return;
  }

  console.error('[MANSOURKO CONTROL] Unhandled server error:', err);
  res.status(500).json({
    error: 'Internal server error',
    code: 'INTERNAL_ERROR',
  });
}
