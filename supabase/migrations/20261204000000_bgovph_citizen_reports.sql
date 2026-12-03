-- Phase 2.1: Crowdsourced Citizen Issue Reports ("Is it broken for you?")

create type public.bgovph_report_category as enum (
  'login_broken',
  'form_payment_error',
  'very_slow',
  'down_for_me'
);

create table if not exists public.bgovph_citizen_reports (
  id bigserial primary key,
  monitor_slug text not null,
  category public.bgovph_report_category not null,
  ip_hash text not null,
  created_at timestamptz not null default now()
);

create index if not exists bgovph_citizen_reports_slug_created_idx
  on public.bgovph_citizen_reports (monitor_slug, created_at desc);

create index if not exists bgovph_citizen_reports_ratelimit_idx
  on public.bgovph_citizen_reports (ip_hash, monitor_slug, created_at desc);

alter table public.bgovph_citizen_reports enable row level security;

create or replace function public.bgovph_submit_citizen_report(
  p_slug text,
  p_category text,
  p_ip_hash text,
  p_cooldown_minutes integer default 15
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_recent_exists boolean;
  v_category public.bgovph_report_category;
begin
  if p_slug is null or length(trim(p_slug)) = 0 then
    return jsonb_build_object('accepted', false, 'reason', 'invalid_slug');
  end if;

  if p_ip_hash is null or length(trim(p_ip_hash)) = 0 then
    return jsonb_build_object('accepted', false, 'reason', 'invalid_client');
  end if;

  begin
    v_category := p_category::public.bgovph_report_category;
  exception when invalid_text_representation then
    return jsonb_build_object('accepted', false, 'reason', 'invalid_category');
  end;

  select exists (
    select 1
    from public.bgovph_citizen_reports
    where monitor_slug = p_slug
      and ip_hash = p_ip_hash
      and created_at >= now() - make_interval(mins => greatest(1, p_cooldown_minutes))
  ) into v_recent_exists;

  if v_recent_exists then
    return jsonb_build_object('accepted', false, 'reason', 'rate_limited');
  end if;

  insert into public.bgovph_citizen_reports (monitor_slug, category, ip_hash)
  values (p_slug, v_category, p_ip_hash);

  return jsonb_build_object('accepted', true);
end;
$$;

create or replace function public.bgovph_get_citizen_report_counts()
returns table (
  monitor_slug text,
  count_1h integer,
  count_24h integer
)
language sql
stable
security definer
set search_path = public
as $$
  select
    monitor_slug,
    count(*) filter (where created_at >= now() - interval '1 hour')::int as count_1h,
    count(*)::int as count_24h
  from public.bgovph_citizen_reports
  where created_at >= now() - interval '24 hours'
  group by monitor_slug;
$$;

create or replace function public.bgovph_get_monitor_citizen_reports(p_slug text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with recent as (
    select category::text as category, created_at
    from public.bgovph_citizen_reports
    where monitor_slug = p_slug
      and created_at >= now() - interval '24 hours'
  ),
  cat_24h as (
    select category, count(*)::int as cnt
    from recent
    group by category
  ),
  cat_1h as (
    select category, count(*)::int as cnt
    from recent
    where created_at >= now() - interval '1 hour'
    group by category
  )
  select jsonb_build_object(
    'count1h', (select count(*)::int from recent where created_at >= now() - interval '1 hour'),
    'count24h', (select count(*)::int from recent),
    'byCategory1h', coalesce((select jsonb_object_agg(category, cnt) from cat_1h), '{}'::jsonb),
    'byCategory24h', coalesce((select jsonb_object_agg(category, cnt) from cat_24h), '{}'::jsonb)
  );
$$;

create or replace function public.bgovph_prune_citizen_reports(p_days integer default 30)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted integer;
begin
  delete from public.bgovph_citizen_reports
  where created_at < now() - make_interval(days => greatest(1, p_days));
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.bgovph_submit_citizen_report(text, text, text, integer) from public, anon, authenticated;
revoke all on function public.bgovph_get_citizen_report_counts() from public, anon, authenticated;
revoke all on function public.bgovph_get_monitor_citizen_reports(text) from public, anon, authenticated;
revoke all on function public.bgovph_prune_citizen_reports(integer) from public, anon, authenticated;
