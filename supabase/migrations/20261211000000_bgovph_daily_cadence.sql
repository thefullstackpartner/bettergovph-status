-- Dynamically mark monitors for once-daily checks when:
-- 1. Latest check is probe-blocked (status = 'degraded' and error = 'waf_403'), OR
-- 2. Past 30 days have >= 1 check and 0 successful (up + degraded) checks.

alter table public.bgovph_monitor_state
  add column if not exists daily_only boolean not null default false,
  add column if not exists daily_only_reason text null;

create index if not exists bgovph_monitor_state_daily_only_idx
  on public.bgovph_monitor_state (monitor_slug)
  where daily_only = true;

-- Backfill existing monitor states immediately on migration.
update public.bgovph_monitor_state s
set
  daily_only = case
    when s.status = 'degraded' and s.last_error = 'waf_403' then true
    when s.status = 'down' and exists (
      select 1
      from public.bgovph_daily_stats d
      where d.monitor_slug = s.monitor_slug
        and d.day >= ((now() at time zone 'Asia/Manila')::date - 29)
      having coalesce(sum(d.total), 0) > 0
         and coalesce(sum(d.up + d.degraded), 0) = 0
    ) then true
    else false
  end,
  daily_only_reason = case
    when s.status = 'degraded' and s.last_error = 'waf_403' then 'probe_blocked'
    when s.status = 'down' and exists (
      select 1
      from public.bgovph_daily_stats d
      where d.monitor_slug = s.monitor_slug
        and d.day >= ((now() at time zone 'Asia/Manila')::date - 29)
      having coalesce(sum(d.total), 0) > 0
         and coalesce(sum(d.up + d.degraded), 0) = 0
    ) then 'unreachable_30d'
    else null
  end;

-- Update bgovph_record_checks to maintain daily_only & daily_only_reason
-- while preserving incident transition events.
drop function if exists public.bgovph_record_checks(jsonb);

