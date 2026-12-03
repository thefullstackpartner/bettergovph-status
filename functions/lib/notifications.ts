import { getMonitorBySlug } from './monitors';
import {
  fetchActiveSubscriptions,
  hasNotificationBeenSent,
  recordNotificationLog,
  type SubscriptionRow,
} from './supabase';
import type {
  Env,
  IncidentTransitionEvent,
  MonitorDefinition,
} from '../types';

export interface FormattedNotificationPayload {
  webhookBody: string;
  discordBody: string;
  slackBody: string;
  telegramHtml: string;
  emailSubject: string;
  emailHtml: string;
}

export function matchesSubscriptionScope(
  sub: Pick<SubscriptionRow, 'scope' | 'slugs'>,
  monitor: Pick<MonitorDefinition, 'slug' | 'tier'>
): boolean {
  if (sub.scope === 'all') return true;
  if (sub.scope === 'critical') return monitor.tier === 'critical';
  if (sub.scope === 'slugs') return sub.slugs.includes(monitor.slug);
  return false;
}

export async function signWebhookPayload(
  body: string,
  secret: string
): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(body)
  );
  const hex = Array.from(new Uint8Array(sig))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
  return `sha256=${hex}`;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

export function formatNotificationPayloads(
  event: IncidentTransitionEvent,
  monitor: MonitorDefinition,
  siteUrl: string
): FormattedNotificationPayload {
  const isOpened = event.event === 'opened';
  const statusLabel = isOpened ? 'OUTAGE DETECTED' : 'RESOLVED';
  const monitorUrl = `${siteUrl}/monitors/${monitor.slug}`;
  const causeText = event.cause ?? 'unknown';

  const webhookBody = JSON.stringify({
    event: isOpened ? 'incident.opened' : 'incident.resolved',
    incidentId: event.incident_id,
    monitor: {
      slug: monitor.slug,
      name: monitor.name,
      agency: monitor.agency,
      url: monitor.url,
      tier: monitor.tier,
    },
    cause: event.cause,
    startedAt: event.started_at,
    resolvedAt: event.resolved_at,
    statusUrl: monitorUrl,
  });

  const discordBody = JSON.stringify({
    content: `[${statusLabel}] **${monitor.name}** (${monitor.agency})`,
    embeds: [
      {
        title: `${statusLabel}: ${monitor.name}`,
        url: monitorUrl,
        color: isOpened ? 0xb91c1c : 0x15803d,
        fields: [
          { name: 'Agency', value: monitor.agency, inline: true },
          { name: 'Cause', value: causeText, inline: true },
          {
            name: isOpened ? 'Started At' : 'Resolved At',
            value: (isOpened ? event.started_at : event.resolved_at) ?? '',
            inline: false,
          },
        ],
        footer: { text: 'BetterGovPH Status' },
      },
    ],
  });

  const slackBody = JSON.stringify({
    text: `[${statusLabel}] ${monitor.name} (${monitor.agency}) — ${monitorUrl}`,
    attachments: [
      {
        color: isOpened ? 'danger' : 'good',
        title: `${monitor.name} (${monitor.agency})`,
        title_link: monitorUrl,
        fields: [
          { title: 'Status', value: statusLabel, short: true },
          { title: 'Cause', value: causeText, short: true },
        ],
      },
    ],
  });

  const telegramHtml = [
    `<b>[${statusLabel}] ${escapeHtml(monitor.name)}</b>`,
    `Agency: ${escapeHtml(monitor.agency)}`,
    `Cause: <code>${escapeHtml(causeText)}</code>`,
    `<a href="${escapeHtml(monitorUrl)}">View status &amp; history</a>`,
  ].join('\n');

  const emailSubject = `[BetterGovPH Status] ${statusLabel}: ${monitor.name}`;
  const emailHtml = `
    <h2>${escapeHtml(statusLabel)}: ${escapeHtml(monitor.name)}</h2>
    <p><strong>Agency:</strong> ${escapeHtml(monitor.agency)}</p>
    <p><strong>Portal URL:</strong> ${escapeHtml(monitor.url)}</p>
    <p><strong>Cause:</strong> ${escapeHtml(causeText)}</p>
    <p><a href="${escapeHtml(monitorUrl)}">View monitor status &amp; incident history</a></p>
  `;

  return {
    webhookBody,
    discordBody,
    slackBody,
    telegramHtml,
    emailSubject,
    emailHtml,
  };
}

