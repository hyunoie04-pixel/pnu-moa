(()=>{
const sb=HP.sbAuth?.client
if(!sb)return
let enabled='',focus=null,version=0
function send(action_name,a,duration_s=0){
 if(!enabled||HP.db.me()?.id!==enabled||statsOff())return
 sb.rpc('hyoon_log',{action_name,notice_name:a?.title||'',duration_s}).then(({error})=>{if(error)console.warn('활동 기록 저장 실패')})
}
function end(){
 if(focus){const n=Math.round((performance.now()-focus.time)/1000);if(n)send('dwell',focus.a,n)}
 focus=null
}
function notice(log=true){
 end()
 if(document.hidden||!enabled)return
 const a=HP.findNotice(routeHash())
 if(a){if(log)send('view',a);focus={a,time:performance.now()}}
}
async function sync(){
 const v=++version,u=HP.db.me()
 enabled='';focus=null
 if(!HP.srv?.live()||!u?.onboarded)return
 const {data,error}=await sb.from('hyoon_optin').select('uid').eq('uid',u.id).maybeSingle()
 if(version!==v||error||!data)return
 enabled=u.id;send('visit');notice()
}
HP.on('auth',sync);HP.on('ready',sync)
window.addEventListener('hashchange',()=>notice())
document.addEventListener('visibilitychange',()=>document.hidden?end():notice(false))
window.addEventListener('pagehide',end)
document.addEventListener('click',e=>{
 const out=e.target.closest('[data-outbound]'),bm=e.target.closest('[data-bm]')
 if(out)send('out',HP.findNotice(routeHash()))
 if(bm&&bm.getAttribute('aria-pressed')!=='true'){
  const id=bm.dataset.bm
  queueMicrotask(()=>{if(savedList.some(x=>x.id===id))send('save',HP.findNotice(id))})
 }
},true)
HP.sharing=async(body,u)=>{
 const box=document.createElement('section')
 box.className='academics'
 box.innerHTML='<h3>학생별 이용 기록 공유 (선택)</h3><p>공고 이용 분석을 위해 동의 이후의 접속 시각, 단과대·학과·학년, 열람한 공고, 열람 시간, 저장 및 원문 이동을 관리자에게 학생 코드별로 표시합니다. 기록은 30일간 조회할 수 있고 이후 매시간 자동 삭제됩니다. 동의 상태는 철회 또는 탈퇴까지 유지됩니다. 동의하지 않아도 서비스를 이용할 수 있습니다. 철회하면 기록도 삭제됩니다.</p><button type="button" class="btn-outline" disabled>확인 중</button><p role="status"></p>'
 body.prepend(box)
 const btn=box.querySelector('button'),msg=box.querySelector('[role=status]')
 const {data,error}=await sb.from('hyoon_optin').select('uid').eq('uid',u.id).maybeSingle()
 if(error){btn.textContent='상태 확인 실패';return}
 let on=!!data
 function draw(){
  btn.textContent=on?'공유 중단 및 기록 삭제':'이용 기록 공유에 동의'
  btn.disabled=!on&&statsOff()
  msg.textContent=statsOff()?'현재 통계 집계가 꺼져 있습니다.':on?'공유 중':'공유 안 함'
 }
 draw()
 btn.onclick=async()=>{
  if(HP.db.me()?.id!==u.id||on&&!confirm('공유를 중단하고 기존 기록을 삭제할까요?'))return
  btn.disabled=true
  const res=await sb.rpc('hyoon_share',{allow_share:!on})
  if(res.error){draw();msg.textContent='저장하지 못했어요. 다시 시도해 주세요.';return}
  on=res.data;enabled=on?u.id:'';focus=null;version++;draw();if(on)send('visit')
 }
}
})()
