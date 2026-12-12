begin;
create schema hy_forecast;
revoke all on schema hy_forecast from public,anon,authenticated;
set local search_path=hy_forecast,pg_catalog;
create table consent(uid uuid primary key references auth.users(id) on delete cascade, token uuid not null unique default gen_random_uuid(), since timestamptz default now());
create table signal(
 token uuid references consent(token) on delete cascade, day date, item text,
 college text, dept text, grade text, category text not null,
 seen boolean not null, acted boolean not null, created timestamptz not null default now(),
 primary key(token,day,item));
create index on signal(day);
create table runs(id bigint generated always as identity primary key, ts timestamptz default now(), status text not null, samples int default 0, start_day date, end_day date, cutoff date, metrics jsonb, weights jsonb);
create table config(id boolean primary key default true check(id), active bigint references runs, auto boolean not null default true, every_days int not null default 1, hour_kst int not null default 3, due date, pending boolean not null default true);
insert into config default values;
create table audit(ts timestamptz default now(), actor uuid default auth.uid(), action text, detail text);
create function invalidate() returns trigger language plpgsql security definer set search_path=pg_catalog,hy_forecast as $$
begin
 if exists(select 1 from signal where token=old.token) then
  update config set active=null,pending=auto;
  update runs set weights=null,status='retired' where weights is not null;
  insert into audit(action) values('withdrawal');
 end if;
 return old;
end $$;
create trigger invalidate before delete on consent for each row execute function invalidate();
create function public.hy_interest(action text default 'status', item_key text default '') returns boolean
language plpgsql security definer set search_path=pg_catalog,hy_forecast as $$
declare who uuid:=auth.uid(); t uuid;
begin
 if who is null then raise exception 'login required'; end if;
 if action='enable' then
  insert into consent(uid) values(who) on conflict do nothing;
 elsif action='disable' then
  delete from consent where uid=who;
 elsif action in ('view','save','out') then
  select token into t from consent where uid=who for key share;
  if t is null then return false; end if;
  insert into signal(token,day,item,college,dept,grade,category,seen,acted)
  select t,(now() at time zone 'Asia/Seoul')::date,md5(n.row_key),nullif(trim(p.college),''),nullif(trim(p.dept),''),nullif(trim(p.grade::text),''),coalesce(nullif(trim(n.subcategory),''),trim(n.category)),action='view',action<>'view'
  from public.profiles p join public.notices n on n.row_key=item_key
  where p.id=who and p.onboarded and nullif(coalesce(nullif(trim(n.subcategory),''),trim(n.category)),'') is not null
  on conflict(token,day,item) do update set seen=signal.seen or excluded.seen,acted=signal.acted or excluded.acted;
  return found;
 elsif action is distinct from 'status' then raise exception 'bad action'; end if;
 return exists(select 1 from consent where uid=who);
end $$;
create view cohorts as
with people as (
 select day,category,axis,label,token,bool_or(acted) as hit
 from signal cross join lateral (values ('college',college),('dept',dept),('grade',grade)) dims(axis,label)
 where seen and day>(now() at time zone 'Asia/Seoul')::date-30 and label is not null
 and label not in ('미상','미입력','기타','unknown','0','-','선택 안 함')
 group by day,category,axis,label,token
)
select day,category,axis,label,count(*)::int n,avg(hit::int)::float8*100 y from people
group by day,category,axis,label;
create function features(d date,axis text,label text,cat text) returns text[] language sql immutable as $$
 select array['전체', '유형 '||cat, axis||' '||label, json_build_array(axis,label,cat)::text,case when extract(isodow from d)>5 then '주말' else '평일' end]
$$;
create function score(w jsonb,x text[]) returns float8 language sql immutable as $$
 select greatest(0,least(100,coalesce(sum((w->>k)::float8),0))) from unnest(x) k
