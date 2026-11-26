import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export type AuthRole = 'OPERATOR' | 'AUDITOR';

export interface AuthContext {
  authenticated: boolean;
  role: AuthRole;
  method: 'bearer_env' | 'session_csrf' | 'none';
}

export interface RequestWithContext extends Request {
  correlationId?: string;
  authContext?: AuthContext;
}

const DEFAULT_SESSION_TTL_MS = 12 * 60 * 60 * 1000;

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function sanitizeCorrelationId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64) return null;
  if (!/^[A-Za-z0-9_.-]+$/.test(trimmed)) return null;
  return trimmed;
}

function parseCookies(headerValue: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headerValue) return out;
  for (const part of headerValue.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const k = part.slice(0, eqIdx).trim();
    const v = part.slice(eqIdx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

export function isOriginAllowed(originHeader: string | undefined, hostHeader: string | undefined): boolean {
  if (!originHeader) return true; // Same-origin/curl without Origin header
  try {
    const parsed = new URL(originHeader);
    const hostname = parsed.hostname.toLowerCase();
    if (hostname === 'localhost' || hostname === '127.0.0.1') {
      return true;
    }
    if (hostHeader && parsed.host.toLowerCase() === hostHeader.toLowerCase()) {
      return true;
    }
    // Support AI Studio / Cloud Run preview iframe hosts
    if (
      hostname.endsWith('.aistudio.google.com') ||
      hostname.endsWith('.googleusercontent.com') ||
      hostname.endsWith('.run.app')
    ) {
      return true;
    }
    const extra = (process.env.AEGIS_ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (extra.includes(originHeader.toLowerCase()) || extra.includes(parsed.origin.toLowerCase())) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export class ServerAuthManager {
  private readonly sessionSecret: string;

  constructor(sessionSecret?: string) {
    this.sessionSecret =
      sessionSecret ||
      process.env.AEGIS_SESSION_SECRET ||
      crypto.randomBytes(32).toString('hex');
  }

  public signPayload(payload: { role: AuthRole; csrfToken: string; iat: number; exp: number }): string {
    const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', this.sessionSecret).update(body).digest('base64url');
    return `${body}.${sig}`;
  }

  public verifySessionToken(
    token: string,
    now = Date.now(),
  ): { role: AuthRole; csrfToken: string; iat: number; exp: number } | null {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [body, sig] = parts;
    if (!body || !sig) return null;
    const expectedSig = crypto.createHmac('sha256', this.sessionSecret).update(body).digest('base64url');
    if (!timingSafeStringEqual(sig, expectedSig)) return null;
    try {
      const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as {
        role?: AuthRole;
        csrfToken?: string;
        iat?: number;
        exp?: number;
      };
      if (
        (parsed.role !== 'OPERATOR' && parsed.role !== 'AUDITOR') ||
        typeof parsed.csrfToken !== 'string' ||
        typeof parsed.exp !== 'number' ||
        now > parsed.exp
      ) {
        return null;
      }
      return {
        role: parsed.role,
        csrfToken: parsed.csrfToken,
        iat: Number(parsed.iat ?? now),
        exp: parsed.exp,
      };
    } catch {
      return null;
    }
  }

  public issueSession(role: AuthRole = 'OPERATOR', now = Date.now()) {
    const csrfToken = crypto.randomBytes(24).toString('base64url');
    const exp = now + DEFAULT_SESSION_TTL_MS;
    const sessionToken = this.signPayload({ role, csrfToken, iat: now, exp });
    return { role, sessionToken, csrfToken, expiresAt: exp };
  }

  public authenticateRequest(req: Request): AuthContext | null {
    const envApiToken = process.env.AEGIS_API_TOKEN?.trim();
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const bearer = authHeader.slice(7).trim();
      if (envApiToken && bearer && timingSafeStringEqual(bearer, envApiToken)) {
        return { authenticated: true, role: 'OPERATOR', method: 'bearer_env' };
      }
      const envAuditorToken = process.env.AEGIS_AUDITOR_TOKEN?.trim();
      if (envAuditorToken && bearer && timingSafeStringEqual(bearer, envAuditorToken)) {
        return { authenticated: true, role: 'AUDITOR', method: 'bearer_env' };
      }
    }

    const cookies = parseCookies(req.headers.cookie);
    const sessionToken =
      (typeof req.headers['x-session-token'] === 'string' ? req.headers['x-session-token'].trim() : '') ||
      cookies.aegis_session ||
      '';
    const csrfHeader =
      typeof req.headers['x-csrf-token'] === 'string' ? req.headers['x-csrf-token'].trim() : '';

    if (!sessionToken || !csrfHeader) {
      return null;
    }
    const verified = this.verifySessionToken(sessionToken);
    if (!verified) return null;
    if (!timingSafeStringEqual(csrfHeader, verified.csrfToken)) {
      return null;
    }
    return { authenticated: true, role: verified.role, method: 'session_csrf' };
  }

  public requireRole(requiredRole: AuthRole) {
    return (req: RequestWithContext, res: Response, next: NextFunction) => {
      const ctx = this.authenticateRequest(req);
      if (!ctx) {
        res.status(401).json({
          ok: false,
          code: 'UNAUTHORIZED',
          error: 'Yêu cầu xác thực Operator Session & CSRF Token hợp lệ.',
          correlationId: req.correlationId ?? null,
        });
        return;
      }
      if (requiredRole === 'OPERATOR' && ctx.role !== 'OPERATOR') {
        res.status(403).json({
          ok: false,
          code: 'FORBIDDEN',
          error: 'Tài khoản không đủ quyền OPERATOR để thay đổi trạng thái hệ thống.',
          correlationId: req.correlationId ?? null,
        });
        return;
      }
      req.authContext = ctx;
      next();
    };
  }
}

export function correlationAndSecurityMiddleware(req: RequestWithContext, res: Response, next: NextFunction) {
  const correlationId =
    sanitizeCorrelationId(req.headers['x-correlation-id']) ?? crypto.randomUUID();
  req.correlationId = correlationId;
  res.setHeader('X-Correlation-ID', correlationId);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

  if (req.path.startsWith('/api')) {
    res.setHeader('Cache-Control', 'no-store');
  }

  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
  const host = typeof req.headers.host === 'string' ? req.headers.host : undefined;
  if (origin) {
    if (!isOriginAllowed(origin, host)) {
      if (req.path.startsWith('/api')) {
        res.status(403).json({
          ok: false,
          code: 'CORS_ORIGIN_DENIED',
          error: 'Origin không nằm trong danh sách cho phép.',
          correlationId,
        });
        return;
      }
    } else {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-CSRF-Token, X-Session-Token, X-Correlation-ID',
      );
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    }
  }

  if (req.method === 'OPTIONS' && req.path.startsWith('/api')) {
    res.status(204).end();
    return;
  }

  next();
}

export function createSimpleRateLimiter(options: { windowMs: number; maxRequests: number }) {
  const buckets = new Map<string, { count: number; resetAt: number }>();

  return (req: RequestWithContext, res: Response, next: NextFunction) => {
    const key = `${req.ip || 'local'}:${req.path}`;
    const now = Date.now();
    const existing = buckets.get(key);
    if (!existing || now >= existing.resetAt) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      if (buckets.size > 500) {
        for (const [k, v] of buckets.entries()) {
          if (now >= v.resetAt) buckets.delete(k);
        }
      }
      next();
      return;
    }

    if (existing.count >= options.maxRequests) {
      res.status(429).json({
        ok: false,
        code: 'RATE_LIMITED',
        error: 'Quá giới hạn tần suất yêu cầu API — vui lòng thử lại sau giây lát.',
        correlationId: req.correlationId ?? null,
      });
      return;
    }

    existing.count += 1;
    next();
  };
}
