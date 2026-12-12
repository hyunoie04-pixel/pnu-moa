(()=>{
const find=document.querySelector('#finder input')
const row=document.querySelector('.subjects')
row.innerHTML=window.subjectList
for(const b of row.children){
 const name=SUBS[b.dataset.subject]
 const count=A.filter(a=>active(a)&&a.sub===name).length
 b.title=name
 b.setAttribute('aria-label',b.title)
 b.hidden=false
 b.onclick=()=>browse(name,'')
}
function browse(name,query){
 if(originFilter!=='전체')setOriginFilter('전체')
 find.value=query
 sub=name
 $('q').value=query
 $('q').dispatchEvent(new Event('input',{bubbles:true}))
 location.hash='all'
 requestAnimationFrame(()=>{
  window.scrollTo(0,0)
  const count=$('all-count')
  count.tabIndex=-1
  count.focus({preventScroll:true})
  const subject=$('chips').querySelector('[aria-pressed=true]')
  if(subject)$('chips').scrollLeft=subject.offsetLeft-$('chips').offsetLeft-8
 })
}
$('finder').onsubmit=e=>{e.preventDefault();browse('',find.value.trim())}
$('tab-mine').textContent='홈'
$('tab-all').textContent='전체 공고'
$('tab-calendar').textContent='마감 달력'
$('tab-weekly').textContent='주간 모음'
$('tab-promo').textContent='홍보'
$('tab-teams')?.setAttribute('aria-label','팀원 모집')
$('tab-saved').childNodes[0].textContent='저장함'
const fit=document.querySelector('.fit-sec')
const personal=$('personal')
function opened(value){
 fit.classList.toggle('is-open',value)
 personal.setAttribute('aria-expanded',String(value))
}
personal.onclick=()=>{
 if(fit.classList.contains('is-open')){opened(false);return}
 opened(true)
 if(!profile||editingProfile)openProfileEditor()
 else {$('fit-panel').scrollIntoView({block:'start',behavior:smoothOrAuto()});$('fit-edit').focus({preventScroll:true})}
}
fit.querySelector('.wrap').insertAdjacentHTML('beforeend','<button type="button" class="close-fit">맞춤 설정 접기 ⌃</button>')
fit.querySelector('.close-fit').onclick=()=>{opened(false);personal.focus()}
document.addEventListener('click',e=>{
 if(e.target.closest('[data-more="fit"],#profile-btn,#fit-edit'))opened(true)
},true)
$('form').addEventListener('submit',()=>{
 opened(true)
 requestAnimationFrame(()=>{$('fit-panel').scrollIntoView({block:'start',behavior:smoothOrAuto()});$('fit-edit').focus({preventScroll:true})})
})
document.querySelector('.bar-right').insertAdjacentHTML('beforeend','<a class="quick-team" href="#teams">팀 찾기</a>')
fit.addEventListener('keydown',e=>{if(e.key==='Escape'&&e.target.tagName!=='SELECT'){opened(false);personal.focus()}})
document.querySelector('.bar-right').insertAdjacentHTML('beforeend','<a href="#me" class="my-entry" aria-label="마이페이지"><svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 7 0 0 1 16 0"/></svg><span>마이페이지</span></a>')
const refresh=()=>{
 const text=profile?(profile.dept||profile.college)+' 맞춤':'맞춤 설정'
 personal.lastChild.textContent=text
 document.querySelector('.my-entry').hidden=!!HP.db.me()
}
new MutationObserver(refresh).observe($('profile-summary'),{childList:true,subtree:true})
HP.on('auth',refresh)
refresh()
let fromList=null
document.addEventListener('click',e=>{
 const item=e.target.closest('a.card')
 if(!item||e.ctrlKey||e.metaKey||e.shiftKey)return
 fromList={hash:routeHash()||'mine',item,y:scrollY,notice:item.hash.slice(1)}
},true)
addEventListener('hashchange',e=>{
 const here=routeHash()||'mine'
 if(fromList&&here===fromList.hash&&new URL(e.oldURL).hash.slice(1)===fromList.notice){
  const {item,y}=fromList
  fromList=null
  requestAnimationFrame(()=>{
   if(item.isConnected)item.focus({preventScroll:true})
   window.scrollTo({top:y,behavior:'instant'})
  })
  return
 }
 if(here!==fromList?.notice)fromList=null
 if(here==='mine'&&fit.classList.contains('is-open')&&document.activeElement?.closest('.fit-sec'))return
 if(['mine','all','me','teams'].includes(here))window.scrollTo(0,0)
})
})()

;(function(){
 const summary=document.querySelector('#all .summary')
 const grid=document.getElementById('all-grid')
 const switcher=document.createElement('div')
 switcher.className='layouts'
 switcher.setAttribute('role','group')
 switcher.setAttribute('aria-label','공고 보기 방식')
 switcher.innerHTML='<button aria-label="포스터로 보기" title="포스터로 보기" data-layout="grid"><svg viewBox="0 0 24 24"><path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z"/></svg></button><button aria-label="목록으로 보기" title="목록으로 보기" data-layout="list"><svg viewBox="0 0 24 24"><path d="M3 5h2m4 0h12M3 12h2m4 0h12M3 19h2m4 0h12"/></svg></button>'
 summary.append(switcher)
 function show(mode){
  grid.classList.toggle('compact-list',mode==='list')
  for(const button of switcher.children)button.setAttribute('aria-pressed',String(button.dataset.layout===mode))
 }
 switcher.onclick=e=>{
  const b=e.target.closest('button')
  if(!b)return
  show(b.dataset.layout)
  try{localStorage.setItem('hy-layout',b.dataset.layout)}catch{}
 }
 let initial
 try{initial=localStorage.getItem('hy-layout')}catch{}
 show(initial==='list'?'list':'grid')
})()