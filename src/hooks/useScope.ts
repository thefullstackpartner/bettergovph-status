import { createContext, useContext } from 'react';
import type { MonitorScope } from '../types';

export interface ScopeContextValue {
  scope: MonitorScope;
  setScope: (next: MonitorScope) => void;
  scopedHref: (href: string) => string;
}

export const ScopeContext = createContext<ScopeContextValue>({
  scope: 'gov',
  setScope: () => {},
  scopedHref: href => href,
});

export function useScope(): ScopeContextValue {
  return useContext(ScopeContext);
}
