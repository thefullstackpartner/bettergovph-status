import { describe, expect, it } from 'vitest';
import {
  BATCH_SIZE,
  chunkArray,
  isDailyCheckDue,
  selectDueMonitors,
} from '../lib/scheduler';
import type { DailyOnlyState } from '../lib/supabase';
import type { MonitorDefinition } from '../types';

const sample: MonitorDefinition[] = [
  {
    slug: 'crit-1',
    name: 'Critical',
    agency: 'Agency A',
    category: 'tax-revenue',
    type: 'http',
    url: 'https://a.gov.ph/',
    tier: 'critical',
  },
  {
    slug: 'std-1',
    name: 'Standard',
    agency: 'Agency B',
    category: 'executive',
    type: 'http',
    url: 'https://b.gov.ph/',
    tier: 'standard',
  },
];

describe('scheduler tiering and batching', () => {
  it('selects only critical monitors off the 30-minute mark', () => {
    const due = selectDueMonitors(sample, new Date('2026-11-24T00:10:00Z'));
    expect(due.map(m => m.slug)).toEqual(['crit-1']);
  });

  it('selects both critical and standard monitors on the 30-minute mark', () => {
    const due = selectDueMonitors(sample, new Date('2026-11-24T00:30:00Z'));
    expect(due.map(m => m.slug)).toEqual(['crit-1', 'std-1']);
  });

  it('chunks arrays into batches of at most BATCH_SIZE (16)', () => {
    const items = Array.from({ length: 85 }, (_, i) => i);
    const chunks = chunkArray(items, BATCH_SIZE);
    expect(chunks.map(c => c.length)).toEqual([16, 16, 16, 16, 16, 5]);
  });
});

describe('daily-only deferred monitor scheduling', () => {
  it('skips daily-only monitors checked less than 23.5 hours ago', () => {
    const now = new Date('2026-11-24T12:30:00Z');
    const dailyOnlyMap = new Map<string, DailyOnlyState>([
      [
        'crit-1',
        { lastCheckedAt: '2026-11-24T00:00:00Z', reason: 'probe_blocked' },
      ],
      [
        'std-1',
        { lastCheckedAt: '2026-11-23T15:00:00Z', reason: 'unreachable_30d' },
      ],
    ]);

    const due = selectDueMonitors(sample, now, undefined, dailyOnlyMap);
    expect(due).toEqual([]);
  });

  it('includes daily-only monitors once 23.5 hours have elapsed even off the 30-minute mark', () => {
    const now = new Date('2026-11-24T12:10:00Z');
    const dailyOnlyMap = new Map<string, DailyOnlyState>([
      [
        'std-1',
        { lastCheckedAt: '2026-11-23T12:30:00Z', reason: 'unreachable_30d' },
      ],
    ]);

    const due = selectDueMonitors(sample, now, undefined, dailyOnlyMap);
    expect(due.map(m => m.slug)).toEqual(['crit-1', 'std-1']);
  });

  it('treats missing or invalid lastCheckedAt as due immediately', () => {
    const now = new Date('2026-11-24T12:00:00Z');
    expect(isDailyCheckDue({ lastCheckedAt: null, reason: 'probe_blocked' }, now)).toBe(true);
    expect(isDailyCheckDue({ lastCheckedAt: 'invalid-date', reason: 'probe_blocked' }, now)).toBe(true);
  });

  it('allows tierFilter=all to include daily-only monitors for manual triggers', () => {
    const now = new Date('2026-11-24T12:10:00Z');
    const dailyOnlyMap = new Map<string, DailyOnlyState>([
      [
        'crit-1',
        { lastCheckedAt: '2026-11-24T12:00:00Z', reason: 'probe_blocked' },
      ],
    ]);

    const due = selectDueMonitors(sample, now, 'all', dailyOnlyMap);
    expect(due.map(m => m.slug)).toEqual(['crit-1', 'std-1']);
  });
});
