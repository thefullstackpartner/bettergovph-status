import type { Context, MiddlewareHandler } from 'hono';
import { cors } from 'hono/cors';
import type { Env } from '../types';

const ALLOWED_EXACT_ORIGINS = new Set([
  'https://bettergov.ph',
  'https://www.bettergov.ph',
]);

const READ_METHODS = new Set(['GET', 'HEAD']);

export function isAllowedOrigin(origin: string): boolean {
  if (ALLOWED_EXACT_ORIGINS.has(origin)) return true;
  try {
    const url = new URL(origin);
    if (
      url.protocol === 'https:' &&
      url.port === '' &&
      (url.hostname.endsWith('.workers.dev') ||
        url.hostname === 'bettergov.ph' ||
        url.hostname.endsWith('.bettergov.ph'))
    ) {
      return true;
    }
    if (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      (url.hostname === 'localhost' || url.hostname === '127.0.0.1')
    ) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Public read-only request: GET/HEAD, or a CORS preflight for GET/HEAD.
 * These are open to any origin so browser-based agents and tools can use the
 * public data. Mutating endpoints (e.g. POST /api/trigger) stay restricted.
 */
export function isPublicReadRequest(c: Context): boolean {
  const method = c.req.method.toUpperCase();
  if (READ_METHODS.has(method)) return true;
  if (method === 'OPTIONS') {
    const requested = c.req.header('Access-Control-Request-Method');
    return !requested || READ_METHODS.has(requested.toUpperCase());
  }
  return false;
}

export const rejectDisallowedOrigin: MiddlewareHandler<{
  Bindings: Env;
}> = async (c, next) => {
  const origin = c.req.header('Origin');
  if (origin && !isPublicReadRequest(c) && !isAllowedOrigin(origin)) {
    return c.json({ error: 'Origin not allowed' }, 403);
  }
  await next();
};

export const corsMiddleware = cors({
  origin: (origin, c) => {
    if (origin && isAllowedOrigin(origin)) return origin;
    return isPublicReadRequest(c) ? '*' : null;
  },
  allowMethods: ['GET', 'HEAD', 'POST', 'DELETE', 'OPTIONS'],
  allowHeaders: ['Content-Type', 'Authorization'],
  exposeHeaders: ['RateLimit-Limit'],
});

export const rateLimitMiddleware: MiddlewareHandler<{ Bindings: Env }> = async (
  c,
  next
) => {
  if (c.env?.API_RATE_LIMITER) {
    const ip = c.req.header('CF-Connecting-IP') ?? 'local-fallback';
    const { success } = await c.env.API_RATE_LIMITER.limit({ key: ip });
    if (!success) {
      return c.json({ error: 'Too many requests' }, 429, {
        'Retry-After': '60',
        'RateLimit-Limit': '120',
        'RateLimit-Remaining': '0',
      });
    }
  }

  await next();

  if (c.env?.API_RATE_LIMITER) {
    c.header('RateLimit-Limit', '120');
  }
};

export const requireSupabaseEnv: MiddlewareHandler<{ Bindings: Env }> = async (
  c,
  next
) => {
  if (!c.env?.SUPABASE_URL || !c.env?.SUPABASE_SERVICE_ROLE_KEY) {
    const missing = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'];
    return c.json(
      {
        error: 'Not configured',
        message: `Missing required binding(s) or secret(s): ${missing.join(', ')}. See functions/README.md.`,
        missingBindings: missing,
      },
      503
    );
  }
  await next();
};

/**
 * Hash a client IP with a daily rotating bucket (UTC date) and optional salt
 * so rate limiting never stores raw IP addresses or persistent PII.
 */
export async function hashClientIp(
  ip: string,
  salt = 'bgovph-citizen-report',
  now = new Date()
): Promise<string> {
  const dayBucket = now.toISOString().slice(0, 10);
  const input = new TextEncoder().encode(`${salt}:${dayBucket}:${ip}`);
  const digest = await crypto.subtle.digest('SHA-256', input);
  return Array.from(new Uint8Array(digest))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Verify a Cloudflare Turnstile token when TURNSTILE_SECRET_KEY is configured.
 * Returns true if Turnstile is not configured (optional in local/dev).
 */
export async function verifyTurnstileToken(
  token: string | undefined,
  secret: string | undefined,
  remoteIp?: string
): Promise<boolean> {
  if (!secret) return true;
  if (!token || token.trim().length === 0) return false;

  try {
    const body = new URLSearchParams({
      secret,
      response: token,
      ...(remoteIp ? { remoteip: remoteIp } : {}),
    });
    const res = await fetch(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      }
    );
    if (!res.ok) return false;
    const data = (await res.json()) as { success?: boolean };
    return data.success === true;
  } catch {
    return false;
  }
}
