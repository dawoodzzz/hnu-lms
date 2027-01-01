// The mutation and recovery exercise can only target a disposable rehearsal or CI project.
import { createRequire } from 'node:module'
import { localDemoLogin } from '../../deploy/local-demo-login.mjs'
import { localPort } from '../../deploy/profiles.mjs'
const { TOTP } = createRequire(new URL('../../backend/package.json', import.meta.url))('otpauth')
import { chromium, request } from 'playwright-core'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
const [name = 'demo', mode = 'smoke', version = 'hnu2'] = process.argv.slice(2)
const readOnly = name === 'demo' || name === 'team'
if (!['demo', 'ci', 'rehearsal', 'security', 'team', 'drill', 'acceptance'].includes(name) || (readOnly && mode !== 'smoke'))
  throw Error('Disposable environments only')
const dir = new URL('../../deploy/.state/' + name + '/', import.meta.url)
const file = (p) => new URL(p, dir)
const settings = parseEnv(readFileSync(file('release.env'), 'utf8'))
assert.equal(settings.ORIGIN, 'https://localhost:' + localPort(name))
assert.equal(settings.MODE, 'staging')
const origin = mode === 'verify' ? 'https://localhost:8459' : settings.ORIGIN
assert.match(origin, /^https:\/\/localhost:84\d\d$/)
const localPassword = localDemoLogin(name, origin)
const password = localPassword ?? readFileSync(file('settings/demo'), 'utf8').trim()
const individual = name === 'team' && !localPassword ? JSON.parse(password) : undefined
const credentials = (ref) => {
  const email = 'ise.pilot.' + ref + '@hnu.test'
  return { email, password: individual ? individual[email] : password }
}
const hash = (b) => createHash('sha256').update(b).digest('hex')
const base = origin + '/api/v1'
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || 'chrome',
  headless: true,
})
const contexts = []
const errors = []
async function login(ref, path) {
  const p = await browser.newPage({ ignoreHTTPSErrors: true, viewport: { width: 1400, height: 960 } })
  p.setDefaultTimeout(18000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(origin + path)
  await p.locator('input[name=email]').fill(credentials(ref).email)
  await p.locator('input[name=password]').fill(credentials(ref).password)
  await p.locator('form button[type=submit]').click()
  if (['fa1', 'sa'].includes(ref)) {
    await p.locator('input[name=factor]').waitFor()
    if (readOnly) return p
    const keyfile = file('isolated-' + ref + '.key')
    const setup = p.getByTestId('setup-key')
    const enrolling = await setup.count()
    if (enrolling) writeFileSync(keyfile, await setup.textContent(), { mode: 0o600 })
    const otp = new TOTP({ secret: readFileSync(keyfile, 'utf8') })
    for (let i = 0; i < 2; i++) {
      await p.locator('input[name=factor]').fill(otp.generate())
      await button(p, 'Verify').click()
      const fail = p.locator('.form-error')
      await fail
        .or(p.locator(enrolling ? '.recovery-grid' : '.sidebar'))
        .first()
        .waitFor({ state: 'attached' })
      if (!(await fail.count())) break
      await new Promise((resolve) => setTimeout(resolve, 31000 - (Date.now() % 30000)))
    }
    if (enrolling) {
      assert.equal(await p.locator('.recovery-grid code').count(), 8)
      await button(p, 'I saved my codes').click()
    }
  }
  await p.locator('.sidebar').waitFor({ state: 'attached' })
  const cookie = (await p.context().cookies()).find((c) => c.name === 'hnu_refresh')
  assert.ok(
    cookie?.secure && cookie.httpOnly && cookie.sameSite === 'Strict' && cookie.path === '/api/v1/auth',
  )
  await p.reload()
  await p.locator('.sidebar').waitFor({ state: 'attached' })
  assert.equal(new URL(p.url()).pathname, path)
  return p
}
async function client(ref) {
  const c = await request.newContext({ ignoreHTTPSErrors: true, extraHTTPHeaders: { Origin: origin } })
  contexts.push(c)
  const result = await c.post(base + '/auth/login', { data: credentials(ref) })
  assert.equal(result.status(), 200)
  const token = (await result.json()).accessToken
  const headers = { Authorization: 'Bearer ' + token }
  return {
    get: async (path) => {
      const res = await c.get(base + path, { headers })
      assert.equal(res.status(), 200)
      return (await res.json()).data
    },
    file: (path, range) => c.get(base + path, { headers: range ? { Range: range } : {} }),
    upload: async (path, bytes, revision) => {
      const res = await c.fetch(base + path, {
        method: revision ? 'PATCH' : 'POST',
        headers,
        multipart: {
          title: 'Recovery exercise',
          kind: 'MATERIAL',
          weekNumber: '1',
          ...(revision ? { revision: String(revision) } : {}),
          file: { name: 'lesson.webm', mimeType: 'video/webm', buffer: bytes },
        },
      })
      assert.equal(res.status(), revision ? 200 : 201)
      return (await res.json()).data
    },
  }
}
const button = (scope, name) => scope.getByRole('button', { name, exact: true }).first()
const dataFile = file('check.json')
const run = (...args) =>
  execFileSync('node', ['deploy/release.mjs', name, ...args], {
    encoding: 'utf8',
    cwd: new URL('../../', import.meta.url),
    stdio: ['ignore', 'pipe', 'inherit'],
  })
try {
  const student = await login('st01', '/registration')
  await student
    .locator('main')
    .getByText(/GEN0002/)
    .first()
    .waitFor()
  const admin = await login('fa1', '/requests')
  if (!readOnly) await admin.locator('.reg-row').first().waitFor()
  const doctor = await login('d2', '/materials')
  const assistant = await login('taa1', '/courses')
  const root = await login('sa', '/security')
  if (!readOnly) {
    await root.getByText('Database response', { exact: false }).first().waitFor()
    await root.locator('.security-row').first().waitFor()
    await admin.goto(origin + '/academic')
    await admin.getByRole('button', { name: 'Readiness & scales' }).click()
    const checks = admin.locator('.reg-audit')
    await checks.getByText(/Seats, sections and waitlists/).click()
    await checks.locator('.reg-record').first().waitFor()
    await admin.setViewportSize({ width: 360, height: 860 })
    assert.ok(await admin.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await admin.setViewportSize({ width: 1400, height: 960 })
    await admin.goto(origin + '/security')
    await admin.locator('.security-row').first().waitFor()
    assert.equal(await admin.getByText('Database response').count(), 0)
    if (mode !== 'smoke') await admin.goto(origin + '/requests')
  }
  console.log(
    readOnly
      ? 'Three standard roles signed in. Both administrators stopped at MFA.'
      : 'All five roles passed HTTPS, secure session, MFA and dashboard checks.',
  )
  if (mode === 'smoke') {
    await student.screenshot({
      path: file('registration.png')
        .pathname.replace(/^\/(.:)/, '$1')
        .replaceAll('%20', ' '),
    })
    if (process.env.CHECK_TEACHING === '1') {
      const roles = readOnly ? [student, doctor, assistant] : [student, doctor, assistant, admin, root]
      for (const p of roles) {
        await p.goto(origin + '/teaching')
        await p.getByLabel('Course and group').waitFor()
        const manager = p === admin || p === root
        if (!manager) {
          await p.locator('.tw-summary').waitFor()
          await button(p, 'Attendance').click()
        }
        await p.locator('.tw').getByText(/^(Class register|Attendance report|My attendance|No scheduled meetings)$/).first().waitFor()
        if (manager || p === student) assert.equal(await button(p, 'Save attendance').count(), 0)
        await p.setViewportSize({width:360,height:850})
        assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      }
      console.log('Read-only teaching and attendance checks passed for ' + roles.length + ' roles.')
    }
    if (process.env.CHECK_RESULTS) {
      await student.goto(origin + '/grades')
      await student.getByText('Degree progress', { exact: true }).waitFor()
      await student.setViewportSize({width:360,height:850})
      assert.ok(await student.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
      assert.equal(await assistant.locator('nav a[href="/results"]').count(),0)
      for(const p of readOnly?[doctor]:[doctor,admin,root]){
        await p.goto(origin+'/results')
        await p.getByLabel('Find a result').waitFor()
        if(p!==doctor){
          await button(p,'Reports').click()
          await p.getByRole('combobox',{name:'Report', exact:true}).waitFor()
          await button(p,'Close term').click()
          await button(p,'Close faculty term').waitFor()
          assert.ok(await button(p,'Close faculty term').isDisabled())
          await p.locator('.tw-switch').getByRole('button',{name:'Results',exact:true}).click()
        }
      }
      console.log('Results routes and read-only access passed.')
      if(process.env.CHECK_RESULTS==='workflow'){
        assert.equal(name,'security')
        assert.equal(origin,'https://localhost:8447')
        const accounts=readFileSync(file('Team-Accounts.txt'),'utf8').split(/\r?\n/).filter(s=>s.includes('@hnu.test')).map(l=>l.split(' | '))
        async function team(index,path){
          const [, , email, password]=accounts[index]
          const p=await browser.newPage({ignoreHTTPSErrors:true,viewport:{width:1366,height:930}})
          p.setDefaultTimeout(14000)
          await p.goto(origin+path)
          await p.locator('[name=email]').fill(email)
          await p.locator('[name=password]').fill(password)
          await p.locator('form button[type=submit]').click()
          await p.locator('main .ar').first().waitFor()
          return p
        }
        const d=await team(5,'/results')
        for(const p of [d,admin]){
          const course=p.getByRole('combobox',{name:'Course and group'})
          const option=course.locator('option').filter({hasText:'LAB401'})
          await option.waitFor({state:'attached'})
          await course.selectOption(await option.getAttribute('value'))
          await p.getByLabel('Find a result').fill('Omar Hany')
          await p.locator('.ar-list .tw-activity').waitFor()
        }
        await d.getByLabel('Final mark out of 100').fill('96')
        assert.equal(await d.locator('.ar select').last().inputValue(),'MANUAL')
        await button(d,'Submit for review').click()
        await d.getByText(/Awaiting faculty review/).waitFor()
        await button(admin,'Refresh results').click()
        await button(admin,'Approve result').click()
        await button(admin,'Confirm approve').click()
        await button(admin,'Publish result').click()
        await button(admin,'Confirm publish').click()
        await admin.getByText(/Published results can only/).waitFor()
        const s=await team(4,'/grades')
        await button(s,'Transcript').click()
        await s.locator('.ar-row').filter({hasText:'LAB401'}).getByText(/96 \/ 100/).waitFor()
        await s.locator('.tw-summary').getByText('4.00',{exact:true}).first().waitFor()
        console.log('Isolated HTTPS manual grade 96 / 100, faculty approval, publication and GPA 4.00 passed.')
      }
    }
  } else if (mode === 'prepare') {
    const who = await client('st01'),
      doctor = await client('d1')
    const termId = (await who.get('/me/terms'))[0].id
    const preview = await who.get('/me/registration-preview?termId=' + termId)
    const target = preview.offerings.find((o) => o.course.code === 'MEC0001' && o.offeringCode === 'A')
    assert.ok(target)
    const registered = async () =>
      (await who.get('/me/enrollments?termId=' + termId)).find(
        (e) => e.course.code === 'MEC0001' && e.status === 'ENROLLED',
      )
    if (!(await registered())) {
      const details = student
        .locator('details')
        .filter({ hasText: 'MEC0001' })
        .filter({ hasText: 'Group A' })
        .first()
      if (!(await student.locator('.reg-record').filter({ hasText: 'MEC0001' }).count())) {
        if ((await details.getAttribute('open')) == null) await details.locator('summary').click()
        await button(details, 'Request registration').click()
        await student
          .locator('.reg-record')
          .filter({ hasText: 'MEC0001' })
          .getByText('Pending approval')
          .waitFor()
      }
      await button(admin, 'Refresh').click()
      const record = admin
        .locator('.reg-row')
        .filter({ hasText: '2026-01-03-00001' })
        .filter({ hasText: 'MEC0001' })
      await button(record, 'Approve').click()
      await button(admin.getByRole('dialog'), 'Confirm enrollment').click()
      await admin.getByRole('dialog').waitFor({ state: 'hidden' })
      await button(student, 'Refresh').click()
      await student
        .locator('.reg-record')
        .filter({ hasText: 'MEC0001' })
        .getByText('Approved', { exact: true })
        .waitFor()
    }
    const saved = await registered()
    assert.ok(saved)
    const video = Buffer.from(
      await student.evaluate(async () => {
        const canvas = document.createElement('canvas')
        canvas.width = 160
        canvas.height = 96
        const ctx = canvas.getContext('2d'),
          stream = canvas.captureStream(8)
        const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' }),
          parts = []
        recorder.ondataavailable = (e) => parts.push(e.data)
        const end = new Promise((resolve) => {
          recorder.onstop = resolve
        })
        recorder.start()
        for (const color of ['#314c9b', '#5c3dbf', '#ccccff']) {
          ctx.fillStyle = color
          ctx.fillRect(0, 0, 160, 96)
          await new Promise((r) => setTimeout(r, 210))
        }
        recorder.stop()
        await end
        stream.getTracks().forEach((t) => t.stop())
        return [...new Uint8Array(await new Blob(parts).arrayBuffer())]
      }),
    )
    const path = '/offerings/' + target.offeringId + '/posts'
    const post = await doctor.upload(path, video)
    const media = '/auth/materials/' + target.offeringId + '/' + post.id + '/file'
    const range = await who.file(media, 'bytes=4-23')
    assert.equal(range.status(), 206)
    assert.deepEqual(await range.body(), video.subarray(4, 24))
    assert.equal((await (await client('st21')).file(media)).status(), 404)
    console.log('Approved via UI. Video byte ranges and other-group access verified.')
    const backup = run('backup', version)
    const point = /RECOVERY_POINT=(hnu_\d+_\d+_\d+)/.exec(backup)?.[1]
    assert.ok(point)
    assert.match(saved.id, /^[a-f0-9-]{36}$/)
    writeFileSync(
      dataFile,
      JSON.stringify({ point, termId, enrollment: saved.id, media, sha: hash(video) }),
    )
    const replacement = Buffer.concat([video, Buffer.from('version 2')])
    await doctor.upload(path + '/' + post.id, replacement, post.revision)
    assert.equal(hash(await (await who.file(media)).body()), hash(replacement))
    const cmd =
      "UPDATE enrollments SET status='dropped' WHERE id='" +
      saved.id +
      "' AND status='enrolled' AND current_database()='hnu_pilot'"
    const update = execFileSync(
      'docker',
      [
        'exec',
        'hnu-' + name + '-db-1',
        'psql',
        '-X',
        '-v',
        'ON_ERROR_STOP=1',
        '-U',
        'postgres',
        '-d',
        'hnu_pilot',
        '-c',
        cmd,
      ],
      { encoding: 'utf8' },
    )
    assert.match(update, /UPDATE 1/)
    assert.ok(!(await registered()))
    console.log('Rehearsal only: replaced video and dropped registration after ' + point)
  } else if (mode === 'restart' && name === 'acceptance' && existsSync(dataFile)) {
    const ref = JSON.parse(readFileSync(dataFile, 'utf8'))
    const doctor = await client('d1')
    const current = await doctor.file(ref.media)
    assert.equal(current.status(), 200)
    const content = await current.body()
    assert.equal(content.subarray(-9).toString(), 'version 2')
    assert.equal(hash(content.subarray(0,-9)), ref.sha)
    console.log('The changed video and original content survived the service restart.')
  } else if (mode === 'verify' && existsSync(dataFile)) {
    const ref = JSON.parse(readFileSync(dataFile, 'utf8'))
    const who = await client('st01')
    assert.ok(
      (await who.get('/me/enrollments?termId=' + ref.termId)).some(
        (e) => e.id === ref.enrollment && e.status === 'ENROLLED',
      ),
    )
    const result = await who.file(ref.media)
    assert.equal(result.status(), 200)
    assert.equal(hash(await result.body()), ref.sha)
    assert.equal((await (await client('st21')).file(ref.media)).status(), 404)
    if (name === 'acceptance') {
      const active = readFileSync(file('current'),'utf8').trim()
      assert.equal(version, active)
      writeFileSync(file('recovery-check.json'),JSON.stringify({
        version, point:ref.point, checkedAt:new Date().toISOString(),
        images:JSON.parse(readFileSync(file(version+'.json'),'utf8')).images,
      }),{mode:0o600})
    }
    console.log(
      'RESTORE VERIFIED: enrollment, SHA-256 of original video, authorized playback and denial to other group.',
    )
  } else throw Error('Unknown test or missing recovery manifest.')
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await Promise.all(contexts.map((c) => c.dispose()))
}
