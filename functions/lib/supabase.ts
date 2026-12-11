import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  CheckResult,
  CitizenReportSummary,
  Env,
  FreshnessResult,
  IncidentTransitionEvent,
  NotificationChannel,
  ReportCategory,
  SubscriptionScope,
} from '../types';

export interface SummaryDbPayload {
  states: Array<{
    monitor_slug: string;
    status: 'up' | 'degraded' | 'down';
    consecutive_fail: number;
    consecutive_ok: number;
    last_checked_at: string | null;
    last_http_status: number | null;
    last_response_ms: number | null;
    last_error: string | null;
    last_colo: string | null;
    open_incident_id: number | null;
    daily_only?: boolean;
    daily_only_reason?: 'probe_blocked' | 'unreachable_30d' | null;
  }>;
  u24: Array<{
    monitor_slug: string;
    total_24h: number;
    ok_24h: number;
    avg_ms_24h: number | null;
  }>;
  bars: Array<{
    monitor_slug: string;
    bars_90d: Array<{
      day: string;
      total: number;
      up: number;
      degraded: number;
      waf?: number;
      down: number;
      avgMs: number;
    }>;
  }>;
  hourly?: Array<{
    monitor_slug: string;
    hourly_24h: Array<{
      hour: string;
      total: number;
      up: number;
      degraded: number;
      waf?: number;
      down: number;
      avgMs: number;
    }>;
  }>;
  freshness?: Array<{
    monitor_slug: string;
    signal_source: string | null;
    content_updated_at: string | null;
    last_changed_at: string | null;
    last_checked_at: string | null;
    change_count_30d: number;
    change_count_90d: number;
    probe_error: string | null;
  }>;
  openIncidents: number;
}

