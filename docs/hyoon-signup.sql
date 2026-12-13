begin;
-- One authenticated request for the profile and independent prediction choice.
create function public.hy_finish_signup(
 profile_data jsonb, accept_terms boolean, accept_privacy boolean, age_ok boolean,
 prediction boolean default false
) returns boolean language plpgsql security invoker set search_path=pg_catalog as $$
declare
 who uuid:=auth.uid();
 saved uuid;
begin
 if who is null or accept_terms is not true or accept_privacy is not true or age_ok is not true then
  raise exception 'required consent missing';
 end if;
 if nullif(btrim(profile_data->>'college'),'') is null or nullif(btrim(profile_data->>'nickname'),'') is null then
  raise exception 'profile incomplete';
 end if;
 insert into public.profiles as existing(id,nickname,course,college,dept,grade,jobs,subs,onboarded)
 values(who,profile_data->>'nickname',profile_data->>'course',profile_data->>'college',
  nullif(profile_data->>'dept',''),nullif(profile_data->>'grade',''),
  array(select jsonb_array_elements_text(profile_data->'jobs')),
  array(select jsonb_array_elements_text(profile_data->'subs')),true)
 on conflict(id) do update set nickname=excluded.nickname,course=excluded.course,college=excluded.college,
 dept=excluded.dept,grade=excluded.grade,jobs=excluded.jobs,subs=excluded.subs,onboarded=true
 where existing.onboarded is not true returning id into saved;
 if saved is null then raise exception 'already registered'; end if;
 insert into public.consents(user_id,kind,granted,policy_version)
 select who,k,true,'2026-12-13' from unnest(array['terms','privacy','age14']) k;
 if prediction is true then
  if public.hy_interest('enable','') is not true then raise exception 'prediction consent failed'; end if;
 end if;
 return true;
end $$;
revoke all on function public.hy_finish_signup(jsonb,boolean,boolean,boolean,boolean) from public,anon;
grant execute on function public.hy_finish_signup(jsonb,boolean,boolean,boolean,boolean) to authenticated;
notify pgrst,'reload schema';
commit;
