import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../index';
import { enabledMonitors } from '../lib/monitors';
import { hashClientIp } from '../lib/request-security';
import * as supabase from '../lib/supabase';
import type { Env } from '../types';

const validSlug = enabledMonitors[0].slug;

const baseEnv: Env = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
};

describe('Citizen issue reports', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('hashes client IPs with a daily bucket without exposing raw IP', async () => {
    const day1 = new Date('2026-12-04T01:00:00Z');
    const day2 = new Date('2026-12-05T01:00:00Z');

    const h1 = await hashClientIp('203.0.113.10', 'salt', day1);
    const h1Again = await hashClientIp('203.0.113.10', 'salt', day1);
    const hOtherIp = await hashClientIp('203.0.113.11', 'salt', day1);
    const hNextDay = await hashClientIp('203.0.113.10', 'salt', day2);

    expect(h1).toMatch(/^[a-f0-9]{64}$/);
    expect(h1).toBe(h1Again);
    expect(h1).not.toBe(hOtherIp);
    expect(h1).not.toBe(hNextDay);
    expect(h1).not.toContain('203.0.113.10');
  });

  it('returns 404 for unknown monitor slug', async () => {
    const res = await app.request(
      '/api/monitors/non-existent-slug-xyz/report',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: 'login_broken' }),
      },
      baseEnv
    );
    expect(res.status).toBe(404);
  });

  it('returns 400 for invalid report category', async () => {
    const res = await app.request(
      `/api/monitors/${validSlug}/report`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: 'not_a_valid_category' }),
      },
      baseEnv
    );
    expect(res.status).toBe(400);
  });

  it('records valid report and returns 201 with updated counts', async () => {
    const submitSpy = vi
      .spyOn(supabase, 'submitCitizenReport')
      .mockResolvedValue({ accepted: true });
    vi.spyOn(supabase, 'fetchMonitorCitizenReports').mockResolvedValue({
      count1h: 2,
      count24h: 5,
      byCategory1h: { login_broken: 2 },
      byCategory24h: { login_broken: 4, very_slow: 1 },
    });

    const res = await app.request(
      `/api/monitors/${validSlug}/report`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '203.0.113.42',
        },
        body: JSON.stringify({ category: 'login_broken' }),
      },
      baseEnv
    );

    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      ok: boolean;
      citizenReports: { count1h: number; count24h: number };
    };
    expect(body.ok).toBe(true);
    expect(body.citizenReports.count1h).toBe(2);
    expect(body.citizenReports.count24h).toBe(5);
    expect(submitSpy).toHaveBeenCalledOnce();
  });

  it('returns 429 when rate-limited by IP hash cooldown', async () => {
    vi.spyOn(supabase, 'submitCitizenReport').mockResolvedValue({
      accepted: false,
      reason: 'rate_limited',
    });

    const res = await app.request(
      `/api/monitors/${validSlug}/report`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '203.0.113.42',
        },
        body: JSON.stringify({ category: 'down_for_me' }),
      },
      baseEnv
    );

    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBe('900');
  });

  it('enforces Turnstile verification when TURNSTILE_SECRET_KEY is configured', async () => {
    const envWithTurnstile: Env = {
      ...baseEnv,
      TURNSTILE_SECRET_KEY: 'secret-turnstile',
    };

    const res = await app.request(
      `/api/monitors/${validSlug}/report`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: 'very_slow' }),
      },
      envWithTurnstile
    );

    expect(res.status).toBe(403);
  });
});