create or replace function public.bgovph_record_checks(p_results jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  rec record;
  v_prev public.bgovph_monitor_state%rowtype;
  v_has_prev boolean;
  v_fail integer;
  v_ok integer;
  v_incident_id bigint;
  v_resolved_incident_id bigint;
  v_incident_started_at timestamptz;
  v_incident_cause text;
  v_day date;
  v_events jsonb := '[]'::jsonb;
  v_daily_only boolean;
  v_daily_reason text;
  v_total_30d bigint;
  v_success_30d bigint;
begin
  if p_results is null or jsonb_typeof(p_results) <> 'array' then
    return '[]'::jsonb;
  end if;

  for rec in
    select
      x.monitor_slug,
      coalesce(x.checked_at, now()) as checked_at,
      x.status::public.bgovph_check_status as status,
      x.http_status,
      x.response_ms,
      x.error,
      x.colo
    from jsonb_to_recordset(p_results) as x(
      monitor_slug text,
      checked_at timestamptz,
      status text,
      http_status smallint,
      response_ms integer,
      error text,
      colo text
    )
    where x.monitor_slug is not null
    order by coalesce(x.checked_at, now()) asc
  loop
    insert into public.bgovph_checks (
      monitor_slug, checked_at, status, http_status, response_ms, error, colo
    ) values (
      rec.monitor_slug, rec.checked_at, rec.status, rec.http_status, rec.response_ms, rec.error, rec.colo
    );

    v_day := (rec.checked_at at time zone 'Asia/Manila')::date;

    insert into public.bgovph_daily_stats (
      monitor_slug, day, total, up, degraded, waf, down, sum_ms, max_ms
    ) values (
      rec.monitor_slug,
      v_day,
      1,
      case when rec.status = 'up' then 1 else 0 end,
      case when rec.status = 'degraded' and coalesce(rec.error, '') <> 'waf_403' then 1 else 0 end,
      case when rec.status = 'degraded' and rec.error = 'waf_403' then 1 else 0 end,
      case when rec.status = 'down' then 1 else 0 end,
      coalesce(rec.response_ms, 0),
      coalesce(rec.response_ms, 0)
    )
    on conflict (monitor_slug, day) do update set
      total = bgovph_daily_stats.total + 1,
      up = bgovph_daily_stats.up + excluded.up,
      degraded = bgovph_daily_stats.degraded + excluded.degraded,
      waf = bgovph_daily_stats.waf + excluded.waf,
      down = bgovph_daily_stats.down + excluded.down,
      sum_ms = bgovph_daily_stats.sum_ms + excluded.sum_ms,
      max_ms = greatest(bgovph_daily_stats.max_ms, excluded.max_ms);

    select * into v_prev
    from public.bgovph_monitor_state
    where monitor_slug = rec.monitor_slug
    for update;

    v_has_prev := found;

    if not v_has_prev then
      v_fail := case when rec.status = 'down' then 1 else 0 end;
      v_ok := case when rec.status <> 'down' then 1 else 0 end;
      v_incident_id := null;
    else
      v_incident_id := v_prev.open_incident_id;
      if rec.status = 'down' then
        v_fail := v_prev.consecutive_fail + 1;
        v_ok := 0;
        if v_fail >= 2 and v_incident_id is null then
          v_incident_cause := coalesce(
            rec.error,
            case when rec.http_status is not null then 'http_' || rec.http_status::text else 'down' end
          );
          insert into public.bgovph_incidents (monitor_slug, started_at, cause)
          values (rec.monitor_slug, rec.checked_at, v_incident_cause)
          returning id into v_incident_id;

          v_events := v_events || jsonb_build_array(
            jsonb_build_object(
              'event', 'opened',
              'incident_id', v_incident_id,
              'monitor_slug', rec.monitor_slug,
              'started_at', rec.checked_at,
              'resolved_at', null,
              'cause', v_incident_cause
            )
          );
        end if;
      else
        v_ok := v_prev.consecutive_ok + 1;
        v_fail := 0;
        if v_ok >= 2 and v_incident_id is not null then
          v_resolved_incident_id := v_incident_id;
          update public.bgovph_incidents
          set resolved_at = rec.checked_at
          where id = v_resolved_incident_id and resolved_at is null
          returning started_at, cause into v_incident_started_at, v_incident_cause;

          if found then
            v_events := v_events || jsonb_build_array(
              jsonb_build_object(
                'event', 'resolved',
                'incident_id', v_resolved_incident_id,
                'monitor_slug', rec.monitor_slug,
                'started_at', v_incident_started_at,
                'resolved_at', rec.checked_at,
                'cause', v_incident_cause
              )
            );
          end if;
          v_incident_id := null;
        end if;
      end if;
    end if;

    -- Evaluate dynamic once-daily check marking.
    if rec.status = 'degraded' and rec.error = 'waf_403' then
      v_daily_only := true;
      v_daily_reason := 'probe_blocked';
    elsif rec.status = 'up' or (rec.status = 'degraded' and coalesce(rec.error, '') <> 'waf_403') then
      v_daily_only := false;
      v_daily_reason := null;
    else
      select
        coalesce(sum(total), 0),
        coalesce(sum(up + degraded), 0)
      into v_total_30d, v_success_30d
      from public.bgovph_daily_stats
      where monitor_slug = rec.monitor_slug
        and day >= ((rec.checked_at at time zone 'Asia/Manila')::date - 29);

      if v_total_30d > 0 and v_success_30d = 0 then
        v_daily_only := true;
        v_daily_reason := 'unreachable_30d';
      else
        v_daily_only := false;
        v_daily_reason := null;
      end if;
    end if;

    insert into public.bgovph_monitor_state (
      monitor_slug, status, consecutive_fail, consecutive_ok,
      last_checked_at, last_http_status, last_response_ms, last_error, last_colo,
      open_incident_id, daily_only, daily_only_reason
    ) values (
      rec.monitor_slug, rec.status, v_fail, v_ok,
      rec.checked_at, rec.http_status, rec.response_ms, rec.error, rec.colo,
      v_incident_id, v_daily_only, v_daily_reason
    )
    on conflict (monitor_slug) do update set
      status = excluded.status,
      consecutive_fail = excluded.consecutive_fail,
      consecutive_ok = excluded.consecutive_ok,
      last_checked_at = excluded.last_checked_at,
      last_http_status = excluded.last_http_status,
      last_response_ms = excluded.last_response_ms,
      last_error = excluded.last_error,
      last_colo = excluded.last_colo,
      open_incident_id = excluded.open_incident_id,
      daily_only = excluded.daily_only,
      daily_only_reason = excluded.daily_only_reason;
  end loop;

  return v_events;
end;
$$;

-- Lightweight RPC for the cron scheduler to know which monitors are deferred to once-daily checks.
create or replace function public.bgovph_get_check_cadence()
returns table (
  monitor_slug text,
  daily_only boolean,
  daily_only_reason text,
  last_checked_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    monitor_slug,
    daily_only,
    daily_only_reason,
    last_checked_at
  from public.bgovph_monitor_state
  where daily_only = true;
$$;

-- Include daily_only and daily_only_reason in bgovph_get_summary().
create or replace function public.bgovph_get_summary()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with states as (
    select
      monitor_slug, status::text, consecutive_fail, consecutive_ok,
      last_checked_at, last_http_status, last_response_ms, last_error, last_colo,
      open_incident_id, daily_only, daily_only_reason
    from public.bgovph_monitor_state
  ),
  u24 as (
    select
      monitor_slug,
      count(*)::int as total_24h,
      count(*) filter (where status <> 'down')::int as ok_24h,
      round(avg(response_ms))::int as avg_ms_24h
    from public.bgovph_checks
    where checked_at >= now() - interval '24 hours'
    group by monitor_slug
  ),
  bars as (
    select
      monitor_slug,
      jsonb_agg(
        jsonb_build_object(
          'day', to_char(day, 'YYYY-MM-DD'),
          'total', total,
          'up', up,
          'degraded', degraded,
          'waf', waf,
          'down', down,
          'avgMs', case when total > 0 then round(sum_ms::numeric / total)::int else 0 end
        )
        order by day asc
      ) as bars_90d
    from public.bgovph_daily_stats
    where day >= ((now() at time zone 'Asia/Manila')::date - 89)
    group by monitor_slug
  ),
  hourly as (
    select
      monitor_slug,
      jsonb_agg(
        jsonb_build_object(
          'hour', to_char(hour_bucket at time zone 'UTC', 'YYYY-MM-DD"T"HH24":00:00Z"'),
          'total', total,
          'up', up,
          'degraded', degraded,
          'waf', waf,
          'down', down,
          'avgMs', avg_ms
        )
        order by hour_bucket asc
      ) as hourly_24h
    from (
      select
        monitor_slug,
        date_trunc('hour', checked_at) as hour_bucket,
        count(*)::int as total,
        count(*) filter (where status = 'up')::int as up,
        count(*) filter (where status = 'degraded' and coalesce(error, '') <> 'waf_403')::int as degraded,
        count(*) filter (where status = 'degraded' and error = 'waf_403')::int as waf,
        count(*) filter (where status = 'down')::int as down,
        coalesce(round(avg(response_ms))::int, 0) as avg_ms
      from public.bgovph_checks
      where checked_at >= date_trunc('hour', now() - interval '23 hours')
      group by monitor_slug, date_trunc('hour', checked_at)
    ) h
    group by monitor_slug
  ),
  freshness as (
    select
      monitor_slug,
      signal_source,
      content_updated_at,
      last_changed_at,
      last_checked_at,
      change_count_30d,
      change_count_90d,
      probe_error
    from public.bgovph_freshness_state
  )
  select jsonb_build_object(
    'states', coalesce((select jsonb_agg(to_jsonb(states)) from states), '[]'::jsonb),
    'u24', coalesce((select jsonb_agg(to_jsonb(u24)) from u24), '[]'::jsonb),
    'bars', coalesce((select jsonb_agg(to_jsonb(bars)) from bars), '[]'::jsonb),
    'hourly', coalesce((select jsonb_agg(to_jsonb(hourly)) from hourly), '[]'::jsonb),
    'freshness', coalesce((select jsonb_agg(to_jsonb(freshness)) from freshness), '[]'::jsonb),
    'openIncidents', (select count(*)::int from public.bgovph_incidents where resolved_at is null)
  );
$$;

revoke all on function public.bgovph_record_checks(jsonb) from public, anon, authenticated;
revoke all on function public.bgovph_get_check_cadence() from public, anon, authenticated;
revoke all on function public.bgovph_get_summary() from public, anon, authenticated;

-- Exclude asleep (daily_only = true) monitors from dashboard daily trends and incident aggregates,
-- while returning daily_only & daily_only_reason per monitor so the API can surface asleep counts.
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
      coalesce(s.daily_only, false) as daily_only,
      s.daily_only_reason,
      sum(d.total)::bigint as total,
      sum(d.up)::bigint as up,
      sum(d.degraded)::bigint as degraded,
      sum(d.waf)::bigint as waf,
      sum(d.down)::bigint as down,
      sum(d.sum_ms)::bigint as sum_ms,
      max(d.max_ms)::integer as max_ms
    from public.bgovph_daily_stats d
    left join public.bgovph_monitor_state s on s.monitor_slug = d.monitor_slug
    cross join bounds b
    where d.day >= b.since_day
      and (p_slugs is null or d.monitor_slug = any(p_slugs))
    group by d.monitor_slug, s.daily_only, s.daily_only_reason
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
    left join public.bgovph_monitor_state s on s.monitor_slug = d.monitor_slug
    cross join bounds b
    where d.day >= b.since_day
      and coalesce(s.daily_only, false) = false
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
    left join public.bgovph_monitor_state s on s.monitor_slug = i.monitor_slug
    cross join bounds b
    where i.started_at >= b.since_ts
      and coalesce(s.daily_only, false) = false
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

-- Include daily_only & daily_only_reason in bgovph_get_scorecards so asleep monitors
-- can be excluded from category/network scorecard aggregates.
create or replace function public.bgovph_get_scorecards(p_days integer default 30)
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
  monitor_stats as (
    select
      d.monitor_slug,
      coalesce(s.daily_only, false) as daily_only,
      s.daily_only_reason,
      sum(d.total)::bigint as total,
      sum(d.up)::bigint as up,
      sum(d.degraded)::bigint as degraded,
      sum(d.waf)::bigint as waf,
      sum(d.down)::bigint as down,
      sum(d.sum_ms)::bigint as sum_ms,
      max(d.max_ms)::integer as max_ms
    from public.bgovph_daily_stats d
    left join public.bgovph_monitor_state s on s.monitor_slug = d.monitor_slug
    cross join bounds b
    where d.day >= b.since_day
    group by d.monitor_slug, s.daily_only, s.daily_only_reason
  ),
  incident_stats as (
    select
      i.monitor_slug,
      count(*)::integer as incident_count,
      count(*) filter (where i.resolved_at is null)::integer as open_incidents,
      round(
        avg(extract(epoch from (i.resolved_at - i.started_at)))
        filter (where i.resolved_at is not null and i.resolved_at >= i.started_at)
      )::integer as mttr_sec
    from public.bgovph_incidents i
    cross join bounds b
    where i.started_at >= b.since_ts
    group by i.monitor_slug
  )
  select jsonb_build_object(
    'days', (select days from bounds),
    'monitors', coalesce((select jsonb_agg(to_jsonb(monitor_stats)) from monitor_stats), '[]'::jsonb),
    'incidents', coalesce((select jsonb_agg(to_jsonb(incident_stats)) from incident_stats), '[]'::jsonb)
  );
$$;

revoke all on function public.bgovph_get_dashboard(integer, text[]) from public, anon, authenticated;
revoke all on function public.bgovph_get_scorecards(integer) from public, anon, authenticated;
