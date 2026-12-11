import {
  type AppContext,
  REPO_URL,
  SITE_NAME,
  getSiteUrl,
  siteStats,
} from './site';

type Schema = Record<string, unknown>;

const ref = (name: string): Schema => ({
  $ref: `#/components/schemas/${name}`,
});
const respRef = (name: string): Schema => ({
  $ref: `#/components/responses/${name}`,
});
const nullable = (type: string, extra: Schema = {}): Schema => ({
  type: [type, 'null'],
  ...extra,
});

const slugParam = {
  name: 'slug',
  in: 'path',
  required: true,
  description:
    'Stable monitor id, e.g. `bir-orus`. Full list in /llms-full.txt or GET /api/monitors?view=lite.',
  schema: { type: 'string', pattern: '^[a-z0-9-]+$' },
};

const scopeParam = {
  name: 'scope',
  in: 'query',
  description:
    'Filter monitors by ecosystem: `gov` (Philippine government websites), `bettergov` (BetterGov.ph / OpenBayan projects), or `all` (default).',
  schema: { type: 'string', enum: ['all', 'gov', 'bettergov'], default: 'all' },
};

const statusEnum = ['up', 'degraded', 'down', 'unknown'];

const bar = (timeField: 'day' | 'hour'): Schema => ({
  type: 'object',
  required: [timeField, 'total', 'up', 'degraded', 'down', 'avgMs'],
  properties: {
    [timeField]: {
      type: 'string',
      description:
        timeField === 'day'
          ? 'Calendar day (YYYY-MM-DD, Asia/Manila)'
          : 'Hour bucket start (ISO-8601)',
    },
    total: { type: 'integer' },
    up: { type: 'integer' },
    degraded: { type: 'integer', description: 'Includes WAF-blocked checks' },
    waf: { type: 'integer', description: 'Checks blocked by a WAF (HTTP 403)' },
    down: { type: 'integer' },
    avgMs: { type: 'integer' },
  },
});

const monitorLiteProperties: Record<string, Schema> = {
  slug: { type: 'string' },
  name: { type: 'string' },
  agency: { type: 'string' },
  department: nullable('string'),
  category: { type: 'string', description: 'Category slug' },
  url: { type: 'string', format: 'uri' },
  tier: {
    type: 'string',
    enum: ['critical', 'standard'],
    description: 'critical = checked every 5 min, standard = every 15 min',
  },
  source: { type: 'string', enum: ['curated', 'bettergov-websites'] },
  status: {
    type: 'string',
    enum: statusEnum,
    description:
      'Latest check result. `degraded` with lastError `waf_403` means the probe was blocked by a firewall (the site may still work in a browser).',
  },
  lastCheckedAt: nullable('string', { format: 'date-time' }),
  lastHttpStatus: nullable('integer'),
  lastResponseMs: nullable('integer'),
  lastError: nullable('string', {
    description:
      'Cause code: not_found, unexpected_status, http_<code>, maintenance, keyword_missing, timeout, dns, tls, connect, invalid_http_header, waf_403',
  }),
  lastColo: nullable('string', {
    description: 'Cloudflare data center IATA code',
  }),
  uptime24h: nullable('number', {
    description: '% of non-down checks in the last 24h',
  }),
  avgMs24h: nullable('number'),
  checkCadence: {
    type: 'string',
    enum: ['normal', 'daily'],
    description:
      'normal = standard tier interval; daily = Asleep monitor (checked once daily due to probe_blocked or unreachable_30d)',
  },
  dailyReason: nullable('string', {
    enum: ['probe_blocked', 'unreachable_30d'],
    description: 'Reason the monitor is marked Asleep (once-daily checks), if any',
  }),
  freshness: ref('MonitorFreshness'),
};

