-- Isolated database only. The fixtures and all calls are rolled back.
begin;
truncate public.blog_traffic_page_views, public.blog_traffic_visitors;

do $$
declare
  rpc regprocedure := 'public.record_blog_page_view(uuid,inet,text,text)'::regprocedure;
begin
  if (select prosecdef from pg_proc where oid = rpc)
    or has_function_privilege('anon', rpc, 'execute')
    or has_function_privilege('authenticated', rpc, 'execute')
    or not has_function_privilege('service_role', rpc, 'execute')
    or has_table_privilege('service_role', 'public.blog_traffic_page_views', 'update') then
    raise exception 'Regional counts must preserve the restricted server-side permissions';
  end if;
end;
$$;

set local role service_role;

do $$
declare
  visitor uuid := gen_random_uuid();
  totals jsonb;
  code text;
begin
  totals := public.record_blog_page_view(visitor, null, null, null);
  if totals->'topCountries' is distinct from '[]'::jsonb then
    raise exception 'Unknown countries must count only towards totals';
  end if;
  foreach code in array array['NY','CA','TX','WA','OR','AZ','WA',null] loop
    perform public.record_blog_page_view(visitor, '192.0.2.10', 'US', code);
  end loop;
  foreach code in array array['GB','CA','DE','FR'] loop
    perform public.record_blog_page_view(visitor, null, code, null);
  end loop;
  perform public.record_blog_page_view(visitor, '2001:db8::1', 'JP', '01');
  perform public.record_blog_page_view(visitor, '2001:db8::2', 'JP', '13');
  totals := public.record_blog_page_view(visitor, null, 'CA', 'ON');
  if totals is distinct from '{
    "pageViews":16,"visitors":1,"topCountries":[
      {"countryCode":"US","pageViews":8,"topRegions":[
        {"regionCode":"WA","pageViews":2},
        {"regionCode":"AZ","pageViews":1},
        {"regionCode":"CA","pageViews":1},
        {"regionCode":"NY","pageViews":1},
        {"regionCode":"OR","pageViews":1}]},
      {"countryCode":"CA","pageViews":2,"topRegions":[{"regionCode":"ON","pageViews":1}]},
      {"countryCode":"JP","pageViews":2,"topRegions":[{"regionCode":"01","pageViews":1},{"regionCode":"13","pageViews":1}]},
      {"countryCode":"DE","pageViews":1,"topRegions":[]},
      {"countryCode":"FR","pageViews":1,"topRegions":[]}
    ]}'::jsonb then
    raise exception 'Rankings must return only the known top five at each level with deterministic ties: %', totals;
  end if;

  begin
    perform public.record_blog_page_view(visitor, null, null, 'CA');
    raise exception 'Missing country accepted a region';
  exception when check_violation then null;
  end;
  begin
    perform public.record_blog_page_view(visitor, null, 'US', 'US-CA');
    raise exception 'Invalid region accepted';
  exception when check_violation then null;
  end;
  totals := public.record_blog_page_view(visitor, null, 'US');
  if jsonb_array_length(totals->'topCountries') <> 3 or (totals->>'pageViews')::int <> 17 then
    raise exception 'The old deployment must keep working and invalid input must roll back';
  end if;
end;
$$;

rollback;
