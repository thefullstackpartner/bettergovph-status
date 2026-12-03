-- Phase 2.2: Webhook, Telegram, Discord, Slack & Email Incident Notifications

create type public.bgovph_notification_channel as enum (
  'webhook',
  'discord',
  'slack',
  'telegram',
  'email'
);

create type public.bgovph_subscription_scope as enum (
  'all',
  'critical',
  'slugs'
);

create table if not exists public.bgovph_subscriptions (
  id uuid primary key default gen_random_uuid(),
  channel public.bgovph_notification_channel not null,
  target text not null,
  scope public.bgovph_subscription_scope not null default 'all',
  slugs text[] not null default '{}',
  secret text null,
  manage_token text not null unique,
  verify_token text null unique,
  verified_at timestamptz null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists bgovph_subscriptions_active_idx
  on public.bgovph_subscriptions (active, verified_at)
  where active = true and verified_at is not null;

create table if not exists public.bgovph_notification_log (
  id bigserial primary key,
  subscription_id uuid not null references public.bgovph_subscriptions(id) on delete cascade,
  incident_id bigint not null,
  event_type text not null,
  status text not null,
  error text null,
  sent_at timestamptz not null default now()
);

create unique index if not exists bgovph_notification_log_dedup_idx
  on public.bgovph_notification_log (subscription_id, incident_id, event_type);

alter table public.bgovph_subscriptions enable row level security;
alter table public.bgovph_notification_log enable row level security;

-- Update bgovph_record_checks to return incident transition events (opened / resolved)
-- so the Worker can dispatch notifications without extra polling queries.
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

    insert into public.bgovph_monitor_state (
      monitor_slug, status, consecutive_fail, consecutive_ok,
      last_checked_at, last_http_status, last_response_ms, last_error, last_colo,
      open_incident_id
    ) values (
      rec.monitor_slug, rec.status, v_fail, v_ok,
      rec.checked_at, rec.http_status, rec.response_ms, rec.error, rec.colo,
      v_incident_id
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
      open_incident_id = excluded.open_incident_id;
  end loop;

  return v_events;
end;
$$;

revoke all on function public.bgovph_record_checks(jsonb) from public, anon, authenticated;
