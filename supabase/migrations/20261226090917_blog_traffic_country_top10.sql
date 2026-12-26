create function public.record_blog_page_view(
  p_visitor_id uuid,
  p_ip_address inet,
  p_country_code text,
  p_region_code text,
  p_country_limit integer
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  totals jsonb;
begin
  if p_visitor_id is null then
    raise exception 'A visitor identity is required' using errcode = '22004';
  end if;

  insert into public.blog_traffic_visitors as visitors (visitor_id)
  values (p_visitor_id)
  on conflict (visitor_id) do update
  set page_views = visitors.page_views + 1,
      last_seen = clock_timestamp();

  insert into public.blog_traffic_page_views(visitor_id, ip_address, country_code, region_code)
  values (p_visitor_id, p_ip_address, p_country_code, p_region_code);

  -- Count the detail table once. Unknown regions still contribute to country PV.
  with region_counts as (
    select country_code, region_code, count(*) as views
    from public.blog_traffic_page_views
    where country_code is not null
    group by country_code, region_code
  ), countries as (
    select country_code, sum(views) as views
    from region_counts
    group by country_code
    order by views desc, country_code
    limit least(10, greatest(1, p_country_limit))
  )
  select jsonb_build_object(
    'pageViews', coalesce(sum(page_views), 0),
    'visitors', count(*),
    'topCountries', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'countryCode', c.country_code,
        'pageViews', c.views,
        'topRegions', (
          select coalesce(jsonb_agg(
            jsonb_build_object('regionCode', r.region_code, 'pageViews', r.views)
            order by r.views desc, r.region_code
          ), '[]'::jsonb)
          from (
            select region_code, views
            from region_counts
            where country_code = c.country_code and region_code is not null
            order by views desc, region_code
            limit 5
          ) r
        )
      ) order by c.views desc, c.country_code), '[]'::jsonb)
      from countries c
    )
  ) into totals
  from public.blog_traffic_visitors;

  return totals;
end;
$$;

revoke all on function public.record_blog_page_view(uuid, inet, text, text, integer) from public, anon, authenticated, service_role;
grant execute on function public.record_blog_page_view(uuid, inet, text, text, integer) to service_role;

-- Older deployments reject arrays longer than five. Route their requests
-- through the same counter without writing a second visit.
create or replace function public.record_blog_page_view(
  p_visitor_id uuid,
  p_ip_address inet,
  p_country_code text,
  p_region_code text
)
returns jsonb
language sql
volatile
security invoker
set search_path = ''
as $$
  select public.record_blog_page_view(p_visitor_id, p_ip_address, p_country_code, p_region_code, 5);
$$;
