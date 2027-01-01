// Local production rehearsal only. No user-supplied host, recipient or login.
import assert from 'node:assert/strict'
import { createHash, randomBytes, X509Certificate } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { request } from 'node:https'
import { parseEnv } from 'node:util'
import { chromium } from 'playwright-core'
import { checkLaunchSettings } from '../../deploy/profiles.mjs'
import { checkCertificate } from '../../deploy/live-check.mjs'

const root = new URL('../../', import.meta.url)
const file = path => new URL('deploy/.state/launch/' + path, root)
const read = path => readFileSync(file(path), 'utf8').trim()
const settings = parseEnv(read('release.env'))
checkLaunchSettings(settings)
const version = read('current')
const email = 'first.admin@hnu.internal'
const { TOTP } = createRequire(new URL('backend/package.json', root))('otpauth')
const release = (action, ...args) => execFileSync(process.execPath,
  ['deploy/release.mjs', 'launch', action, version, ...args], { cwd: root, stdio: 'inherit' })
const docker = (...args) => execFileSync('docker', args, {encoding: 'utf8'}).trim()
const query = sql => docker('exec','hnu-launch-db-1','psql','-U','postgres','-d','hnu_live','-XAtq','-c',sql)
assert.equal(query("SELECT count(*) FROM audit_events WHERE action='ise_pilot_v1'"),'0')
assert.equal(query("SELECT count(*) FROM users WHERE email <> 'first.admin@hnu.internal'"),'0')
assert.equal(query('SELECT count(*) FROM students'),'0')
const { ORIGIN, MAIL_PORT } = settings
const host = new URL(ORIGIN).hostname
checkCertificate(file('settings/web.crt'),file('settings/web.key'),host,false)
const ca = read('settings/web.crt')
const pin = createHash('sha256').update(new X509Certificate(ca).publicKey.export({format:'der',type:'spki'})).digest('base64')
const mail = async path => {
  const response = await fetch('http://127.0.0.1:' + MAIL_PORT + '/api/v1/' + path, {redirect:'error'})
  assert.ok(response.ok)
  return response.json()
}
const activate = data => new Promise((resolve,reject)=>{
  const req = request('https://127.0.0.1:' + settings.TLS_PORT + '/api/v1/auth/activation/confirm', {
    ca, servername:host, method:'POST', timeout:10000,
    headers:{ Host: new URL(ORIGIN).host, Origin: ORIGIN, 'Content-Type':'application/json' }
  }, res=>{res.resume();resolve(res.statusCode)})
  req.on('timeout',()=>req.destroy(Error('Activation timeout')))
  req.on('error',reject)
  req.end(JSON.stringify(data))
})
const admin = query("SELECT state FROM users WHERE email='first.admin@hnu.internal'")
if (admin !== 'active') {
  assert.ok(!admin || admin === 'invited')
  if (!admin) {
    release('invite', email, 'Local Admin', 'مسؤول التجربة')
  }
  const messages = await mail('messages')
  const message = messages.messages.find(x=>x.To.some(y=>y.Address===email))
  assert.ok(message, 'Expected a captured bootstrap email')
  const code = (await mail('message/'+message.ID)).Text.match(/\b\d{8}\b/)?.[0]
  assert.ok(code, 'Missing activation code')
  if (!existsSync(file('isolated.password')))
    writeFileSync(file('isolated.password'),randomBytes(30).toString('base64url'),{flag:'wx',mode:0o600})
  const body = {email,code,password:read('isolated.password')}
  assert.equal(await activate(body),204)
  assert.notEqual(await activate(body),204)
  console.log('Local STARTTLS delivery and single-use activation passed.')
}
const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome',headless:true,
  args:['--host-resolver-rules=MAP '+host+' 127.0.0.1','--ignore-certificate-errors-spki-list='+pin,'--no-proxy-server']})
try {
  const p = await browser.newPage({viewport:{width:1440,height:960}})
  p.setDefaultTimeout(18000)
  await p.goto(ORIGIN+'/security')
  await p.locator('input[name=email]').fill(email)
  await p.locator('input[name=password]').fill(read('isolated.password'))
  await p.locator('form button[type=submit]').click()
  const factor = p.locator('input[name=factor]')
  await factor.waitFor()
  const setup = p.getByTestId('setup-key')
  const enrolling = await setup.count()
  if (enrolling) writeFileSync(file('isolated-mfa.key'),await setup.textContent(),{mode:0o600})
  const totp = new TOTP({secret:read('isolated-mfa.key')})
  for (let attempt=0;attempt<2;attempt++) {
    await factor.fill(totp.generate())
    await p.getByRole('button',{name:'Verify',exact:true}).click()
    const error = p.locator('.form-error')
    await error.or(p.locator(enrolling?'.recovery-grid':'.sidebar')).first().waitFor({state:'attached'})
    if (!(await error.count())) break
    await new Promise(resolve=>setTimeout(resolve,31000-Date.now()%30000))
  }
  if (enrolling) {
    assert.equal(await p.locator('.recovery-grid code').count(),8)
    await p.getByRole('button',{name:'I saved my codes'}).click()
  }
  await p.locator('.sidebar').waitFor({state:'attached'})
  const cookie = (await p.context().cookies()).find(c=>c.name==='hnu_refresh')
  assert.ok(cookie?.httpOnly && cookie.secure && cookie.sameSite==='Strict')
  await p.goto(ORIGIN+'/security')
  const panel=p.getByRole('group',{name:'Deployment details'})
  for(const value of ['Local rehearsal','Connected','Offline',version]) await panel.getByText(value,{exact:true}).waitFor()
  await p.screenshot({path:'tmp/phase10-security.png'})
  await p.setViewportSize({width:360,height:810})
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth <= innerWidth))
  await p.screenshot({path:'tmp/phase10-mobile.png'})
  console.log('First administrator, MFA, secure cookie and responsive service panel passed.')
  release('readiness')
  writeFileSync(file('launch-check.json'),JSON.stringify({version,images:JSON.parse(read(version+'.json')).images,
    checkedAt:new Date().toISOString()}),{mode:0o600})
} finally { await browser.close() }
