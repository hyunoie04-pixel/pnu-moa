;(()=>{
const sb=HP.sbAuth?.client
if(!sb)return
let owner='',epoch=0
const me=()=>HP.srv?.live()?HP.db.me()?.id:''
const rpc=(action,item_key='')=>sb.rpc('hy_interest',{action,item_key})
function send(action,a){
 if(owner&&owner===me()&&!statsOff()&&a?.row_key)
  rpc(action,a.row_key).then(({error})=>{if(error)console.warn('관심도 집계 실패')})
}
const view=()=>{if(!document.hidden)send('view',HP.findNotice(routeHash()))}
async function sync(){
 const v=++epoch,id=me()
 owner=''
 if(!id)return
 const {data,error}=await rpc('status')
 if(v===epoch&&!error&&data&&me()===id){owner=id;view()}
}
HP.on('auth',sync);HP.on('ready',sync)
window.addEventListener('hashchange',view)
document.addEventListener('visibilitychange',view)
document.addEventListener('click',e=>{
 if(!owner)return
 const bm=e.target.closest('[data-bm]')
 if(bm){
  const id=bm.dataset.bm
  if(!isSaved(id))queueMicrotask(()=>{if(isSaved(id))send('save',HP.findNotice(id))})
 }
 if(e.target.closest('[data-outbound]'))send('out',HP.findNotice(routeHash()))
},true)
HP.interest=async(body,u)=>{
 if(!me()||me()!==u.id)return
 const box=document.createElement('section')
 box.className='academics'
 box.innerHTML='<h3>공고 관심도 예측 참여 (선택)</h3><p>홍보 대상을 추천하기 위해 단과대·학과·학년별로 공고 열람 후 저장 또는 원문 이동 비율을 예측해요. 동의 후 임의 코드, 소속·학년, 날짜, 공고 구분값·분류와 열람·저장·원문 이동 여부를 최대 30일 보관해요. 5명 이상 집단의 통계만 학습하며 개인별 예측은 하지 않아요. 모델은 30일간 보관해요. 동의는 철회 또는 탈퇴까지 유지되며 철회하면 참여 기록을 삭제하고 관련 모델 사용을 중단해요. 이용 기록 공유와 별개로 선택할 수 있고 거부해도 서비스 이용에 제한이 없어요.</p><button type="button" class="btn-outline" disabled>확인 중</button><p role="status"></p>'
 body.append(box)
 const btn=box.querySelector('button'),msg=box.querySelector('p[role]')
 let on=false
 async function update(action){
  btn.disabled=true
  const {data,error}=await rpc(action)
  if(u.id!==me())return
  if(error){btn.textContent='상태 다시 확인';btn.disabled=false;btn.onclick=()=>update('status');msg.textContent='연결을 확인해 주세요.';return}
  on=!!data;epoch++;owner=on?u.id:''
  btn.textContent=on?'참여 철회 및 기록 삭제':'관심도 예측 학습에 동의'
  btn.disabled=!on&&statsOff()
  msg.textContent=(on?'참여 중':'참여 안 함')+(statsOff()?' · 통계 집계가 꺼져 있어 새 기록은 전송하지 않아요.':'')
  btn.onclick=()=>{if(u.id===me()&&(!on||confirm('참여를 철회하고 예측용 기록을 삭제할까요?')))update(on?'disable':'enable')}
 }
 await update('status')
}
})()
