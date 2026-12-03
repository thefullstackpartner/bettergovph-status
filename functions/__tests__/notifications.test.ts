import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../index';
import { validateSubscriptionTarget } from '../api/subscriptions';
import {
  dispatchIncidentNotifications,
  formatNotificationPayloads,
  matchesSubscriptionScope,
  signWebhookPayload,
} from '../lib/notifications';
import * as supabase from '../lib/supabase';
import type {
  Env,
  IncidentTransitionEvent,
  MonitorDefinition,
} from '../types';

const baseEnv: Env = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
  SITE_URL: 'https://status.bettergov.ph',
};

const sampleMonitor: MonitorDefinition = {
  slug: 'govph',
  name: 'GOV.PH',
  agency: 'DICT',
  category: 'national-gov',
  type: 'http',
  url: 'https://www.gov.ph',
  tier: 'critical',
};

const openedEvent: IncidentTransitionEvent = {
  event: 'opened',
  incident_id: 42,
  monitor_slug: 'govph',
  started_at: '2026-12-04T01:00:00Z',
  resolved_at: null,
  cause: 'http_503',
};

describe('Incident notifications & subscriptions', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('formats webhook, discord, slack, telegram, and email payloads', () => {
    const payloads = formatNotificationPayloads(
      openedEvent,
      sampleMonitor,
      'https://status.bettergov.ph'
    );

    const webhook = JSON.parse(payloads.webhookBody) as {
      event: string;
      incidentId: number;
      monitor: { slug: string };
    };
    expect(webhook.event).toBe('incident.opened');
    expect(webhook.incidentId).toBe(42);
    expect(webhook.monitor.slug).toBe('govph');

    const discord = JSON.parse(payloads.discordBody) as {
      embeds: Array<{ title: string }>;
    };
    expect(discord.embeds[0].title).toContain('OUTAGE DETECTED: GOV.PH');

    const slack = JSON.parse(payloads.slackBody) as { text: string };
    expect(slack.text).toContain('[OUTAGE DETECTED] GOV.PH');

    expect(payloads.telegramHtml).toContain('<b>[OUTAGE DETECTED] GOV.PH</b>');
    expect(payloads.emailSubject).toContain('OUTAGE DETECTED: GOV.PH');
  });

  it('signs webhook payloads with HMAC-SHA256', async () => {
    const sig = await signWebhookPayload('{"hello":"world"}', 'my-secret');
    expect(sig).toMatch(/^sha256=[a-f0-9]{64}$/);
    const sig2 = await signWebhookPayload('{"hello":"world"}', 'my-secret');
    expect(sig).toBe(sig2);
  });

  it('matches subscription scopes accurately', () => {
    expect(
      matchesSubscriptionScope({ scope: 'all', slugs: [] }, sampleMonitor)
    ).toBe(true);
    expect(
      matchesSubscriptionScope({ scope: 'critical', slugs: [] }, sampleMonitor)
    ).toBe(true);
    expect(
      matchesSubscriptionScope(
        { scope: 'critical', slugs: [] },
        { slug: 'other', tier: 'standard' }
      )
    ).toBe(false);
    expect(
      matchesSubscriptionScope(
        { scope: 'slugs', slugs: ['govph'] },
        sampleMonitor
      )
    ).toBe(true);
    expect(
      matchesSubscriptionScope(
        { scope: 'slugs', slugs: ['bir'] },
        sampleMonitor
      )
    ).toBe(false);
  });

  it('skips duplicate notifications already recorded in log', async () => {
    vi.spyOn(supabase, 'fetchActiveSubscriptions').mockResolvedValue([
      {
        id: 'sub-1',
        channel: 'webhook',
        target: 'https://hooks.example.com/test',
        scope: 'all',
        slugs: [],
        secret: null,
        manage_token: 'tok',
        verify_token: null,
        verified_at: '2026-12-01T00:00:00Z',
        active: true,
        created_at: '2026-12-01T00:00:00Z',
      },
    ]);
    vi.spyOn(supabase, 'hasNotificationBeenSent').mockResolvedValue(true);
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    await dispatchIncidentNotifications([openedEvent], baseEnv);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('validates subscription targets and blocks private/non-HTTPS webhook URLs', () => {
    expect(
      validateSubscriptionTarget('webhook', 'http://example.com/hook')
    ).toContain('HTTPS');
    expect(
      validateSubscriptionTarget('webhook', 'https://127.0.0.1/hook')
    ).toContain('public hostname');
    expect(
      validateSubscriptionTarget('discord', 'https://evil.com/webhook')
    ).toContain('discord.com');
    expect(
      validateSubscriptionTarget(
        'discord',
        'https://discord.com/api/webhooks/123/abc'
      )
    ).toBeNull();
    expect(
      validateSubscriptionTarget('email', 'alerts@agency.gov.ph')
    ).toBeNull();
    expect(validateSubscriptionTarget('telegram', '-1001234567890')).toBeNull();
  });

  it('creates, verifies, and deletes subscriptions via API', async () => {
    vi.spyOn(supabase, 'createSubscription').mockResolvedValue({
      id: 'sub-uuid',
      channel: 'email',
      target: 'it@gov.ph',
      scope: 'critical',
      slugs: [],
      secret: null,
      manage_token: 'abcdef123456',
      verify_token: 'verify123',
      verified_at: null,
      active: true,
      created_at: '2026-12-04T01:00:00Z',
    });

    const createRes = await app.request(
      '/api/subscriptions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel: 'email',
          target: 'it@gov.ph',
          scope: 'critical',
        }),
      },
      baseEnv
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      ok: boolean;
      verified: boolean;
      manageToken: string;
    };
    expect(created.ok).toBe(true);
    expect(created.verified).toBe(false);
    expect(created.manageToken).toBe('abcdef123456');

    vi.spyOn(supabase, 'verifySubscriptionByToken').mockResolvedValue({
      id: 'sub-uuid',
      channel: 'email',
      target: 'it@gov.ph',
      scope: 'critical',
      slugs: [],
      secret: null,
      manage_token: 'abcdef123456',
      verify_token: null,
      verified_at: '2026-12-04T01:05:00Z',
      active: true,
      created_at: '2026-12-04T01:00:00Z',
    });

    const verifyRes = await app.request(
      '/api/subscriptions/verify?token=verify123',
      {},
      baseEnv
    );
    expect(verifyRes.status).toBe(200);

    vi.spyOn(supabase, 'deleteSubscriptionByToken').mockResolvedValue(true);
    const deleteRes = await app.request(
      '/api/subscriptions/abcdef123456',
      { method: 'DELETE' },
      baseEnv
    );
    expect(deleteRes.status).toBe(200);
  });
});
