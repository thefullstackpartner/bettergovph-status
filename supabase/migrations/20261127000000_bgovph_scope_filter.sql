-- Optional slug-array filtering for bgovph_get_dashboard so scoped views
-- (government vs. BetterGov projects) get accurate daily trends and incident stats.
-- Every object uses the `bgovph_` prefix.

drop function if exists public.bgovph_get_dashboard(integer);

create or replace function public.bgovph_get_dashboard(
  p_days integer default 30,
  p_slugs text[] default null
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with bounds as (
    select
      least(greatest(coalesce(p_days, 30), 1), 365) as days,
      ((now() at time zone 'Asia/Manila')::date - (least(greatest(coalesce(p_days, 30), 1), 365) - 1)) as since_day,
      (now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 365))) as since_ts
  ),
  monitors as (
    select
      d.monitor_slug,
      sum(d.total)::bigint as total,
      sum(d.up)::bigint as up,
      sum(d.degraded)::bigint as degraded,
      sum(d.waf)::bigint as waf,
      sum(d.down)::bigint as down,
      sum(d.sum_ms)::bigint as sum_ms,
      max(d.max_ms)::integer as max_ms
    from public.bgovph_daily_stats d
    cross join bounds b
    where d.day >= b.since_day
      and (p_slugs is null or d.monitor_slug = any(p_slugs))
    group by d.monitor_slug
  ),
  daily as (
    select
      to_char(d.day, 'YYYY-MM-DD') as day,
      sum(d.total)::bigint as total,
      sum(d.up)::bigint as up,
      sum(d.degraded)::bigint as degraded,
      sum(d.waf)::bigint as waf,
      sum(d.down)::bigint as down,
      case
        when sum(d.total) > 0 then round(sum(d.sum_ms)::numeric / sum(d.total))::integer
        else 0
      end as avg_ms
    from public.bgovph_daily_stats d
    cross join bounds b
    where d.day >= b.since_day
      and (p_slugs is null or d.monitor_slug = any(p_slugs))
    group by d.day
    order by d.day asc
  ),
  window_incidents as (
    select
      i.monitor_slug,
      i.started_at,
      i.resolved_at,
      coalesce(nullif(trim(i.cause), ''), 'unknown') as cause
    from public.bgovph_incidents i
    cross join bounds b
    where i.started_at >= b.since_ts
      and (p_slugs is null or i.monitor_slug = any(p_slugs))
  ),
  incident_summary as (
    select
      count(*)::integer as total_incidents,
      count(*) filter (where resolved_at is null)::integer as open_incidents,
      round(
        avg(extract(epoch from (resolved_at - started_at)))
        filter (where resolved_at is not null and resolved_at >= started_at)
      )::integer as avg_resolution_sec
    from window_incidents
  ),
  incidents_by_monitor as (
    select
      monitor_slug,
      count(*)::integer as count
    from window_incidents
    group by monitor_slug
  ),
  top_causes as (
    select
      cause,
      count(*)::integer as count
    from window_incidents
    group by cause
    order by count(*) desc, cause asc
    limit 10
  )
  select jsonb_build_object(
    'days', (select days from bounds),
    'monitors', coalesce((select jsonb_agg(to_jsonb(monitors)) from monitors), '[]'::jsonb),
    'daily', coalesce((select jsonb_agg(to_jsonb(daily)) from daily), '[]'::jsonb),
    'incidents', jsonb_build_object(
      'totalIncidents', (select total_incidents from incident_summary),
      'openIncidents', (select open_incidents from incident_summary),
      'avgResolutionSec', (select avg_resolution_sec from incident_summary),
      'byMonitor', coalesce((select jsonb_agg(to_jsonb(incidents_by_monitor)) from incidents_by_monitor), '[]'::jsonb),
      'topCauses', coalesce((select jsonb_agg(to_jsonb(top_causes)) from top_causes), '[]'::jsonb)
    )
  );
$$;

revoke all on function public.bgovph_get_dashboard(integer, text[]) from public, anon, authenticated;
