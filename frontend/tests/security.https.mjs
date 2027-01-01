import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
const origin='https://localhost:8447'
const password=readFileSync(new URL('../../deploy/.state/security/settings/demo',import.meta.url),'utf8').trim()
const sql=s=>execFileSync('docker',['exec','hnu-security-db-1','psql','-XAtq','-U','postgres','-d','hnu_pilot','-c',s],{encoding:'utf8'}).trim()
const row=sql("SELECT p.offering_id,p.id,p.revision,v.file_name FROM course_posts p JOIN material_versions v ON v.post_id=p.id WHERE p.title='Security test' ORDER BY p.created_at DESC LIMIT 1")
const [group,post,revision,file]=row.split('|')
assert.match(group,/^[a-f0-9-]{36}$/)
assert.match(post,/^[a-f0-9-]{36}$/)
const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||'chrome',headless:true})
try {
 const p=await browser.newPage({ignoreHTTPSErrors:true,viewport:{width:1366,height:900}})
 p.setDefaultTimeout(18000)
 await p.goto(origin+'/materials?group='+group)
 await p.locator('input[name=email]').fill('ise.pilot.d3@hnu.test')
 await p.locator('input[name=password]').fill(password)
 await p.locator('form button[type=submit]').click()
 await p.locator('.sidebar').waitFor({state:'attached'})
 await p.goto(origin+'/materials?group='+group)
 const resource=p.locator('.material-main').filter({has:p.locator('a[href*="'+post+'"]')}).first()
 await resource.locator('.edit-material').click()
 await p.getByText('My storage',{exact:true}).waitFor()
 await p.locator('.material-history summary').click()
 await p.getByRole('button',{name:'Restore attachment'}).first().click()
 await p.getByText(/Updated ·/).first().waitFor()
 assert.equal(sql("SELECT revision||'|'||file_name FROM course_posts WHERE id='"+post+"'"),Number(revision)+1+'|'+file)
 await p.goto(origin+'/profile')
 await p.getByText('This session',{exact:true}).waitFor()
 await p.locator('.change-password summary').click()
 await p.locator('input[name=old]').waitFor()
 const end=p.getByRole('button',{name:'End session'}).first()
 if(await end.count()){
   const response=p.waitForResponse(r=>r.request().method()==='DELETE' && r.url().includes('/auth/sessions/'))
   await end.click()
   assert.equal((await response).status(),204)
 }
 await p.setViewportSize({width:390,height:844})
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1))
 console.log('Browser verified quota, restore, profile, session controls and mobile width.')
}finally{await browser.close()}
