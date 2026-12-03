export type CheckStatus = 'up' | 'degraded' | 'down';
export type MonitorTier = 'critical' | 'standard';
export type MonitorSource = 'curated' | 'bettergov-websites' | 'openbayan';
export type MonitorScope = 'gov' | 'bettergov';
export type FreshnessStatus = 'fresh' | 'stale' | 'unknown';
export type ReportCategory =
  | 'login_broken'
  | 'form_payment_error'
  | 'very_slow'
  | 'down_for_me';
export type NotificationChannel =
  | 'webhook'
  | 'discord'
  | 'slack'
  | 'telegram'
  | 'email';
export type SubscriptionScope = 'all' | 'critical' | 'slugs';
export type FreshnessSignalSource =
  | 'api'
  | 'sitemap'
  | 'rss'
  | 'meta'
  | 'http_header'
  | 'content_hash';

export interface MonitorDefinition {
  slug: string;
  name: string;
  agency: string;
  department?: string | null;
  category: string;
  type: 'http';
  url: string;
  tier: MonitorTier;
  method?: 'GET' | 'HEAD';
  expectedStatus?: number[];
  timeoutMs?: number;
  degradedMs?: number;
  expectedKeyword?: string;
  forbiddenKeywords?: string[];
  source?: MonitorSource;
  enabled?: boolean;
  freshnessEnabled?: boolean;
}

export interface CategoryDefinition {
  slug: string;
  name: string;
  description: string;
}

export interface CheckContext {
  userAgent: string;
  colo: string | null;
}

export interface CheckResult {
  monitor_slug: string;
  checked_at: string;
  status: CheckStatus;
  http_status: number | null;
  response_ms: number;
  error: string | null;
  colo: string | null;
}

export interface FreshnessResult {
  monitor_slug: string;
  checked_at: string;
  signal_source: FreshnessSignalSource | null;
  content_updated_at: string | null;
  content_hash: string | null;
  etag: string | null;
  http_last_modified: string | null;
  probe_error: string | null;
}

export interface CitizenReportSummary {
  count1h: number;
  count24h: number;
  byCategory1h: Partial<Record<ReportCategory, number>>;
  byCategory24h: Partial<Record<ReportCategory, number>>;
}

export interface IncidentTransitionEvent {
  event: 'opened' | 'resolved';
  incident_id: number;
  monitor_slug: string;
  started_at: string;
  resolved_at: string | null;
  cause: string | null;
}

export interface BatchMessage {
  slugs: string[];
  kind?: 'uptime' | 'freshness' | 'notify';
  events?: IncidentTransitionEvent[];
}

export interface Env {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  USER_AGENT?: string;
  TRIGGER_SECRET?: string;
  FRESHNESS_STALE_DAYS?: string;
  /** Canonical public URL (e.g. https://status.example.ph). Empty = request origin. */
  SITE_URL?: string;
  TURNSTILE_SECRET_KEY?: string;
  REPORT_IP_SALT?: string;
  TELEGRAM_BOT_TOKEN?: string;
  RESEND_API_KEY?: string;
  ALERT_FROM_EMAIL?: string;
  CHECK_QUEUE?: Queue<BatchMessage>;
  API_RATE_LIMITER?: RateLimit;
}
