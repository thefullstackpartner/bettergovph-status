import type { Context } from 'hono';
import type { Env } from '../types';
import { parseMonitorScope } from '../lib/monitors';
import { getSummarySnapshot } from '../lib/snapshot';

export async function onSummaryRequest(c: Context<{ Bindings: Env }>) {
  const scope = parseMonitorScope(c.req.query('scope'));
  const snapshot = await getSummarySnapshot(c.env, scope);
  return c.json(snapshot, 200, {
    'Cache-Control': 'public, max-age=30, s-maxage=60',
  });
}