export function buildOpenApiSpec(site: string): Schema {
  const s = siteStats();
  return {
    openapi: '3.1.0',
    info: {
      title: `${SITE_NAME} API`,
      version: '1.0.0',
      summary:
        'Uptime, latency and content freshness of Philippine government websites.',
      description: `Public, read-only API of ${SITE_NAME}: a volunteer-run monitor of ${s.total} Philippine government websites (${s.critical} critical portals checked every 5 minutes, ${s.standard} others every 15 minutes). No authentication. Rate limit 120 requests/minute/IP; responses are edge-cached ~60 s. Timestamps are ISO-8601 UTC; daily rollups use Asia/Manila days. For LLM-friendly text see ${site}/llms.txt and the \`.md\` endpoints.`,
      contact: { name: SITE_NAME, url: REPO_URL },
      license: { name: 'See repository', url: REPO_URL },
    },
    externalDocs: {
      description: 'LLM index (llms.txt)',
      url: `${site}/llms.txt`,
    },
    servers: [{ url: site }],
    tags: [
      { name: 'status', description: 'Current status' },
      { name: 'monitors', description: 'Individual monitored services' },
      { name: 'incidents', description: 'Outage incidents' },
      { name: 'analytics', description: 'Aggregated performance' },
      {
        name: 'markdown',
        description: 'Token-friendly Markdown renderings for LLMs',
      },
    ],
    paths: {
      '/api/monitors': {
        get: {
          operationId: 'listMonitors',
          tags: ['monitors'],
          summary:
            'List and search monitored services with their current status',
          description:
            'Returns every enabled monitor with its latest status. Use `view=lite` to omit the large per-monitor bar arrays, and filters to narrow results. Best starting point for questions like "is PhilHealth down?" (q=philhealth) or "what is down right now?" (status=down).',
          parameters: [
            {
              name: 'view',
              in: 'query',
              description:
                '`lite` omits bars90d and hourly24h (recommended for agents).',
              schema: {
                type: 'string',
                enum: ['full', 'lite'],
                default: 'full',
              },
            },
            {
              name: 'status',
              in: 'query',
              description: 'Comma-separated statuses, e.g. `down,degraded`.',
              schema: { type: 'string', example: 'down,degraded' },
            },
            {
              name: 'category',
              in: 'query',
              description: 'Category slug, e.g. `health`, `tax-revenue`.',
              schema: { type: 'string' },
            },
            {
              name: 'tier',
              in: 'query',
              schema: { type: 'string', enum: ['critical', 'standard'] },
            },
            {
              name: 'cadence',
              in: 'query',
              description: 'Filter by check cadence (`normal` or `daily` for Asleep monitors).',
              schema: { type: 'string', enum: ['normal', 'daily'] },
            },
            {
              name: 'q',
              in: 'query',
              description:
                'Case-insensitive text search over name, agency, department, slug and URL.',
              schema: { type: 'string', maxLength: 100 },
            },
            scopeParam,
          ],
          responses: {
            '200': {
              description: 'Monitors',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    required: ['generatedAt', 'count', 'monitors'],
                    properties: {
                      generatedAt: { type: 'string', format: 'date-time' },
                      count: { type: 'integer' },
                      monitors: {
                        type: 'array',
                        items: {
                          oneOf: [ref('MonitorSummary'), ref('MonitorLite')],
                        },
                      },
                    },
                  },
                },
              },
            },
            '429': respRef('TooManyRequests'),
          },
        },
      },
      '/api/monitors/{slug}': {
        get: {
          operationId: 'getMonitor',
          tags: ['monitors'],
          summary:
            'Get one monitor with recent incidents and content-freshness events',
          parameters: [slugParam],
          responses: {
            '200': {
              description: 'Monitor detail',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      monitor: ref('MonitorSummary'),
                      incidents: { type: 'array', items: ref('Incident') },
                      freshnessEvents: {
                        type: 'array',
                        items: ref('FreshnessEvent'),
                      },
                      freshnessStaleDays: { type: 'integer' },
                    },
                  },
                },
              },
            },
            '404': respRef('NotFound'),
          },
        },
      },
      '/api/monitors/{slug}/history': {
        get: {
          operationId: 'getMonitorHistory',
          tags: ['monitors'],
          summary: 'Check history for one monitor',
          description:
            '`24h`, `7d`, `30d` return raw check points (downsampled to ≤200). `90d` returns daily rollups.',
          parameters: [
            slugParam,
            {
              name: 'range',
              in: 'query',
              schema: {
                type: 'string',
                enum: ['24h', '7d', '30d', '90d'],
                default: '24h',
              },
            },
          ],
          responses: {
            '200': {
              description: 'History',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      slug: { type: 'string' },
                      range: { type: 'string' },
                      points: { type: 'array', items: ref('CheckPoint') },
                      daily: { type: 'array', items: ref('DailyBar') },
                    },
                  },
                },
              },
            },
            '404': respRef('NotFound'),
          },
        },
      },
      '/api/incidents': {
        get: {
          operationId: 'listIncidents',
          tags: ['incidents'],
          summary: 'List outage incidents (newest first, 25 per page)',
          parameters: [
            {
              name: 'status',
              in: 'query',
              schema: { type: 'string', enum: ['all', 'open'], default: 'all' },
            },
            {
              name: 'page',
              in: 'query',
              schema: { type: 'integer', minimum: 1, default: 1 },
            },
            scopeParam,
          ],
          responses: {
            '200': {
              description: 'Incidents',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      items: { type: 'array', items: ref('Incident') },
                      total: { type: 'integer' },
                      page: { type: 'integer' },
                      pageSize: { type: 'integer' },
                    },
                  },
                },
              },
            },
          },
        },
      },
      '/api/summary': {
        get: {
          operationId: 'getSummary',
          tags: ['status'],
          summary: 'Full status snapshot (large)',
          description:
            'Overall counts, categories and every monitor including 90-day and 24-hour bars. Several hundred KB; prefer /api/monitors?view=lite or /status.md.',
          parameters: [scopeParam],
          responses: {
            '200': {
              description: 'Snapshot',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      generatedAt: { type: 'string', format: 'date-time' },
                      freshnessStaleDays: { type: 'integer' },
                      counts: ref('Counts'),
                      categories: { type: 'array', items: ref('Category') },
                      monitors: { type: 'array', items: ref('MonitorSummary') },
                    },
                  },
                },
              },
            },
          },
        },
      },
      '/api/dashboard': {
        get: {
          operationId: 'getDashboard',
          tags: ['analytics'],
          summary:
            'Aggregated availability KPIs, trends, category performance and leaderboards',
          parameters: [
            {
              name: 'range',
              in: 'query',
              schema: {
                type: 'string',
                enum: ['7d', '30d', '90d', '1y'],
                default: '30d',
              },
            },
            {
              name: 'tier',
              in: 'query',
              schema: {
                type: 'string',
                enum: ['all', 'critical', 'standard'],
                default: 'all',
              },
            },
            scopeParam,
          ],
          responses: {
            '200': {
              description: 'Dashboard analytics',
              content: { 'application/json': { schema: { type: 'object' } } },
            },
          },
        },
      },
      '/api/scorecards': {
        get: {
          operationId: 'getScorecards',
          tags: ['analytics'],
          summary:
            'Agency and portal reliability scorecards (JSON or CSV export)',
          parameters: [
            {
              name: 'period',
              in: 'query',
              schema: {
                type: 'string',
                enum: ['7d', '30d', '90d', '1y'],
                default: '30d',
              },
            },
            {
              name: 'tier',
              in: 'query',
              schema: {
                type: 'string',
                enum: ['all', 'critical', 'standard'],
                default: 'all',
              },
            },
            {
              name: 'format',
              in: 'query',
              schema: {
                type: 'string',
                enum: ['json', 'csv'],
                default: 'json',
              },
            },
            scopeParam,
          ],
          responses: {
            '200': {
              description: 'Reliability scorecards as JSON or CSV',
              content: {
                'application/json': { schema: { type: 'object' } },
                'text/csv': { schema: { type: 'string' } },
              },
            },
          },
        },
      },
      '/status.md': {
        get: {
          operationId: 'getStatusMarkdown',
          tags: ['markdown', 'status'],
          summary: 'Live overall status as Markdown',
          description:
            'Headline counts plus every down / slow / WAF-blocked monitor and open incidents. Compact; ideal for LLM context.',
          responses: { '200': respRef('Markdown') },
        },
      },
      '/api/monitors/{slug}.md': {
        get: {
          operationId: 'getMonitorMarkdown',
          tags: ['markdown', 'monitors'],
          summary:
            'One monitor as Markdown (status, 14-day history, incidents, freshness)',
          parameters: [slugParam],
          responses: { '200': respRef('Markdown'), '404': respRef('Markdown') },
        },
      },
      '/api/incidents.md': {
        get: {
          operationId: 'getIncidentsMarkdown',
          tags: ['markdown', 'incidents'],
          summary: 'Incidents as Markdown',
          parameters: [
            {
              name: 'status',
              in: 'query',
              schema: { type: 'string', enum: ['all', 'open'], default: 'all' },
            },
            {
              name: 'page',
              in: 'query',
              schema: { type: 'integer', minimum: 1, default: 1 },
            },
            scopeParam,
          ],
          responses: { '200': respRef('Markdown') },
        },
      },
      '/api/status.md': {
        get: {
          operationId: 'getStatusMarkdownApi',
          tags: ['markdown', 'status'],
          summary: 'Alias of /status.md',
          responses: { '200': respRef('Markdown') },
        },
      },
      '/incidents.rss': {
        get: {
          operationId: 'getIncidentsRss',
          tags: ['incidents'],
          summary: 'Recent outage incidents as an RSS 2.0 feed',
          parameters: [
            {
              name: 'status',
              in: 'query',
              schema: { type: 'string', enum: ['all', 'open'], default: 'all' },
            },
          ],
          responses: { '200': respRef('RssFeed') },
        },
      },
      '/api/monitors/{slug}/feed.xml': {
        get: {
          operationId: 'getMonitorRssFeed',
          tags: ['monitors', 'incidents'],
          summary: 'Outage incidents for one monitor as an RSS 2.0 feed',
          parameters: [slugParam],
          responses: {
            '200': respRef('RssFeed'),
            '404': { description: 'Monitor not found' },
          },
        },
      },
      '/api/monitors/{slug}/report': {
        post: {
          operationId: 'submitCitizenReport',
          tags: ['monitors'],
          summary: 'Submit an anonymous citizen issue report for a monitor',
          parameters: [slugParam],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['category'],
                  properties: {
                    category: {
                      type: 'string',
                      enum: [
                        'login_broken',
                        'form_payment_error',
                        'very_slow',
                        'down_for_me',
                      ],
                    },
                    turnstileToken: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: {
            '201': { description: 'Report accepted' },
            '400': { description: 'Invalid request' },
            '404': { description: 'Monitor not found' },
            '429': respRef('TooManyRequests'),
          },
        },
      },
      '/api/subscriptions': {
        post: {
          operationId: 'createSubscription',
          tags: ['incidents'],
          summary: 'Subscribe to incident notifications',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['channel', 'target', 'scope'],
                  properties: {
                    channel: {
                      type: 'string',
                      enum: ['webhook', 'discord', 'slack', 'telegram', 'email'],
                    },
                    target: { type: 'string' },
                    scope: {
                      type: 'string',
                      enum: ['all', 'critical', 'slugs'],
                    },
                    slugs: { type: 'array', items: { type: 'string' } },
                    secret: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: {
            '201': { description: 'Subscription created' },
            '400': { description: 'Validation error' },
          },
        },
      },
      '/api/subscriptions/verify': {
        get: {
          operationId: 'verifySubscription',
          tags: ['incidents'],
          summary: 'Verify an email incident alert subscription',
          parameters: [
            {
              name: 'token',
              in: 'query',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Subscription verified' },
            '400': { description: 'Missing token' },
            '404': { description: 'Invalid or expired token' },
          },
        },
      },
      '/api/subscriptions/{token}': {
        delete: {
          operationId: 'deleteSubscription',
          tags: ['incidents'],
          summary: 'Unsubscribe using a manage token',
          parameters: [
            {
              name: 'token',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Unsubscribed' },
            '404': { description: 'Subscription not found' },
          },
        },
      },
    },
    components: {
      responses: {
        Markdown: {
          description: 'Markdown document',
          content: { 'text/markdown': { schema: { type: 'string' } } },
        },
        RssFeed: {
          description: 'RSS 2.0 XML feed',
          content: { 'application/rss+xml': { schema: { type: 'string' } } },
        },
        NotFound: {
          description: 'Not found',
          content: { 'application/json': { schema: ref('Error') } },
        },
        TooManyRequests: {
          description:
            'Rate limit exceeded (120/min/IP). Retry after the `Retry-After` header.',
          content: { 'application/json': { schema: ref('Error') } },
        },
      },
      schemas: {
        Error: {
          type: 'object',
          required: ['error'],
          properties: { error: { type: 'string' } },
        },
        Category: {
          type: 'object',
          required: ['slug', 'name', 'description'],
          properties: {
            slug: { type: 'string' },
            name: { type: 'string' },
            description: { type: 'string' },
          },
        },
        Counts: {
          type: 'object',
          properties: {
            total: { type: 'integer' },
            up: { type: 'integer' },
            degraded: { type: 'integer' },
            down: { type: 'integer' },
            unknown: { type: 'integer' },
            openIncidents: { type: 'integer' },
            freshnessMonitored: { type: 'integer' },
            fresh: { type: 'integer' },
            stale: { type: 'integer' },
          },
        },
        MonitorFreshness: {
          type: 'object',
          description: 'Content freshness (only meaningful when enabled=true).',
          properties: {
            enabled: { type: 'boolean' },
            status: { type: 'string', enum: ['fresh', 'stale', 'unknown'] },
            signalSource: nullable('string', {
              description:
                'api, sitemap, rss, meta, http_header or content_hash',
            }),
            contentUpdatedAt: nullable('string', { format: 'date-time' }),
            lastChangedAt: nullable('string', { format: 'date-time' }),
            lastCheckedAt: nullable('string', { format: 'date-time' }),
            changeCount30d: { type: 'integer' },
            changeCount90d: { type: 'integer' },
            probeError: nullable('string'),
          },
        },
        MonitorLite: {
          type: 'object',
          required: [
            'slug',
            'name',
            'agency',
            'category',
            'url',
            'tier',
            'status',
          ],
          properties: monitorLiteProperties,
        },
        MonitorSummary: {
          type: 'object',
          required: [
            'slug',
            'name',
            'agency',
            'category',
            'url',
            'tier',
            'status',
            'bars90d',
          ],
          properties: {
            ...monitorLiteProperties,
            bars90d: { type: 'array', items: ref('DailyBar') },
            hourly24h: { type: 'array', items: ref('HourlyBar') },
          },
        },
        DailyBar: bar('day'),
        HourlyBar: bar('hour'),
        CheckPoint: {
          type: 'object',
          properties: {
            checked_at: { type: 'string', format: 'date-time' },
            status: { type: 'string', enum: ['up', 'degraded', 'down'] },
            http_status: nullable('integer'),
            response_ms: nullable('integer'),
            error: nullable('string'),
            colo: nullable('string'),
          },
        },
        Incident: {
          type: 'object',
          properties: {
            id: { type: 'integer' },
            monitor_slug: { type: 'string' },
            monitor_name: { type: 'string' },
            agency: { type: 'string' },
            started_at: { type: 'string', format: 'date-time' },
            resolved_at: nullable('string', {
              format: 'date-time',
              description: 'null = ongoing',
            }),
            cause: nullable('string'),
          },
        },
        FreshnessEvent: {
          type: 'object',
          properties: {
            id: { type: 'integer' },
            monitor_slug: { type: 'string' },
            detected_at: { type: 'string', format: 'date-time' },
            signal_source: { type: 'string' },
            content_updated_at: nullable('string', { format: 'date-time' }),
          },
        },
      },
    },
  };
}

export function onOpenApiRequest(c: AppContext) {
  return c.json(buildOpenApiSpec(getSiteUrl(c)), 200, {
    'Cache-Control': 'public, max-age=3600, s-maxage=3600',
  });
}
