import { runners } from '../checks';
import { runFreshnessCheck } from '../checks/freshness';
import type {
  CheckResult,
  Env,
  FreshnessResult,
  MonitorDefinition,
} from '../types';
import { enabledMonitors, getMonitorBySlug } from './monitors';
import { getActiveMaintenanceForSlug } from './maintenance';
import { dispatchIncidentNotifications } from './notifications';
import {
  fetchDailyOnlyStates,
  recordChecks,
  recordFreshness,
  type DailyOnlyState,
} from './supabase';

export const BATCH_SIZE = 16;
export const FRESHNESS_BATCH_SIZE = 8;
export const MAX_QUEUE_SEND_BATCH = 100;
/** 23.5 hours so 10-minute cron ticks do not drift forward each day. */
export const DAILY_CHECK_INTERVAL_MS = 23.5 * 60 * 60 * 1000;

export function isDailyCheckDue(
  state: DailyOnlyState,
  now = new Date()
): boolean {
  if (!state.lastCheckedAt) return true;
  const lastMs = Date.parse(state.lastCheckedAt);
  if (!Number.isFinite(lastMs)) return true;
  return now.getTime() - lastMs >= DAILY_CHECK_INTERVAL_MS;
}

export function selectDueMonitors(
  monitors: MonitorDefinition[],
  now = new Date(),
  tierFilter?: 'critical' | 'standard' | 'all',
  dailyOnlyMap?: Map<string, DailyOnlyState>
): MonitorDefinition[] {
  const minute = now.getUTCMinutes();
  const includeStandard = minute % 30 === 0;

  return monitors.filter(m => {
    const dailyState = dailyOnlyMap?.get(m.slug);
    if (dailyState) {
      if (tierFilter === 'all') return true;
      if (tierFilter === 'critical' || tierFilter === 'standard') {
        return m.tier === tierFilter && isDailyCheckDue(dailyState, now);
      }
      return isDailyCheckDue(dailyState, now);
    }

    if (tierFilter === 'all') return true;
    if (tierFilter === 'critical' || tierFilter === 'standard') {
      return m.tier === tierFilter;
    }
    return m.tier === 'critical' || includeStandard;
  });
}

export function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export async function processBatch(
  slugs: string[],
  env: Env,
  colo: string | null = null
): Promise<CheckResult[]> {
  const userAgent =
    env.USER_AGENT ??
    'bettergovph-status/1.0 (+https://bettergovph-status.workers.dev/about)';

  const monitors = slugs
    .map(slug => getMonitorBySlug(slug))
    .filter((m): m is MonitorDefinition => m !== undefined);

  const settled = await Promise.allSettled(
    monitors.map(m => runners[m.type](m, { userAgent, colo }))
  );

  const now = new Date();
  const results: CheckResult[] = settled.map((res, idx) => {
    const base: CheckResult =
      res.status === 'fulfilled'
        ? res.value
        : {
            monitor_slug: monitors[idx].slug,
            checked_at: now.toISOString(),
            status: 'down',
            http_status: null,
            response_ms: 0,
            error: 'connect',
            colo,
          };

    if (
      base.status !== 'up' &&
      getActiveMaintenanceForSlug(base.monitor_slug, now)
    ) {
      return {
        ...base,
        status: 'degraded',
        error: 'maintenance_scheduled',
      };
    }
    return base;
  });

  const events = await recordChecks(env, results);
  if (events.length > 0) {
    if (env.CHECK_QUEUE) {
      await env.CHECK_QUEUE.send({ slugs: [], kind: 'notify', events });
    } else {
      await dispatchIncidentNotifications(events, env);
    }
  }
  return results;
}

