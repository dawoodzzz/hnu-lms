import {chromium} from 'playwright-core'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {readFileSync,writeFileSync} from 'node:fs'
import {parseEnv} from 'node:util'
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
const {TOTP}=createRequire(new URL('../../backend/package.json',import.meta.url))('otpauth')
const path=f=>fileURLToPath(new URL('../../'+f,import.meta.url))
const state=p=>path('deploy/.state/security/'+p)
const host=parseEnv(readFileSync(state('release.env'),'utf8')).ORIGIN
assert.equal(host,'https://localhost:8447')
const pilot=JSON.parse(readFileSync(path('docs/data/HNU-ISE-Prep-2026.pilot.json'),'utf8'))
const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||'chrome',headless:true})
const errors=[]
const button=(p,name)=>p.getByRole('button',{name,exact:true}).first()
async function signIn(ref,route){
 const p=await browser.newPage({ignoreHTTPSErrors:true,viewport:{width:1440,height:962}})
 p.on('pageerror',err=>errors.push(err.message))
 p.setDefaultTimeout(18000)
 await p.goto(host+route)
 await p.locator('input[name=email]').fill('ise.pilot.'+ref+'@hnu.test')
 await p.locator('input[name=password]').fill(readFileSync(state('settings/demo'),'utf8').trim())
 await p.locator('form button[type=submit]').click()
 if(ref==='fa1'){
   const input=p.locator('input[name=factor]')
   await input.waitFor()
   const setup=p.getByTestId('setup-key'),key=state('isolated-fa1.key')
   const fresh=await setup.count()
   if(fresh)writeFileSync(key,await setup.textContent(),{mode:0o600})
   const otp=new TOTP({secret:readFileSync(key,'utf8')})
   for(let retries=0;retries<2;retries++){
    await input.fill(otp.generate())
    await button(p,'Verify').click()
    await p.locator('.sidebar,.form-error,.recovery-grid').first().waitFor({state:'attached'})
    if(!await p.locator('.form-error').count())break
    await new Promise(r=>setTimeout(r,31000-Date.now()%30000))
   }
   if(fresh)await button(p,'I saved my codes').click()
 }
 await p.locator('.sidebar').waitFor({state:'attached'})
 return p
}
try{
 const p=await signIn('fa1','/academic')
 await button(p,'Imports').click()
 const upload=async data=>{
   const response=p.waitForResponse(r=>r.url().endsWith('/imports/preview'))
   await p.getByLabel('Academic package').setInputFiles({name:'catalog.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))})
   const r=await response
   assert.equal(r.status(),200)
   return (await r.json()).data
 }
 await p.locator('.imp-head').filter({hasText:pilot.version}).click()
 await button(p,'Preview saved plan').click()
 await p.getByText('This exact version is already saved.',{exact:false}).waitFor()
 assert.equal(await p.locator('.imp-MATCH').count(),21)
 assert.ok((await p.locator('.imp-report .imp-metrics').innerText()).includes('22'))
 await p.evaluate(()=>window.scrollTo(0,0))
 await p.screenshot({path:path('tmp/p3-imports.png')})
 await p.setViewportSize({width:390,height:844})
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1))
 await p.screenshot({path:path('tmp/p3-mobile.png')})
 await p.setViewportSize({width:1440,height:962})
 const draft=await upload(JSON.parse(readFileSync(path('docs/data/HNU-ISE-Catalog.draft.json'),'utf8')))
 assert.ok(!draft.valid&&draft.rows.length>=67)
 await p.getByText(/Nothing was saved/).waitFor()
 assert.equal(await button(p,'Save version').count(),0)
 const proposed=structuredClone(pilot)
 proposed.version='CHECK-'+randomUUID()
 proposed.cohort=2027
 const preview=await upload(proposed)
 assert.ok(preview.valid&&!preview.existing)
 await p.locator('.imp-confirm input').check()
 await button(p,'Save version').click()
 await p.getByText(/Version saved/).first().waitFor()
 assert.ok((await upload(proposed)).existing)
 await button(p,'Readiness & scales').click()
 await p.getByText('All groups have teaching staff and meeting times.').waitFor()
 await button(p,'New scale version').click()
 await p.getByLabel('A+ minimum percentage',{exact:true}).fill('98')
 await button(p,'Save new scale').click()
 await p.getByText(/Scale saved/).waitFor()
 const history={schemaVersion:1,kind:"HISTORY",cohort:2026,version:"HIST-"+randomUUID(),status:"PILOT",source:"Transfer example",facultyCode:"01",programCode:"03",target:{startYear:2026,season:"FALL"},
 students:[{studentNo:"2026-01-03-00001",earnedCredits:3,expectedAttempts:1,attempts:[{sourcePage:7,sourceCode:"TR-MATH",courseCode:"GEN0002",startYear:2025,season:"FALL",grade:"B+",credits:3,percentage:86,scaleVersion:1,publishedAt:"2026-01-21T00:00:00Z"}]}]}
 await button(p,'Imports').click()
 const check=await upload(history)
 assert.ok(check.valid,JSON.stringify(check.rows))
 await p.locator('.imp-confirm input').check()
 await button(p,'Save version').click()
 await p.getByText(/Version saved/).first().waitFor()
 const student=await signIn('st01','/grades')
 await student.locator('summary').filter({hasText:'Prior academic record'}).click()
 await student.getByText(/TR-MATH/).waitFor()
 assert.deepEqual(errors,[])
 console.log('HTTPS browser passed curriculum, staged pilot, draft rejection, replay, desktop/mobile, scale, history approval and student grades.')
}finally{await browser.close()}
