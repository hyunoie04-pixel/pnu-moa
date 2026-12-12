import {PGlite} from '@electric-sql/pglite'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const db=new PGlite()
try{
await db.exec(`create role anon;create role authenticated;create schema auth;
create function auth.uid() returns uuid language sql as 'select md5(''1'')::uuid';
create table auth.users(id uuid primary key);
create function public.is_hyoon_admin() returns boolean language sql as 'select true';
create table profiles(id uuid,dept text,college text,grade int,onboarded boolean);
create table notices(row_key text,category text,subcategory text);
insert into auth.users select md5(i::text)::uuid from generate_series(1,12)i;
insert into profiles values(auth.uid(),'dept','college',1,true);
insert into notices values('k','A');`)
await db.exec(readFileSync(new URL('./hyoon-interest.sql',import.meta.url),'utf8').replace(/^select cron.*$/gm,'').replace("insert into runs(status) values('failed');","raise;"))
const q=async sql=>(await db.query('select '+sql+' as data')).rows[0].data
const read=()=>q('hy_model()')
await db.exec(`create table events(visitor_id text,notice_title text,sub text,type text,created_at timestamptz);
create table notices_archive(title text,subcategory text);
alter table notices add column title text;
insert into notices_archive values('legacy','A'),('ambiguous','X'),('ambiguous','Y');
insert into events select i::text,'legacy',null,'notice','2026-11-02 09:00+09' from generate_series(1,6)i;
insert into events select i::text,'small','B','notice','2026-11-02 09:00+09' from generate_series(1,4)i;
insert into events select i::text,'ambiguous',null,'notice','2026-11-02 09:00+09' from generate_series(1,6)i;
insert into events select i::text,'late','C','notice','2026-12-12 09:00+09' from generate_series(1,6)i;`)
await db.exec(readFileSync(new URL('./hyoon-history.sql',import.meta.url),'utf8'))
const h=await q('hy_history_context()')
assert.equal(h.length,2)
assert.equal(h.find(x=>x.kind==='category').recovered,6)
assert.equal(h.find(x=>x.kind==='weekday').views,16)
const feats=d=>"hy_forecast.features(date '"+d+"','dept','example','A')"
assert.equal((await q(feats('2026-11-02'))).length,5)
const fx=await q(feats('2026-12-14'))
assert.equal(fx.length,7)
assert.equal(fx[5],'과거 분야 열람 상')
assert.equal(fx[6],'과거 요일 활동 상')
assert.equal(await q("hy_forecast.score(jsonb_build_object('과거 분야 열람 상',9,'과거 요일 활동 상',3),"+feats('2026-12-14')+")"),12)
await q('hy_forecast.train()')
assert.equal((await read()).versions[0].status,'waiting')
assert.equal(await q("hy_interest('view','k')"),false)
await q("hy_interest('enable')")
for(const op of ['view','save','out'])assert(await q("hy_interest('"+op+"','k')"))
assert.equal((await read()).stats.records,1)
await db.exec(`insert into hy_forecast.consent(uid) select id from auth.users on conflict do nothing;
insert into hy_forecast.signal(token,day,item,college,dept,grade,category,seen,acted)
select token,(now() at time zone 'Asia/Seoul')::date-i,k,'college',null,null,k,true,k='A'
from hy_forecast.consent cross join generate_series(1,20)i cross join unnest(array['A','B'])k where uid in (select id from auth.users limit 4);`)
assert.equal((await read()).eligible,0)
await db.exec(`insert into hy_forecast.signal(token,day,item,college,dept,grade,category,seen,acted)
select token,(now() at time zone 'Asia/Seoul')::date-i,k,'college',null,null,k,true,k='A'
from hy_forecast.consent cross join generate_series(1,20)i cross join unnest(array['A','B'])k on conflict do nothing;`)
const run=async()=>{await q("hy_model('run')");await q("hy_forecast.train()");return await read()}
const first=await run()
console.log(first.versions[0],first.board)
assert(first.settings.active)
assert(first.board.find(x=>x.category==='A').forecast>80)
assert.equal((await run()).versions[0].status,'held')
await q("hy_model('rollback',"+first.settings.active+")")
await q("hy_model('schedule',null,false,7,15)")
assert.equal((await read()).settings.auto,false)
await q("hy_interest('disable')")
assert.equal((await read()).settings.active,null)
await q('hy_forecast.cleanup()')
await db.exec("create or replace function public.is_hyoon_admin() returns boolean language sql as 'select false'")
await assert.rejects(read,/admin only/)
await assert.rejects(q("hy_history_context()"),/admin only/)
console.log('PASS')
}catch(e){console.log(e.message,e.where,e.position,e.query?.slice(e.position-60,+e.position+60));process.exitCode=1}finally{await db.close()}