export async function runCycle(
  env: Env,
  options: {
    tier?: 'critical' | 'standard' | 'all';
    limit?: number;
    offset?: number;
  } = {}
): Promise<{
  mode: 'queue' | 'inline';
  scheduledCount: number;
  totalDue: number;
  batches: number;
}> {
  const dailyOnlyMap = await fetchDailyOnlyStates(env);
  const allDue = selectDueMonitors(
    enabledMonitors,
    new Date(),
    options.tier,
    dailyOnlyMap
  );
  const offset = Math.max(0, options.offset ?? 0);
  let due = offset > 0 ? allDue.slice(offset) : allDue;
  if (options.limit && options.limit > 0) {
    due = due.slice(0, options.limit);
  }

  const batches = chunkArray(
    due.map(m => m.slug),
    BATCH_SIZE
  );

  if (env.CHECK_QUEUE) {
    const messages = batches.map(slugs => ({ body: { slugs } }));
    for (const group of chunkArray(messages, MAX_QUEUE_SEND_BATCH)) {
      await env.CHECK_QUEUE.sendBatch(group);
    }
    return {
      mode: 'queue',
      scheduledCount: due.length,
      totalDue: allDue.length,
      batches: batches.length,
    };
  }

  // Inline fallback for local dev or when CHECK_QUEUE is not bound.
  // Cap at 1 batch (16 monitors) to stay under the free 50-subrequest limit.
  const firstBatch = batches[0] ?? [];
  if (firstBatch.length > 0) {
    await processBatch(firstBatch, env);
  }
  return {
    mode: 'inline',
    scheduledCount: firstBatch.length,
    totalDue: allDue.length,
    batches: firstBatch.length > 0 ? 1 : 0,
  };
}

export async function processFreshnessBatch(
  slugs: string[],
  env: Env,
  colo: string | null = null
): Promise<FreshnessResult[]> {
  const userAgent =
    env.USER_AGENT ??
    'bettergovph-status/1.0 (+https://bettergovph-status.workers.dev/about)';

  const monitors = slugs
    .map(slug => getMonitorBySlug(slug))
    .filter((m): m is MonitorDefinition => m !== undefined && Boolean(m.freshnessEnabled));

  const settled = await Promise.allSettled(
    monitors.map(m => runFreshnessCheck(m, { userAgent, colo }))
  );

  const results: FreshnessResult[] = settled.map((res, idx) => {
    if (res.status === 'fulfilled') return res.value;
    return {
      monitor_slug: monitors[idx].slug,
      checked_at: new Date().toISOString(),
      signal_source: null,
      content_updated_at: null,
      content_hash: null,
      etag: null,
      http_last_modified: null,
      probe_error: 'connect',
    };
  });

  await recordFreshness(env, results);
  return results;
}

export async function runFreshnessCycle(
  env: Env,
  options: { limit?: number; offset?: number } = {}
): Promise<{
  mode: 'queue' | 'inline';
  scheduledCount: number;
  totalDue: number;
  batches: number;
}> {
  const allDue = enabledMonitors.filter(m => Boolean(m.freshnessEnabled));
  const offset = Math.max(0, options.offset ?? 0);
  let due = offset > 0 ? allDue.slice(offset) : allDue;
  if (options.limit && options.limit > 0) {
    due = due.slice(0, options.limit);
  }

  const batches = chunkArray(
    due.map(m => m.slug),
    FRESHNESS_BATCH_SIZE
  );

  if (env.CHECK_QUEUE) {
    const messages = batches.map(slugs => ({
      body: { slugs, kind: 'freshness' as const },
    }));
    for (const group of chunkArray(messages, MAX_QUEUE_SEND_BATCH)) {
      await env.CHECK_QUEUE.sendBatch(group);
    }
    return {
      mode: 'queue',
      scheduledCount: due.length,
      totalDue: allDue.length,
      batches: batches.length,
    };
  }

  const firstBatch = batches[0] ?? [];
  if (firstBatch.length > 0) {
    await processFreshnessBatch(firstBatch, env);
  }
  return {
    mode: 'inline',
    scheduledCount: firstBatch.length,
    totalDue: allDue.length,
    batches: firstBatch.length > 0 ? 1 : 0,
  };
}
