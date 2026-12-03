import {
  useCallback,
  useEffect,
  useMemo,
  type FC,
  type ReactNode,
} from 'react';
import { useSearchParams } from 'react-router-dom';
import { ScopeContext } from '../hooks/useScope';
import type { MonitorScope } from '../types';

const STORAGE_KEY = 'bgovph_scope';

function parseScope(raw: string | null): MonitorScope | null {
  if (raw === 'gov' || raw === 'bettergov') return raw;
  return null;
}

export const ScopeProvider: FC<{ children: ReactNode }> = ({ children }) => {
  const [searchParams, setSearchParams] = useSearchParams();
  const urlScope = parseScope(searchParams.get('scope'));
  const storedScope =
    typeof window !== 'undefined'
      ? parseScope(window.localStorage.getItem(STORAGE_KEY))
      : null;

  const scope: MonitorScope = urlScope ?? storedScope ?? 'gov';

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, scope);
    } catch {
      // ignore storage errors
    }
  }, [scope]);

  const setScope = useCallback(
    (next: MonitorScope) => {
      try {
        window.localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // ignore storage errors
      }
      const params = new URLSearchParams(searchParams);
      if (next === 'gov') params.delete('scope');
      else params.set('scope', next);
      params.delete('page');
      params.delete('category');
      setSearchParams(params, { replace: true });
    },
    [searchParams, setSearchParams]
  );

  const scopedHref = useCallback(
    (href: string) => {
      if (scope === 'gov') return href;
      const [pathPart, hashPart] = href.split('#');
      const sep = pathPart.includes('?') ? '&' : '?';
      return `${pathPart}${sep}scope=${scope}${hashPart ? `#${hashPart}` : ''}`;
    },
    [scope]
  );

  const value = useMemo(
    () => ({ scope, setScope, scopedHref }),
    [scope, setScope, scopedHref]
  );

  return (
    <ScopeContext.Provider value={value}>{children}</ScopeContext.Provider>
  );
};