async function deliverToSubscription(
  sub: SubscriptionRow,
  event: IncidentTransitionEvent,
  payload: FormattedNotificationPayload,
  env: Env
): Promise<void> {
  const alreadySent = await hasNotificationBeenSent(
    env,
    sub.id,
    event.incident_id,
    event.event
  );
  if (alreadySent) return;

  try {
    let res: Response;
    if (sub.channel === 'webhook') {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'User-Agent': 'bettergovph-status-notifier/1.0',
      };
      if (sub.secret) {
        headers['X-BetterGovPH-Signature'] = await signWebhookPayload(
          payload.webhookBody,
          sub.secret
        );
      }
      res = await fetch(sub.target, {
        method: 'POST',
        headers,
        body: payload.webhookBody,
        signal: AbortSignal.timeout(5000),
      });
    } else if (sub.channel === 'discord') {
      res = await fetch(sub.target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload.discordBody,
        signal: AbortSignal.timeout(5000),
      });
    } else if (sub.channel === 'slack') {
      res = await fetch(sub.target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload.slackBody,
        signal: AbortSignal.timeout(5000),
      });
    } else if (sub.channel === 'telegram') {
      if (!env.TELEGRAM_BOT_TOKEN) {
        await recordNotificationLog(env, {
          subscriptionId: sub.id,
          incidentId: event.incident_id,
          eventType: event.event,
          status: 'failed',
          error: 'TELEGRAM_BOT_TOKEN not configured',
        });
        return;
      }
      res = await fetch(
        `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: sub.target,
            text: payload.telegramHtml,
            parse_mode: 'HTML',
            disable_web_page_preview: true,
          }),
          signal: AbortSignal.timeout(5000),
        }
      );
    } else {
      // email via Resend
      if (!env.RESEND_API_KEY) {
        await recordNotificationLog(env, {
          subscriptionId: sub.id,
          incidentId: event.incident_id,
          eventType: event.event,
          status: 'failed',
          error: 'RESEND_API_KEY not configured',
        });
        return;
      }
      res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.RESEND_API_KEY}`,
        },
        body: JSON.stringify({
          from: env.ALERT_FROM_EMAIL ?? 'alerts@bettergov.ph',
          to: [sub.target],
          subject: payload.emailSubject,
          html: payload.emailHtml,
        }),
        signal: AbortSignal.timeout(5000),
      });
    }

    if (!res.ok) {
      await recordNotificationLog(env, {
        subscriptionId: sub.id,
        incidentId: event.incident_id,
        eventType: event.event,
        status: 'failed',
        error: `http_${res.status}`,
      });
      return;
    }

    await recordNotificationLog(env, {
      subscriptionId: sub.id,
      incidentId: event.incident_id,
      eventType: event.event,
      status: 'sent',
    });
  } catch (err) {
    await recordNotificationLog(env, {
      subscriptionId: sub.id,
      incidentId: event.incident_id,
      eventType: event.event,
      status: 'failed',
      error: err instanceof Error ? err.message : 'delivery_error',
    });
  }
}

export async function dispatchIncidentNotifications(
  events: IncidentTransitionEvent[],
  env: Env
): Promise<number> {
  if (events.length === 0) return 0;

  const subscriptions = await fetchActiveSubscriptions(env);
  if (subscriptions.length === 0) return 0;

  const siteUrl = (
    env.SITE_URL || 'https://bettergovph-status.workers.dev'
  ).replace(/\/+$/, '');

  let deliveries = 0;
  for (const event of events) {
    const monitor = getMonitorBySlug(event.monitor_slug);
    if (!monitor) continue;

    const matching = subscriptions.filter(sub =>
      matchesSubscriptionScope(sub, monitor)
    );
    if (matching.length === 0) continue;

    const payload = formatNotificationPayloads(event, monitor, siteUrl);
    await Promise.allSettled(
      matching.map(sub => {
        deliveries += 1;
        return deliverToSubscription(sub, event, payload, env);
      })
    );
  }

  return deliveries;
}
