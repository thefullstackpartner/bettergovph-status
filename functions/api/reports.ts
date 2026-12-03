import type { Context } from 'hono';
import type { Env, ReportCategory } from '../types';
import { getMonitorBySlug } from '../lib/monitors';
import { hashClientIp, verifyTurnstileToken } from '../lib/request-security';
import {
  fetchMonitorCitizenReports,
  submitCitizenReport,
} from '../lib/supabase';

export const REPORT_CATEGORIES: ReadonlySet<ReportCategory> = new Set([
  'login_broken',
  'form_payment_error',
  'very_slow',
  'down_for_me',
]);

export const REPORT_COOLDOWN_MINUTES = 15;

export async function onCitizenReportRequest(c: Context<{ Bindings: Env }>) {
  const slug = c.req.param('slug') ?? '';
  const monitor = getMonitorBySlug(slug);
  if (!monitor) {
    return c.json({ error: 'Monitor not found' }, 404);
  }

  let body: { category?: unknown; turnstileToken?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  const category =
    typeof body.category === 'string' ? (body.category as ReportCategory) : null;
  if (!category || !REPORT_CATEGORIES.has(category)) {
    return c.json(
      {
        error:
          'Invalid category. Must be one of: login_broken, form_payment_error, very_slow, down_for_me',
      },
      400
    );
  }

  const ip =
    c.req.header('CF-Connecting-IP') ??
    c.req.header('X-Forwarded-For')?.split(',')[0]?.trim() ??
    'local-fallback';

  const turnstileToken =
    typeof body.turnstileToken === 'string' ? body.turnstileToken : undefined;
  const turnstileOk = await verifyTurnstileToken(
    turnstileToken,
    c.env.TURNSTILE_SECRET_KEY,
    ip
  );
  if (!turnstileOk) {
    return c.json({ error: 'Verification failed' }, 403);
  }

  const ipHash = await hashClientIp(ip, c.env.REPORT_IP_SALT);
  const result = await submitCitizenReport(
    c.env,
    slug,
    category,
    ipHash,
    REPORT_COOLDOWN_MINUTES
  );

  if (!result.accepted) {
    if (result.reason === 'rate_limited') {
      return c.json(
        {
          error: `You already reported an issue for this portal recently. Please wait ${REPORT_COOLDOWN_MINUTES} minutes before reporting again.`,
          code: 'rate_limited',
        },
        429,
        { 'Retry-After': String(REPORT_COOLDOWN_MINUTES * 60) }
      );
    }
    return c.json({ error: 'Report could not be recorded' }, 400);
  }

  const citizenReports = await fetchMonitorCitizenReports(c.env, slug);
  return c.json({ ok: true, citizenReports }, 201);
}
