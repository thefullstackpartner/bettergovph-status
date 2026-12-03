import type { Context } from 'hono';
import { getSiteUrl } from '../agent/site';
import { getMonitorBySlug } from '../lib/monitors';
import {
  createSubscription,
  deleteSubscriptionByToken,
  verifySubscriptionByToken,
} from '../lib/supabase';
import type {
  Env,
  NotificationChannel,
  SubscriptionScope,
} from '../types';

const VALID_CHANNELS: ReadonlySet<NotificationChannel> = new Set([
  'webhook',
  'discord',
  'slack',
  'telegram',
  'email',
]);

const VALID_SCOPES: ReadonlySet<SubscriptionScope> = new Set([
  'all',
  'critical',
  'slugs',
]);

function isPrivateHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  if (/^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(lower)) {
    return true;
  }
  return false;
}

export function validateSubscriptionTarget(
  channel: NotificationChannel,
  target: string
): string | null {
  const trimmed = target.trim();
  if (!trimmed || trimmed.length > 512) {
    return 'Target is required and must be under 512 characters.';
  }

  if (channel === 'email') {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      return 'Invalid email address.';
    }
    return null;
  }

  if (channel === 'telegram') {
    if (!/^(?:-?\d{5,20}|@[a-zA-Z0-9_]{5,32})$/.test(trimmed)) {
      return 'Telegram target must be a numeric chat ID or @channel username.';
    }
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return 'Target must be a valid HTTPS URL.';
  }

  if (parsed.protocol !== 'https:' || isPrivateHostname(parsed.hostname)) {
    return 'Webhook URLs must use HTTPS and a public hostname.';
  }

  if (
    channel === 'discord' &&
    parsed.hostname !== 'discord.com' &&
    parsed.hostname !== 'discordapp.com'
  ) {
    return 'Discord webhook URL must be on discord.com or discordapp.com.';
  }

  if (channel === 'slack' && parsed.hostname !== 'hooks.slack.com') {
    return 'Slack webhook URL must be on hooks.slack.com.';
  }

  return null;
}

function generateToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function onCreateSubscriptionRequest(
  c: Context<{ Bindings: Env }>
) {
  let body: {
    channel?: unknown;
    target?: unknown;
    scope?: unknown;
    slugs?: unknown;
    secret?: unknown;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  const channel =
    typeof body.channel === 'string'
      ? (body.channel as NotificationChannel)
      : null;
  if (!channel || !VALID_CHANNELS.has(channel)) {
    return c.json(
      {
        error:
          'Invalid channel. Must be one of: webhook, discord, slack, telegram, email',
      },
      400
    );
  }

  const target = typeof body.target === 'string' ? body.target.trim() : '';
  const targetError = validateSubscriptionTarget(channel, target);
  if (targetError) {
    return c.json({ error: targetError }, 400);
  }

  const scope =
    typeof body.scope === 'string'
      ? (body.scope as SubscriptionScope)
      : 'all';
  if (!VALID_SCOPES.has(scope)) {
    return c.json(
      { error: 'Invalid scope. Must be one of: all, critical, slugs' },
      400
    );
  }

  let slugs: string[] = [];
  if (scope === 'slugs') {
    if (!Array.isArray(body.slugs) || body.slugs.length === 0) {
      return c.json(
        { error: 'At least one monitor slug is required when scope is "slugs".' },
        400
      );
    }
    const unique = Array.from(
      new Set(
        body.slugs
          .filter((s): s is string => typeof s === 'string')
          .map(s => s.trim())
      )
    );
    const invalid = unique.filter(s => !getMonitorBySlug(s));
    if (invalid.length > 0) {
      return c.json(
        { error: `Unknown monitor slug(s): ${invalid.slice(0, 5).join(', ')}` },
        400
      );
    }
    slugs = unique;
  }

  const secret =
    channel === 'webhook' &&
    typeof body.secret === 'string' &&
    body.secret.trim().length > 0
      ? body.secret.trim().slice(0, 256)
      : null;

  const manageToken = generateToken();
  const requiresEmailVerification = channel === 'email';
  const verifyToken = requiresEmailVerification ? generateToken() : null;
  const verifiedAt = requiresEmailVerification ? null : new Date().toISOString();

  const row = await createSubscription(c.env, {
    channel,
    target,
    scope,
    slugs,
    secret,
    manageToken,
    verifyToken,
    verifiedAt,
  });

  if (requiresEmailVerification && verifyToken && c.env.RESEND_API_KEY) {
    const siteUrl = getSiteUrl(c);
    const verifyUrl = `${siteUrl}/api/subscriptions/verify?token=${encodeURIComponent(verifyToken)}`;
    const unsubscribeUrl = `${siteUrl}/api/subscriptions/${encodeURIComponent(manageToken)}`;
    try {
      await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${c.env.RESEND_API_KEY}`,
        },
        body: JSON.stringify({
          from: c.env.ALERT_FROM_EMAIL ?? 'alerts@bettergov.ph',
          to: [target],
          subject: 'Verify your BetterGovPH Status alert subscription',
          html: `<p>Click to verify your incident alert subscription:</p><p><a href="${verifyUrl}">Verify Subscription</a></p><p>Manage token: <code>${manageToken}</code> (DELETE ${unsubscribeUrl})</p>`,
        }),
        signal: AbortSignal.timeout(5000),
      });
    } catch (err) {
      console.warn(
        '[subscriptions] verification email send failed:',
        err instanceof Error ? err.message : err
      );
    }
  }

  return c.json(
    {
      ok: true,
      id: row.id,
      channel: row.channel,
      scope: row.scope,
      verified: Boolean(row.verified_at),
      manageToken: row.manage_token,
      message: requiresEmailVerification
        ? 'Subscription created. Please check your email to verify before alerts are delivered.'
        : 'Subscription active! Save your manage token to unsubscribe later.',
    },
    201
  );
}

export async function onVerifySubscriptionRequest(
  c: Context<{ Bindings: Env }>
) {
  const token = c.req.query('token')?.trim() ?? '';
  if (!token) {
    return c.json({ error: 'Verification token is required.' }, 400);
  }
  const verified = await verifySubscriptionByToken(c.env, token);
  if (!verified) {
    return c.json({ error: 'Invalid or expired verification token.' }, 404);
  }
  return c.json({
    ok: true,
    channel: verified.channel,
    message: 'Subscription verified. You will now receive incident alerts.',
  });
}

export async function onDeleteSubscriptionRequest(
  c: Context<{ Bindings: Env }>
) {
  const token = c.req.param('token')?.trim() ?? '';
  if (!token) {
    return c.json({ error: 'Manage token is required.' }, 400);
  }
  const deleted = await deleteSubscriptionByToken(c.env, token);
  if (!deleted) {
    return c.json({ error: 'Subscription not found.' }, 404);
  }
  return c.json({ ok: true, message: 'Subscription removed.' });
}