export function getSupabase(env: Env): SupabaseClient {
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export interface DailyOnlyState {
  lastCheckedAt: string | null;
  reason: string | null;
}

export async function fetchDailyOnlyStates(
  env: Env
): Promise<Map<string, DailyOnlyState>> {
  const supabase = getSupabase(env);
  const { data, error } = await supabase.rpc('bgovph_get_check_cadence');
  if (error) {
    console.warn(`[scheduler] bgovph_get_check_cadence failed: ${error.message}`);
    return new Map();
  }
  const map = new Map<string, DailyOnlyState>();
  if (Array.isArray(data)) {
    for (const row of data as Array<{
      monitor_slug: string;
      daily_only: boolean;
      daily_only_reason: string | null;
      last_checked_at: string | null;
    }>) {
      if (row.daily_only && row.monitor_slug) {
        map.set(row.monitor_slug, {
          lastCheckedAt: row.last_checked_at ?? null,
          reason: row.daily_only_reason ?? null,
        });
      }
    }
  }
  return map;
}

export async function recordChecks(
  env: Env,
  results: CheckResult[]
): Promise<IncidentTransitionEvent[]> {
  if (results.length === 0) return [];
  const supabase = getSupabase(env);
  const { data, error } = await supabase.rpc('bgovph_record_checks', {
    p_results: results,
  });
  if (error) {
    throw new Error(`bgovph_record_checks failed: ${error.message}`);
  }
  return Array.isArray(data) ? (data as IncidentTransitionEvent[]) : [];
}

export async function pruneOldChecks(env: Env, days = 30): Promise<number> {
  const supabase = getSupabase(env);
  const { data, error } = await supabase.rpc('bgovph_prune_checks', {
    p_days: days,
  });
  if (error) {
    throw new Error(`bgovph_prune_checks failed: ${error.message}`);
  }
  return Number(data ?? 0);
}

export interface ScorecardsDbPayload {
  days: number;
  monitors: Array<{
    monitor_slug: string;
    daily_only?: boolean;
    daily_only_reason?: 'probe_blocked' | 'unreachable_30d' | null;
    total: number;
    up: number;
    degraded: number;
    waf: number;
    down: number;
    sum_ms: number;
    max_ms: number;
  }>;
  incidents: Array<{
    monitor_slug: string;
    incident_count: number;
    open_incidents: number;
    mttr_sec: number | null;
  }>;
}

export async function fetchScorecardsFromDb(
  env: Env,
  days: number
): Promise<ScorecardsDbPayload> {
  const supabase = getSupabase(env);
  const { data, error } = await supabase.rpc('bgovph_get_scorecards', {
    p_days: days,
  });
  if (error) {
    throw new Error(`bgovph_get_scorecards failed: ${error.message}`);
  }
  return data as ScorecardsDbPayload;
}

export interface DashboardDbPayload {
  days: number;
  monitors: Array<{
    monitor_slug: string;
    daily_only?: boolean;
    daily_only_reason?: 'probe_blocked' | 'unreachable_30d' | null;
    total: number;
    up: number;
    degraded: number;
    waf: number;
    down: number;
    sum_ms: number;
    max_ms: number;
  }>;
  daily: Array<{
    day: string;
    total: number;
    up: number;
    degraded: number;
    waf: number;
    down: number;
    avg_ms: number;
  }>;
  incidents: {
    totalIncidents: number;
    openIncidents: number;
    avgResolutionSec: number | null;
    byMonitor: Array<{ monitor_slug: string; count: number }>;
    topCauses: Array<{ cause: string; count: number }>;
  };
}

export async function pruneOldDailyStats(
  env: Env,
  days = 365
): Promise<number> {
  const supabase = getSupabase(env);
  const { data, error } = await supabase.rpc('bgovph_prune_daily_stats', {
    p_days: days,
  });
  if (error) {
    throw new Error(`bgovph_prune_daily_stats failed: ${error.message}`);
  }
  return Number(data ?? 0);
}

export async function fetchDashboardFromDb(
  env: Env,
  days: number,
  slugs?: string[]
): Promise<DashboardDbPayload> {
  const supabase = getSupabase(env);
  const params: { p_days: number; p_slugs?: string[] } = { p_days: days };
  if (slugs) params.p_slugs = slugs;
  const { data, error } = await supabase.rpc('bgovph_get_dashboard', params);
  if (error) {
    throw new Error(`bgovph_get_dashboard failed: ${error.message}`);
  }
  return (data ?? {
    days,
    monitors: [],
    daily: [],
    incidents: {
      totalIncidents: 0,
      openIncidents: 0,
      avgResolutionSec: null,
      byMonitor: [],
      topCauses: [],
    },
  }) as DashboardDbPayload;
}

export async function fetchSummaryFromDb(env: Env): Promise<SummaryDbPayload> {
  const supabase = getSupabase(env);
  const { data, error } = await supabase.rpc('bgovph_get_summary');
  if (error) {
    throw new Error(`bgovph_get_summary failed: ${error.message}`);
  }
  return (data ?? {
    states: [],
    u24: [],
    bars: [],
    openIncidents: 0,
  }) as SummaryDbPayload;
}

export async function fetchMonitorIncidents(
  env: Env,
  slug: string,
  limit = 20
) {
  const supabase = getSupabase(env);
  const { data, error } = await supabase
    .from('bgovph_incidents')
    .select('id, monitor_slug, started_at, resolved_at, cause')
    .eq('monitor_slug', slug)
    .order('started_at', { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function fetchAllIncidents(
  env: Env,
  status: 'open' | 'all',
  page = 1,
  pageSize = 25,
  slugs?: string[]
) {
  if (slugs && slugs.length === 0) {
    return { items: [], total: 0 };
  }
  const supabase = getSupabase(env);
  const from = (Math.max(1, page) - 1) * pageSize;
  const to = from + pageSize - 1;

  let query = supabase
    .from('bgovph_incidents')
    .select('id, monitor_slug, started_at, resolved_at, cause', {
      count: 'exact',
    })
    .order('started_at', { ascending: false })
    .range(from, to);

  if (status === 'open') {
    query = query.is('resolved_at', null);
  }
  if (slugs) {
    query = query.in('monitor_slug', slugs);
  }

  const { data, error, count } = await query;
  if (error) throw new Error(error.message);
  return { items: data ?? [], total: count ?? 0 };
}

export async function fetchMonitorHistory(
  env: Env,
  slug: string,
  range: '24h' | '7d' | '30d' | '90d'
) {
  const supabase = getSupabase(env);
  const now = Date.now();

  if (range === '90d') {
    const since = new Date(now - 90 * 86_400_000).toISOString().slice(0, 10);
    const { data, error } = await supabase
      .from('bgovph_daily_stats')
      .select('day, total, up, degraded, down, sum_ms')
      .eq('monitor_slug', slug)
      .gte('day', since)
      .order('day', { ascending: true });
    if (error) throw new Error(error.message);
    return {
      points: [],
      daily: (data ?? []).map(d => ({
        day: d.day,
        total: d.total,
        up: d.up,
        degraded: d.degraded,
        down: d.down,
        avgMs: d.total > 0 ? Math.round(Number(d.sum_ms) / d.total) : 0,
      })),
    };
  }

  const hours = range === '24h' ? 24 : range === '7d' ? 168 : 720;
  const sinceIso = new Date(now - hours * 3_600_000).toISOString();

  const { data, error } = await supabase
    .from('bgovph_checks')
    .select('checked_at, status, http_status, response_ms, error, colo')
    .eq('monitor_slug', slug)
    .gte('checked_at', sinceIso)
    .order('checked_at', { ascending: true })
    .limit(1000);

  if (error) throw new Error(error.message);

  const rows = data ?? [];
  // Downsample to at most 200 points for chart readability.
  const step = Math.max(1, Math.ceil(rows.length / 200));
  const points = rows.filter((_, i) => i % step === 0 || i === rows.length - 1);

  return { points, daily: [] };
}

export async function recordFreshness(
  env: Env,
  results: FreshnessResult[]
): Promise<void> {
  if (results.length === 0) return;
  const supabase = getSupabase(env);
  const { error } = await supabase.rpc('bgovph_record_freshness', {
    p_results: results,
  });
  if (error) {
    throw new Error(`bgovph_record_freshness failed: ${error.message}`);
  }
}

export async function pruneOldFreshnessEvents(
  env: Env,
  days = 180
): Promise<number> {
  const supabase = getSupabase(env);
  const { data, error } = await supabase.rpc('bgovph_prune_freshness_events', {
    p_days: days,
  });
  if (error) {
    throw new Error(`bgovph_prune_freshness_events failed: ${error.message}`);
  }
  return Number(data ?? 0);
}

export async function fetchMonitorFreshnessEvents(
  env: Env,
  slug: string,
  limit = 20
) {
  const supabase = getSupabase(env);
  const { data, error } = await supabase
    .from('bgovph_freshness_events')
    .select('id, monitor_slug, detected_at, signal_source, content_updated_at')
    .eq('monitor_slug', slug)
    .order('detected_at', { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return data ?? [];
}

export interface CitizenReportCountRow {
  monitor_slug: string;
  count_1h: number;
  count_24h: number;
}

export async function submitCitizenReport(
  env: Env,
  slug: string,
  category: ReportCategory,
  ipHash: string,
  cooldownMinutes = 15
): Promise<{ accepted: boolean; reason?: string }> {
  const supabase = getSupabase(env);
  const { data, error } = await supabase.rpc('bgovph_submit_citizen_report', {
    p_slug: slug,
    p_category: category,
    p_ip_hash: ipHash,
    p_cooldown_minutes: cooldownMinutes,
  });
  if (error) {
    throw new Error(`bgovph_submit_citizen_report failed: ${error.message}`);
  }
  return (data as { accepted: boolean; reason?: string }) ?? { accepted: false };
}

export async function fetchCitizenReportCounts(
  env: Env
): Promise<CitizenReportCountRow[]> {
  try {
    const supabase = getSupabase(env);
    const { data, error } = await supabase.rpc('bgovph_get_citizen_report_counts');
    if (error) {
      console.warn(
        `[citizen-reports] bgovph_get_citizen_report_counts failed: ${error.message}`
      );
      return [];
    }
    return Array.isArray(data) ? (data as CitizenReportCountRow[]) : [];
  } catch {
    return [];
  }
}

export async function fetchMonitorCitizenReports(
  env: Env,
  slug: string
): Promise<CitizenReportSummary> {
  try {
    const supabase = getSupabase(env);
    const { data, error } = await supabase.rpc(
      'bgovph_get_monitor_citizen_reports',
      { p_slug: slug }
    );
    if (error) {
      console.warn(
        `[citizen-reports] bgovph_get_monitor_citizen_reports failed: ${error.message}`
      );
      return { count1h: 0, count24h: 0, byCategory1h: {}, byCategory24h: {} };
    }
    const payload = (data ?? {}) as Partial<CitizenReportSummary>;
    return {
      count1h: Number(payload.count1h ?? 0),
      count24h: Number(payload.count24h ?? 0),
      byCategory1h: payload.byCategory1h ?? {},
      byCategory24h: payload.byCategory24h ?? {},
    };
  } catch {
    return { count1h: 0, count24h: 0, byCategory1h: {}, byCategory24h: {} };
  }
}

export async function pruneOldCitizenReports(
  env: Env,
  days = 30
): Promise<number> {
  const supabase = getSupabase(env);
  const { data, error } = await supabase.rpc('bgovph_prune_citizen_reports', {
    p_days: days,
  });
  if (error) {
    throw new Error(`bgovph_prune_citizen_reports failed: ${error.message}`);
  }
  return Number(data ?? 0);
}

export interface SubscriptionRow {
  id: string;
  channel: NotificationChannel;
  target: string;
  scope: SubscriptionScope;
  slugs: string[];
  secret: string | null;
  manage_token: string;
  verify_token: string | null;
  verified_at: string | null;
  active: boolean;
  created_at: string;
}

export async function createSubscription(
  env: Env,
  input: {
    channel: NotificationChannel;
    target: string;
    scope: SubscriptionScope;
    slugs: string[];
    secret: string | null;
    manageToken: string;
    verifyToken: string | null;
    verifiedAt: string | null;
  }
): Promise<SubscriptionRow> {
  const supabase = getSupabase(env);
  const { data, error } = await supabase
    .from('bgovph_subscriptions')
    .insert({
      channel: input.channel,
      target: input.target,
      scope: input.scope,
      slugs: input.slugs,
      secret: input.secret,
      manage_token: input.manageToken,
      verify_token: input.verifyToken,
      verified_at: input.verifiedAt,
      active: true,
    })
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  return data as SubscriptionRow;
}

export async function verifySubscriptionByToken(
  env: Env,
  verifyToken: string
): Promise<SubscriptionRow | null> {
  const supabase = getSupabase(env);
  const { data, error } = await supabase
    .from('bgovph_subscriptions')
    .update({
      verified_at: new Date().toISOString(),
      verify_token: null,
    })
    .eq('verify_token', verifyToken)
    .eq('active', true)
    .select('*')
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as SubscriptionRow | null) ?? null;
}

export async function deleteSubscriptionByToken(
  env: Env,
  manageToken: string
): Promise<boolean> {
  const supabase = getSupabase(env);
  const { data, error } = await supabase
    .from('bgovph_subscriptions')
    .delete()
    .eq('manage_token', manageToken)
    .select('id');
  if (error) throw new Error(error.message);
  return Array.isArray(data) && data.length > 0;
}

export async function fetchActiveSubscriptions(
  env: Env
): Promise<SubscriptionRow[]> {
  const supabase = getSupabase(env);
  const { data, error } = await supabase
    .from('bgovph_subscriptions')
    .select('*')
    .eq('active', true)
    .not('verified_at', 'is', null);
  if (error) throw new Error(error.message);
  return (data ?? []) as SubscriptionRow[];
}

export async function recordNotificationLog(
  env: Env,
  entry: {
    subscriptionId: string;
    incidentId: number;
    eventType: 'opened' | 'resolved';
    status: 'sent' | 'failed';
    error?: string | null;
  }
): Promise<boolean> {
  const supabase = getSupabase(env);
  const { error } = await supabase.from('bgovph_notification_log').insert({
    subscription_id: entry.subscriptionId,
    incident_id: entry.incidentId,
    event_type: entry.eventType,
    status: entry.status,
    error: entry.error ?? null,
  });
  if (error) {
    // 23505 = unique violation (already logged/sent for this incident + event)
    if (error.code === '23505') return false;
    console.warn(`[notify] log insert failed: ${error.message}`);
    return false;
  }
  return true;
}

export async function hasNotificationBeenSent(
  env: Env,
  subscriptionId: string,
  incidentId: number,
  eventType: 'opened' | 'resolved'
): Promise<boolean> {
  const supabase = getSupabase(env);
  const { data, error } = await supabase
    .from('bgovph_notification_log')
    .select('id')
    .eq('subscription_id', subscriptionId)
    .eq('incident_id', incidentId)
    .eq('event_type', eventType)
    .maybeSingle();
  if (error) return false;
  return Boolean(data);
}