$$;
-- Coordinate descent on sparse one-hot columns. Intercept is not penalised.
create function fit(xs jsonb,ys float8[]) returns jsonb language plpgsql set search_path=pg_catalog,hy_forecast as $$
declare
 ids int[]; i int; j int; pass int; delta float8; acc float8;
 residual float8[]:=ys; cols jsonb; weights float8[]; names text[]; indices jsonb[]; maxchange float8;
begin
 select array_agg(key order by key),array_agg(idx order by key) into names,indices from
 (select f.key,jsonb_agg(r.i) idx from jsonb_array_elements(xs) with ordinality r(rowx,i)
 cross join lateral jsonb_array_elements_text(r.rowx) f(key) group by f.key) a;
 weights:=array_fill(0::float8,array[array_length(names,1)]);
 for pass in 1..80 loop
  maxchange:=0;
  for j in 1..cardinality(names) loop
   acc:=0;
   select array_agg(z::int) into ids from jsonb_array_elements_text(indices[j]) z;
   foreach i in array ids loop acc:=acc+residual[i]; end loop;
   delta:=(acc+weights[j]*cardinality(ids))/(cardinality(ids)+case when names[j]='전체' then 0 else 4 end)-weights[j];
   weights[j]:=weights[j]+delta;
   maxchange:=greatest(maxchange,abs(delta));
   foreach i in array ids loop residual[i]:=residual[i]-delta; end loop;
  end loop;
  exit when maxchange<0.00001;
 end loop;
 select jsonb_object_agg(names[g],weights[g]) into cols from generate_subscripts(names,1) g;
 return cols;
end $$;
create function train() returns void language plpgsql security definer set search_path=pg_catalog,hy_forecast as $$
declare
 c config%rowtype; day0 date:=(now() at time zone 'Asia/Seoul')::date;
 cut date; n int; dates date[]; ver bigint; w jsonb; oldw jsonb; base float8; met jsonb; state text; xs jsonb; ys float8[];
begin
 if not pg_try_advisory_xact_lock(93051204) then return; end if;
 select * into c from config for update;
 if not c.pending and not(c.auto and day0>=coalesce(c.due,day0) and extract(hour from now() at time zone 'Asia/Seoul')>=c.hour_kst) then return; end if;
 update config set pending=false,due=day0+every_days;
 begin
  select weights into oldw from runs where id=c.active;
  select array_agg(distinct day order by day),count(*) into dates,n from cohorts where day<day0 and cohorts.n>=5;
  cut:=dates[floor(cardinality(dates)*0.8)::int+1];
  insert into runs(status,samples,start_day,end_day,cutoff) values('waiting',n,dates[1],dates[cardinality(dates)],cut) returning id into ver;
  if n<30 or cardinality(dates)<7 or (select count(distinct category) from cohorts where day<cut and cohorts.n>=5)<2 then
   insert into audit(action,detail) values('waiting',ver::text);return;
  end if;
  select jsonb_agg(features(day,axis,label,category) order by day,axis,label,category),array_agg(y order by day,axis,label,category),avg(y)
  into xs,ys,base from cohorts where day<cut and cohorts.n>=5;
  if cardinality(ys)<20 or n-cardinality(ys)<5 then return; end if;
  w:=fit(xs,ys);
  with test as (select y,score(w,features(day,axis,label,category)) pred,score(oldw,features(day,axis,label,category)) prev
    from cohorts where day>=cut and day<day0 and cohorts.n>=5)
  select jsonb_build_object('mae',avg(abs(pred-y)),'rmse',sqrt(avg((pred-y)^2)),
   'r2',1-sum((pred-y)^2)/nullif(var_pop(y)*count(*),0),'baseline',avg(abs(base-y)),
   'prior',case when oldw is not null then avg(abs(prev-y)) end,'test',count(*),'actual',avg(y),'predicted',avg(pred))
   into met from test;
  state:=case when (met->>'mae')::float8<(met->>'baseline')::float8 and
   (oldw is null or (met->>'mae')::float8<(met->>'prior')::float8) then 'approved' else 'held' end;
  update runs set status=state,weights=w,metrics=met where id=ver;
  if state='approved' then update config set active=ver;end if;
  insert into audit(action,detail) values(state,ver::text);
 exception when others then
  insert into runs(status) values('failed');
  insert into audit(action,detail) values('failed',sqlstate);
 end;
