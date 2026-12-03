import { useCallback, useEffect, useState } from 'react';
import { getSummary } from '../lib/api';
import type { MonitorScope, SummaryResponse } from '../types';

export function useSummary(pollMs = 60_000, scope: MonitorScope = 'gov') {
  const [data, setData] = useState<SummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const next = await getSummary(scope);
      setData(next);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load status');
    } finally {
      setLoading(false);
    }
  }, [scope]);

  useEffect(() => {
    void reload();
    const id = setInterval(() => void reload(), pollMs);
    return () => clearInterval(id);
  }, [reload, pollMs]);

  return { data, loading, error, reload };
}
