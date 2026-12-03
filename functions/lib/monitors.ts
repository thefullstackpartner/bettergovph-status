import categoriesData from '../../src/data/categories.json';
import curatedMonitors from '../../src/data/monitors/curated.json';
import constitutionalSucs from '../../src/data/monitors/imported/constitutional-sucs.json';
import diplomatic from '../../src/data/monitors/imported/diplomatic.json';
import executive from '../../src/data/monitors/imported/executive.json';
import legislative from '../../src/data/monitors/imported/legislative.json';
import openbayanMonitors from '../../src/data/monitors/openbayan.json';
import type {
  CategoryDefinition,
  MonitorDefinition,
  MonitorScope,
  MonitorSource,
} from '../types';

export const categories: CategoryDefinition[] =
  categoriesData as CategoryDefinition[];

export const allMonitors: MonitorDefinition[] = [
  ...(curatedMonitors as MonitorDefinition[]),
  ...(constitutionalSucs as MonitorDefinition[]),
  ...(diplomatic as MonitorDefinition[]),
  ...(executive as MonitorDefinition[]),
  ...(legislative as MonitorDefinition[]),
  ...(openbayanMonitors as MonitorDefinition[]),
];

export const enabledMonitors: MonitorDefinition[] = allMonitors.filter(
  m => m.enabled !== false
);

const bySlugMap = new Map<string, MonitorDefinition>(
  allMonitors.map(m => [m.slug, m])
);

export function getMonitorBySlug(slug: string): MonitorDefinition | undefined {
  return bySlugMap.get(slug);
}

export function getMonitorScope(source?: MonitorSource | string): MonitorScope {
  return source === 'openbayan' ? 'bettergov' : 'gov';
}

export function parseMonitorScope(
  raw: string | undefined
): MonitorScope | 'all' {
  if (raw === 'gov' || raw === 'bettergov') return raw;
  return 'all';
}

export function getMonitorsByScope(
  scope: MonitorScope | 'all'
): MonitorDefinition[] {
  if (scope === 'all') return enabledMonitors;
  return enabledMonitors.filter(m => getMonitorScope(m.source) === scope);
}

export function getCategoriesByScope(
  scope: MonitorScope | 'all'
): CategoryDefinition[] {
  if (scope === 'all') return categories;
  const used = new Set(getMonitorsByScope(scope).map(m => m.category));
  return categories.filter(c => used.has(c.slug));
}
