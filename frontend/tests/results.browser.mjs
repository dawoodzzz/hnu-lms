import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { startPortal } from '../../backend/tests/portal-fixture.mjs'

test('Doctor submission, faculty review, private transcript, correction, scoped reports and mobile screens', async () => {
  const fixture = await startPortal()
  let browser
  const b = (p, name) => p.getByRole('button', { name, exact: true })
  const pages = []
  try {
    await fixture.openTeaching()
    browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome', headless: true })
    const errors = []
    async function enter(handle, path = '/results') {
      const p = await browser.newPage({
        viewport: { width: 1366, height: 930 },
        timezoneId: 'America/New_York',
      })
      pages.push(p)
      p.setDefaultTimeout(9000)
      p.on('pageerror', (e) => errors.push(e.message))
      await p.goto(fixture.origin + path)
      await p.locator('[name=email]').fill(handle + '@hnu.test')
      await p.locator('[name=password]').fill(process.env.HNU_DEMO_PASSWORD)
      await p.locator('form button[type=submit]').click()
      await p.locator('main .ar').first().waitFor()
      return p
    }
    async function select(p) {
      const faculty = p.getByLabel('Faculty and term')
      const option = faculty.locator('option').filter({ hasText: 'Engineering · Fall 2026' })
      await option.waitFor({ state: 'attached' })
      await faculty.selectOption(await option.getAttribute('value'))
      await p.getByLabel('Find a result').fill('TST777')
      await p.locator('.ar-list').getByText('Farah Ashraf').waitFor()
    }
    async function mobile(p) {
      await p.setViewportSize({ width: 360, height: 810 })
      assert.ok(
        await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        'mobile overflow ' + p.url(),
      )
      await p.setViewportSize({ width: 1366, height: 930 })
    }
    const d = await enter('nour')
    await select(d)
    await d.getByLabel('Final mark out of 100').fill('89')
    assert.equal(await d.getByLabel('Reason').count(),0)
    await b(d, 'Submit for review').click()
    await d.getByText(/Awaiting faculty review/).waitFor()
    const a = await enter('admin.eng')
    await select(a)
    await b(a, 'Approve result').click()
    await b(a, 'Confirm approve').click()
    await b(a, 'Publish result').waitFor()
    await mobile(a)
    const s = await enter('2026-01-03-00001', '/grades')
    await b(s, 'Transcript').click()
    await s.getByText('No published grades yet').waitFor()
    await b(a, 'Publish result').click()
    await b(a, 'Confirm publish').click()
    await a.getByText(/Published results can only/).waitFor()
    await s.reload()
    await b(s, 'Transcript').click()
    await s.locator('.ar-row').filter({ hasText: 'TST777' }).getByText(/89 \/ 100/).waitFor()
    await mobile(s)
    const [file] = await Promise.all([s.waitForEvent('download'), b(s, 'Export transcript').click()])
    const text = readFileSync(await file.path(), 'utf8')
    assert.match(text, /TST777/)
    assert.doesNotMatch(text, /@hnu|Karim|password|reason/i)
    await b(s, 'Graduation').click()
    await s.getByText('Degree progress').waitFor()
    await s.screenshot({
      path: fileURLToPath(new URL('../../tmp/p6-student.png', import.meta.url)),
      fullPage: true,
    })
    await b(d, 'Refresh results').click()
    await b(d, 'Request correction').waitFor()
    await d.getByLabel('Final mark out of 100').fill('95')
    await d.getByLabel('Reason').fill('Moderation confirmed an additional six points')
    await b(d, 'Request correction').click()
    await d.getByText(/Awaiting faculty review/).waitFor()
    await b(a, 'Refresh results').click()
    await b(a, 'Return to doctor').waitFor()
    await a.screenshot({
      path: fileURLToPath(new URL('../../tmp/p6-review.png', import.meta.url)),
      fullPage: true,
    })
    await b(a, 'Return to doctor').click()
    await a.getByLabel('Return reason').fill('Confirm the rubric before correction')
    await b(a, 'Confirm return').click()
    await a.getByText('Returned for review').waitFor()
    await b(a, 'Reports').click()
    await a
      .getByRole('combobox', { name: 'Report', exact: true })
      .selectOption({ label: 'Activity log' })
    await a.locator('tbody tr').first().waitFor()
    const [audit] = await Promise.all([a.waitForEvent('download'), b(a, 'Export filtered CSV').click()])
    assert.doesNotMatch(readFileSync(await audit.path(), 'utf8'), /@hnu|password|additional six points/)
    await mobile(a)
    await b(a, 'Close term').click()
    await b(a, 'Close faculty term').waitFor()
    assert.ok(await b(a, 'Close faculty term').isDisabled())
    await b(a, 'Requirements').click()
    await a.getByLabel('Minimum CGPA').waitFor()
    await b(d, 'Advisees').click()
    await d.getByText('Assigned students').waitFor()
    await d.getByText('Degree progress').waitFor()
    assert.equal(await b(d, 'Approve result').count(), 0)
    assert.deepEqual(errors, [])
  } catch (err) {
    for (const p of pages)
      console.error(
        p.url(),
        (await p.locator('[role=alert]').allTextContents()).join(' ').slice(0, 160),
        (await p.locator('main').innerText()).slice(-320),
      )
    throw err
  } finally {
    await browser?.close()
    await fixture.stop()
  }
})
