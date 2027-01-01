// Local demo smoke check. Open settings and verify permissions without saving a register.
import { chromium } from 'playwright-core'
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import assert from 'node:assert/strict'
const state = (name) =>
  readFileSync(new URL('../../deploy/.state/demo/' + name, import.meta.url), 'utf8')
const cfg = parseEnv(state('release.env'))
assert.equal(cfg.ORIGIN, 'https://localhost:8443')
assert.equal(cfg.BIND_HOST, '127.0.0.1')
assert.equal(cfg.MODE, 'staging')
const credentials = state('Team-Accounts.txt')
  .split(/\r?\n/)
  .map((line) => line.split(' | '))
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || 'chrome',
  headless: true,
})
try {
  for (const [alias, code] of [
    ['hadeer.ahmed', 'LAB303'],
    ['asmaa.ibrahim', 'LAB303'],
    ['youssef.tawfiek', 'LAB303'],
    ['ahmed.ashraf', 'LAB304'],
  ]) {
    const [role, , email, password] = credentials.find((a) => a[2] === 'team.' + alias + '@hnu.test')
    const student = role === 'STUDENT'
    const page = await browser.newPage({
      ignoreHTTPSErrors: true,
      viewport: { width: student ? 375 : 1400, height: 920 },
    })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(12000)
    await page.goto(cfg.ORIGIN + '/teaching?tab=attendance')
    await page.locator('input[name=email]').fill(email)
    await page.locator('input[name=password]').fill(password)
    await page.locator('form button[type=submit]').click()
    const select = page.getByLabel('Course and group', { exact: true })
    const opt = select.locator('option').filter({ hasText: code })
    await opt.waitFor({ state: 'attached' })
    await select.selectOption(await opt.getAttribute('value'))
    const button = (name) => page.getByRole('button', { name, exact: true })
    await button('Attendance').click()
    await page.getByRole('heading', { name: student ? 'My attendance' : 'Class register' }).waitFor()
    if (role === 'DOCTOR') {
      const [report] = await Promise.all([page.waitForEvent('download'), button('Export Excel').click()])
      assert(report.suggestedFilename().startsWith('HNU-' + code + '-'))
      assert(report.suggestedFilename().endsWith('.xlsx'))
      assert.equal(
        readFileSync(await report.path())
          .subarray(0, 2)
          .toString(),
        'PK',
      )
      console.log(code, role, 'Excel download verified over HTTPS.')
    } else assert.equal(await button('Export Excel').count(), 0)
    if (student) {
      assert.equal(await button('Smart QR').count(), 0)
      assert.equal(await button('Save attendance').count(), 0)
    } else {
      if (role === 'TA')
        assert.equal(await page.getByLabel('Meeting', { exact: true }).locator('option').count(), 1)
      await button('Smart QR').click()
      await page
        .getByText(/Pilot boundary|scheduled day only|Live check-in/)
        .first()
        .waitFor()
      await button('No attendance').click()
      assert.equal(
        (await button('Confirm no attendance').count()) +
          (await page.getByText(/No attendance required on/).count()),
        1,
      )
    }
    assert.deepEqual(errors, [])
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await button('Account menu').click()
    await page
      .getByRole('navigation', { name: 'Account menu' })
      .getByRole('button', { name: 'Sign out' })
      .click()
    await page.locator('input[name=email]').waitFor()
    await page.close()
    console.log(code, role, 'HTTPS attendance verified without saving. Signed out.')
  }
} finally {
  await browser.close()
}
