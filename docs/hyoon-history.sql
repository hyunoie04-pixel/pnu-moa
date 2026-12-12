begin;
set local search_path=pg_catalog,hy_forecast;
create table hy_forecast.history_context (
 kind text not null, label text not null, views int not null, browsers int not null check(browsers>=5),
 recovered int not null, rate numeric not null, band text not null, primary key(kind,label)
);
revoke all on hy_forecast.history_context from public,anon,authenticated;
-- A fixed pre-training snapshot. Neither raw events nor browser codes are copied.
with ev as (
 select visitor_id,notice_title,sub,type,created_at
 from public.events where created_at>='2026-11-01 00:00:00+09' and created_at<'2026-12-12 00:00:00+09'
), dictionary as (
 select title,min(cat) cat from (
 select title,subcategory cat from public.notices_archive
 union all select title,subcategory from public.notices
 union all select notice_title,sub from ev where type='notice'
 ) u where nullif(trim(cat),'') is not null and nullif(trim(title),'') is not null group by title having count(distinct cat)=1
), mapped as (
 select coalesce(nullif(trim(e.sub),''),m.cat) category,visitor_id,sub
 from ev e left join dictionary m on e.notice_title=m.title where type='notice'
), totals as (
 select category,count(*) views,count(distinct visitor_id) browsers,count(*) filter(where sub is null) recovered from mapped where visitor_id is not null group by category
), weekdays as (
 select extract(isodow from created_at at time zone 'Asia/Seoul')::int dow,
 count(*) views,count(distinct visitor_id) browsers,
 count(distinct ((created_at at time zone 'Asia/Seoul')::date,visitor_id)) activity
 from ev where type='notice' and visitor_id is not null group by 1 having count(distinct visitor_id)>=5
), calendar as (
 select extract(isodow from date '2026-11-01'+i)::int dow,count(*) days from generate_series(0,40) i group by 1
), bins as (
 select 'category' kind,category label,views,browsers,recovered,
 round(100.0*views/sum(views) over (),2) rate,least(3,1+floor(3*percent_rank() over(order by views desc))::int) tier
 from totals where category is not null and browsers>=5
 union all
 select 'weekday',dow::text,views,browsers,0,round(activity::numeric/days,2),
 least(3,1+floor(3*percent_rank() over(order by activity::numeric/days desc))::int) from weekdays join calendar using(dow)
)
insert into hy_forecast.history_context
 select kind,label,views,browsers,recovered,rate,(array['상','중','하'])[tier] from bins;
create or replace function hy_forecast.features(d date,axis text,label text,cat text) returns text[]
language sql stable set search_path=pg_catalog,hy_forecast as $$
 select array['전체','유형 '||cat,axis||' '||$3,json_build_array(axis,$3,cat)::text,
 case when extract(isodow from d)>5 then '주말' else '평일' end]
 || case when d>=date '2026-12-12' then array(
 select case h.kind when 'category' then '과거 분야 열람 ' else '과거 요일 활동 ' end||h.band
 from history_context h where (h.kind='category' and h.label=cat)
 or (h.kind='weekday' and h.label=extract(isodow from d)::int::text) order by h.kind
 ) else array[]::text[] end
$$;
create function public.hy_history_context() returns jsonb language plpgsql security definer set search_path=pg_catalog,hy_forecast as $$
begin
 if public.is_hyoon_admin() is not true then raise exception 'admin only';end if;
 return (select jsonb_agg(to_jsonb(h) order by kind,views desc,label) from history_context h);
end $$;
revoke all on function public.hy_history_context() from public,anon;
grant execute on function public.hy_history_context() to authenticated;
insert into hy_forecast.audit(action,detail) values('history','2026-11-01 ~ 2026-12-11');
update hy_forecast.config set pending=true;
notify pgrst,'reload schema';
commit;
