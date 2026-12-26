-- Isolated database only. The fixtures and all calls are rolled back.
begin;
truncate public.blog_traffic_page_views, public.blog_traffic_visitors;

do $$
declare
  rpc regprocedure;
begin
  foreach rpc in array array[
    'public.record_blog_page_view(uuid,inet,text,text)'::regprocedure,
    'public.record_blog_page_view(uuid,inet,text,text,integer)'::regprocedure
  ] loop
    if (select prosecdef from pg_proc where oid = rpc)
      or has_function_privilege('anon', rpc, 'execute')
      or has_function_privilege('authenticated', rpc, 'execute')
      or not has_function_privilege('service_role', rpc, 'execute')
      or has_table_privilege('service_role', 'public.blog_traffic_page_views', 'update') then
      raise exception 'Regional counts must preserve the restricted server-side permissions';
    end if;
  end loop;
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

  foreach code in array array['SG','TH','IE','IT','NL'] loop
    totals := public.record_blog_page_view(visitor, null, code, '01', 10);
  end loop;
  if (select array_agg(country->>'countryCode' order by rank)
      from jsonb_array_elements(totals->'topCountries') with ordinality as t(country, rank))
      is distinct from array['US','CA','JP','DE','FR','GB','IE','IT','NL','SG']
    or jsonb_array_length(totals#>'{topCountries,0,topRegions}') <> 5
    or totals#>>'{topCountries,9,topRegions,0,regionCode}' is distinct from '01' then
    raise exception 'Expected ten ranked countries with five regions at most, including regions for rank ten';
  end if;
  totals := public.record_blog_page_view(visitor, null, 'US', null, 100);
  if jsonb_array_length(totals->'topCountries') <> 10 then
    raise exception 'A caller cannot request more than ten countries';
  end if;
  totals := public.record_blog_page_view(visitor, null, 'US', null);
  if jsonb_array_length(totals->'topCountries') <> 5 then
    raise exception 'Four-argument calls must remain capped at five countries';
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
  if jsonb_array_length(totals->'topCountries') <> 3 or (totals->>'pageViews')::int <> 24 then
    raise exception 'The old deployment must keep working and invalid input must roll back';
  end if;
end;
$$;

rollback;
