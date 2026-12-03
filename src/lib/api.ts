import type {
  CitizenReportSummary,
  CreateSubscriptionPayload,
  CreateSubscriptionResponse,
  DashboardRange,
  DashboardResponse,
  DashboardTierFilter,
  MonitorDetailResponse,
  MonitorHistoryResponse,
  MonitorScope,
  ReportCategory,
  ScorecardsResponse,
  SummaryResponse,
} from '../types';

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    throw new Error(`Request failed (${res.status}) for ${url}`);
  }
  return (await res.json()) as T;
}

export function getSummary(scope: MonitorScope = 'gov'): Promise<SummaryResponse> {
  return fetchJson<SummaryResponse>(
    `/api/summary?scope=${encodeURIComponent(scope)}`
  );
}

export function getMonitorDetail(slug: string): Promise<MonitorDetailResponse> {
  return fetchJson<MonitorDetailResponse>(
    `/api/monitors/${encodeURIComponent(slug)}`
  );
}

export function getMonitorHistory(
  slug: string,
  range: '24h' | '7d' | '30d' | '90d'
): Promise<MonitorHistoryResponse> {
  return fetchJson<MonitorHistoryResponse>(
    `/api/monitors/${encodeURIComponent(slug)}/history?range=${range}`
  );
}

export function getIncidents(
  status: 'open' | 'all',
  page = 1,
  scope: MonitorScope = 'gov'
) {
  return fetchJson<{
    items: Array<{
      id: number;
      monitor_slug: string;
      monitor_name: string;
      agency: string;
      started_at: string;
      resolved_at: string | null;
      cause: string | null;
    }>;
    total: number;
    page: number;
    pageSize: number;
  }>(
    `/api/incidents?status=${status}&page=${page}&scope=${encodeURIComponent(scope)}`
  );
}

export function getDashboard(
  range: DashboardRange,
  tier: DashboardTierFilter,
  scope: MonitorScope = 'gov'
): Promise<DashboardResponse> {
  return fetchJson<DashboardResponse>(
    `/api/dashboard?range=${encodeURIComponent(range)}&tier=${encodeURIComponent(tier)}&scope=${encodeURIComponent(scope)}`
  );
}

export function getScorecards(
  period: DashboardRange,
  tier: DashboardTierFilter,
  scope: MonitorScope = 'gov'
): Promise<ScorecardsResponse> {
  return fetchJson<ScorecardsResponse>(
    `/api/scorecards?period=${encodeURIComponent(period)}&tier=${encodeURIComponent(tier)}&scope=${encodeURIComponent(scope)}`
  );
}

export async function submitCitizenReport(
  slug: string,
  category: ReportCategory,
  turnstileToken?: string
): Promise<{ ok: boolean; citizenReports: CitizenReportSummary }> {
  const res = await fetch(
    `/api/monitors/${encodeURIComponent(slug)}/report`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category, turnstileToken }),
    }
  );
  const data = (await res.json()) as {
    ok?: boolean;
    citizenReports?: CitizenReportSummary;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error ?? `Request failed (${res.status})`);
  }
  return {
    ok: Boolean(data.ok),
    citizenReports: data.citizenReports ?? {
      count1h: 0,
      count24h: 0,
      byCategory1h: {},
      byCategory24h: {},
    },
  };
}

export async function createSubscription(
  payload: CreateSubscriptionPayload
): Promise<CreateSubscriptionResponse> {
  const res = await fetch('/api/subscriptions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as CreateSubscriptionResponse & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error ?? `Request failed (${res.status})`);
  }
  return data;
}

export async function deleteSubscription(
  token: string
): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/subscriptions/${encodeURIComponent(token)}`, {
    method: 'DELETE',
  });
  const data = (await res.json()) as { ok?: boolean; error?: string };
  if (!res.ok) {
    throw new Error(data.error ?? `Request failed (${res.status})`);
  }
  return { ok: Boolean(data.ok) };
}