end $$;
create function cleanup() returns void language plpgsql security definer set search_path=pg_catalog,hy_forecast as $$
begin
 update config set active=null where active in (select id from runs where ts<=now()-interval '30 days');
 delete from runs where ts<=now()-interval '30 days';
 delete from signal where day<=(now() at time zone 'Asia/Seoul')::date-30;
 delete from audit where ts<=now()-interval '90 days';
end $$;
create function public.hy_model(op text default 'read',ver bigint default null,automatic boolean default null,period_days int default null,kst int default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,hy_forecast as $$
declare c config%rowtype; w jsonb; d date:=(now() at time zone 'Asia/Seoul')::date; summary jsonb; board jsonb;
begin
 if public.is_hyoon_admin() is not true then raise exception 'admin only';end if;
 if op='run' then
  update config set pending=true where pending=false;
 elsif op='schedule' and period_days in (1,3,7) and kst between 0 and 23 and automatic is not null then
  update config set auto=automatic,every_days=period_days,hour_kst=kst,due=case when extract(hour from now() at time zone 'Asia/Seoul')<kst then d else d+period_days end;
 elsif op='rollback' then
  perform 1 from config for update;
  if not exists(select 1 from runs where id=ver and status='approved' and weights is not null and ts>now()-interval '30 days') then raise exception 'not approved';end if;
  update config set active=ver;
 elsif op is distinct from 'read' then raise exception 'invalid operation';end if;
 if op<>'read' then insert into audit(action,detail) values(op,coalesce(ver::text,concat_ws('/',automatic,period_days,kst)));end if;
 select * into c from config;
 select weights into w from runs where id=c.active and ts>now()-interval '30 days';
 select jsonb_build_object('records',count(*),'today',count(*) filter(where day=d),'missing',count(*) filter(where college is null or grade is null or dept is null),
 'unseen',count(*) filter(where not seen),'last',max(created)) into summary from signal where day>d-30;
 with ok as (select * from cohorts where n>=5 and day<d),
 grouped as (select axis,label,category,sum(n) as samples,count(*) as days,
 avg(y) filter(where day>=d-7) recent,avg(y) filter(where day>=d-14 and day<d-7) previous,
 case when w is not null and w ? (features(d,axis,label,category))[4] then score(w,features(d,axis,label,category)) end forecast
 from ok group by axis,label,category)
 select jsonb_agg(to_jsonb(g)) into board from grouped g;
 return jsonb_build_object('settings',to_jsonb(c),'stats',summary,'board',board,'weights',w,
 'eligible',(select count(*) from cohorts where n>=5 and day<d),'excluded',(select count(*) from cohorts where n<5 and day<d),
 'days',(select count(distinct day) from cohorts where n>=5 and day<d),
 'versions',(select jsonb_agg(to_jsonb(r)-'weights' order by id desc) from runs r),
 'audit',(select jsonb_agg(to_jsonb(a)) from (select ts,action,detail from audit order by ts desc limit 20) a));
end $$;
revoke all on all functions in schema hy_forecast from public,anon,authenticated;
revoke all on all tables in schema hy_forecast from public,anon,authenticated;
revoke all on function public.hy_model(text,bigint,boolean,int,int),public.hy_interest(text,text) from public,anon;
grant execute on function public.hy_model(text,bigint,boolean,int,int),public.hy_interest(text,text) to authenticated;
reset search_path;
select cron.schedule('hyoon_interest_train','* * * * *','select hy_forecast.train()');
select cron.schedule('hyoon_interest_purge','0 15 * * *','select hy_forecast.cleanup()');
notify pgrst,'reload schema';
commit;
