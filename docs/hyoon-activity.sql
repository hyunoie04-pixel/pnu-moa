begin;
create table public.hyoon_optin (
 uid uuid primary key references auth.users(id) on delete cascade,
 code uuid unique not null default gen_random_uuid(),
 consent_at timestamptz not null default now()
);
create table public.hyoon_usage (
 id bigint generated always as identity primary key,
 code uuid not null references public.hyoon_optin(code) on delete cascade,
 at_time timestamptz not null default now(),
 college text, dept text, grade text, kind text not null, title text, seconds int
);
create index on public.hyoon_usage(at_time desc);
create index on public.hyoon_usage(code);
alter table public.hyoon_optin enable row level security;
alter table public.hyoon_usage enable row level security;
revoke all on public.hyoon_optin,public.hyoon_usage from anon,authenticated,public;
grant select on public.hyoon_optin,public.hyoon_usage to authenticated;
create policy opt_self on public.hyoon_optin for select to authenticated using (auth.uid()=uid);
create policy usage_admin on public.hyoon_usage for select to authenticated using (public.is_hyoon_admin() and at_time>now()-interval '30 days');
create function public.hyoon_share(allow_share boolean) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or allow_share is null then raise exception 'login required'; end if;
 if allow_share then
 insert into public.hyoon_optin(uid) values(auth.uid()) on conflict do nothing;
 else delete from public.hyoon_optin where uid=auth.uid(); end if;
 return allow_share;
end $$;
create function public.hyoon_log(action_name text,notice_name text default '',duration_s integer default 0) returns void language plpgsql security definer set search_path='' as $$
begin
 if action_name not in ('visit','view','save','out','dwell') or action_name is null then return; end if;
 insert into public.hyoon_usage(code,college,dept,grade,kind,title,seconds)
 select o.code,p.college,p.dept,p.grade::text,action_name,case when action_name='visit' then '' else left(notice_name,300) end,
 case when action_name='dwell' then greatest(0,least(3600,duration_s)) else 0 end
 from public.hyoon_optin o join public.profiles p on p.id=o.uid
 where o.uid=auth.uid() and p.onboarded and (action_name='visit' or exists(select 1 from public.notices where title=notice_name));
end $$;
revoke all on function public.hyoon_share(boolean),public.hyoon_log(text,text,integer) from public,anon;
grant execute on function public.hyoon_share(boolean),public.hyoon_log(text,text,integer) to authenticated;
select cron.schedule('hyoon_usage_retention','17 * * * *',$job$delete from public.hyoon_usage where at_time<=now()-interval '30 days'$job$);
commit;
