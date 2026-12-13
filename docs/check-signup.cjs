// Run after python site/build.py --offline with Playwright installed. All network requests intercepted.
const {chromium}=require('playwright')
const path=require('node:path')
const assert=require('node:assert/strict')
;(async()=>{
 const b=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH})
 try{
 const p=await b.newPage()
 p.setDefaultTimeout(6000)
 const errors=[],events=[]
 p.on('pageerror',err=>errors.push(err.message))
 await p.route('**/*',r=>{
  const {hostname,pathname}=new URL(r.request().url())
  if(hostname==='hyoon.test'&&(pathname==='/'||/^\/assets\/hyoon-[a-f0-9]+\.(css|js)$/.test(pathname)))
   return r.fulfill({path:path.join(__dirname,'../site',pathname==='/'?'index.html':pathname)})
  if(pathname.endsWith('/events')&&r.request().method()==='POST')events.push(r.request().postDataJSON().type)
  return r.fulfill({status:200,json:[]})
 })
 await p.goto('https://hyoon.test/')
 await p.waitForTimeout(400)
 assert(events.includes('visit'))
 await p.click('#statsbtn')
 const before=events.length
 await p.evaluate(()=>location.hash='calendar')
 await p.waitForTimeout(400)
 assert.equal(events.length,before)
 await p.click('#statsbtn')
 await p.evaluate(()=>location.hash='mine')
 for(const choice of [false,true]){
await p.setViewportSize({width:choice?390:1280,height:840})
await p.evaluate(choice=>{
 const id=choice?'30000000-0000-4000-8000-000000000003':'20000000-0000-4000-8000-000000000002'
 HP.db.adopt({id,provider:'oauth',email:'',onboarded:false,nickname:'Test'})
 HP.renderAuth()
 window.attempts=[]
 HP.sbAuth.client.auth.getSession=async()=>({data:{session:{user:{id}}}})
 HP.sbAuth.client.rpc=async(name,args)=>{
 if(name==='hy_finish_signup'){
 attempts.push(args.prediction)
 if(choice&&attempts.length===1)return {error:{message:'failed'}}
 return {data:true}
 }
 return {data:name==='hy_interest'&&choice}
 }
},choice)
await p.click('#hp-resume')
await p.selectOption('#ob-college',{index:1})
await p.selectOption('#ob-dept',{index:1})
await p.selectOption('#ob-grade','2')
await p.click('#ob-next')
await p.locator('#ob-jobs label').first().click()
await p.click('#ob-next')
await p.click('#ob-next')
await p.click('#ob-next')
assert((await p.innerText('#ob-err')).length>0)
await p.check('#c-all')
if(await p.isChecked('#ob-prediction'))throw Error('bundled opt-in')
if(choice){
 await p.check('#ob-prediction')
 await p.click('#ob-prev');await p.click('#ob-next')
 if(!await p.isChecked('#ob-prediction'))throw Error('lost selection')
 await p.locator('#ob-next').scrollIntoViewIfNeeded()

}
await p.click('#ob-next')
if(choice){
 assert.equal(await p.evaluate(()=>HP.db.me().onboarded),false)
 await p.click('#ob-next')
}
await p.waitForSelector('#ob-next',{state:'detached'})
assert.deepEqual(await p.evaluate(()=>[HP.db.me().onboarded,attempts]),[true,choice?[true,true]:[false]])
}
 assert.deepEqual(errors,[])
 console.log('PASS: guest opt-out, required consent, voluntary enrollment, retry')
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
