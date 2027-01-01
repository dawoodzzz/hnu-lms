import { readFileSync } from 'node:fs'
import { localDemoLogin } from '../../deploy/local-demo-login.mjs'
import { parseEnv } from 'node:util'
import assert from 'node:assert/strict'
import { request, chromium } from 'playwright-core'
const env = process.argv[2]
assert.ok(['security', 'demo'].includes(env))
const file = (p) => new URL('../../deploy/.state/' + env + '/' + p, import.meta.url)
const origin = parseEnv(readFileSync(file('release.env'), 'utf8')).ORIGIN
assert.match(origin, /^https:\/\/localhost:84\d\d$/)
const accounts = readFileSync(file('Team-Accounts.txt'), 'utf8')
  .split(/\r?\n/)
  .filter((s) => s.includes('@hnu.test'))
  .map((line) => line.split(' | '))
assert.equal(accounts.length, 17)
const localPassword = localDemoLogin(env, origin)
if (localPassword) assert.ok(accounts.every((a) => a[3] === localPassword))
else assert.equal(new Set(accounts.map((a) => a[3])).size, 17)
const totals = {}
const base = origin + '/api/v1'
for (const [role, name, email, password] of accounts) {
  const c = await request.newContext({ ignoreHTTPSErrors: true, extraHTTPHeaders: { Origin: origin } })
  try {
    const response = await c.post(base + '/auth/login', { data: { email, password } })
    const admin = role.endsWith('ADMIN')
    assert.equal(response.status(), admin ? 202 : 200, role + ' sign-in returned ' + response.status())
    const data = await response.json()
    if (admin) assert.ok(data.challenge && !data.accessToken)
    else {
      assert.ok(data.user.role === role && data.user.nameEn === name)
      const headers = { Authorization: 'Bearer ' + data.accessToken }
      const get = async (path) => {
        const res = await c.get(base + path, { headers })
        assert.equal(res.status(), 200)
        return (await res.json()).data
      }
      const courses = await get('/offerings')
      assert.ok(courses.length >= 1 && courses.every((o) => o.course.code.startsWith('LAB')))
      if (role === 'STUDENT') {
        const [term] = await get('/me/terms')
        const preview = await get('/me/registration-preview?termId=' + term.id)
        assert.equal(preview.offerings.length, 4)
        if (email === accounts[4][2]) {
          assert.ok(preview.offerings.some((o) => o.course.code === 'LAB402' && o.eligible))
          assert.ok(preview.offerings.some((o) => o.course.code === 'LAB303' && o.canWaitlist))
        }
      } else {
        assert.equal(courses.length, 1)
        const roster = await get('/offerings/' + courses[0].id + '/roster')
        assert.ok(roster.enrollments.length)
      }
      await c.post(base + '/auth/logout', { headers, data: {} })
    }
    totals[role] = (totals[role] ?? 0) + 1
  } finally {
    await c.dispose()
  }
}
console.log(env, totals, 'Admin challenges left for their owners.')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const page = await browser.newPage({ ignoreHTTPSErrors: true, viewport: { width: 1366, height: 900 } })
  page.setDefaultTimeout(12000)
  const [, , email, password] = accounts[4]
  await page.goto(origin + '/registration')
  await page.locator('[name=email]').fill(email)
  await page.locator('[name=password]').fill(password)
  await page.locator('form button[type=submit]').click()
  const item = page.locator('details').filter({ hasText: 'LAB303' })
  await item.waitFor()
  if (!((await item.getAttribute('open')) !== null)) await item.locator('summary').click()
  await item.getByRole('button', { name: 'Join waitlist' }).waitFor()
  await page.screenshot({
    path: new URL('../../tmp/' + env + '-team.png', import.meta.url).pathname
      .replace(/^\/(.:)/, '$1')
      .replaceAll('%20', ' '),
    fullPage: true,
  })
  await page.setViewportSize({ width: 360, height: 820 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  if (env === 'security') {
    await item.getByRole('button', { name: 'Join waitlist' }).click()
    const record = page
      .locator('.reg-record')
      .filter({ hasText: 'LAB303' })
      .filter({ hasText: 'Leave waitlist' })
    await record.getByRole('button', { name: 'Leave waitlist' }).click()
    await record.getByRole('button', { name: 'Confirm cancellation' }).click()
    await record.waitFor({ state: 'hidden' })
    await page
      .locator('.reg-record')
      .filter({ hasText: 'LAB303' })
      .filter({ hasText: 'Cancelled' })
      .first()
      .waitFor()
  }
  await page.getByRole('button', { name: 'Account menu' }).click()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await page.locator('[name=email]').waitFor()
  console.log('Browser registration and mobile layout passed.')
} finally {
  await browser.close()
}
