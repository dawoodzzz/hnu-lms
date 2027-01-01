import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { readFile } from 'node:fs/promises'
import { startPortal } from '../../backend/tests/portal-fixture.mjs'
import { fixtureGrader } from '../../backend/tests/grading-fixture.mjs'
const button = (p, name) => p.getByRole('button', { name, exact: true })
test('Doctor selects, cancels, retries, compares and publishes a batch across reloads', async () => {
  const grading = fixtureGrader()
  const fixture = await startPortal({ grading })
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || 'chrome',
    headless: true,
  })
  const errors = []
  let d
  try {
    const pdf = await browser.newPage()
    await pdf.setContent('<h1>Forces and motion</h1><p>F = ma = 2 kg × 4 m/s² = 8 N.</p>')
    const { group, task } = await fixture.openBatch(await pdf.pdf())
    await pdf.close()
    const url = fixture.origin + '/teaching?group=' + group.id + '&task=' + task.id
    async function open(handle) {
      const p = await browser.newPage({ viewport: { width: 1440, height: 980 } })
      p.on('pageerror', (err) => errors.push(err.message))
      p.setDefaultTimeout(14000)
      await p.goto(url)
      await p.locator('[name=email]').fill(handle + '@hnu.test')
      await p.locator('[name=password]').fill(process.env.HNU_DEMO_PASSWORD)
      await p.locator('form button[type=submit]').click()
      await p.getByRole('heading', { name: 'Forces and motion' }).waitFor()
      return p
    }
    d = await open('nour')
    const click = async (name) => button(d, name).click()
    const board = d.locator('.bg-board')
    const shot = async (name) => {
      if (process.env.BATCH_PREVIEW) {
        const size = d.viewportSize()
        await d.setViewportSize({ ...size, height: 1500 })
        await d.mouse.move(1, 1)
        await board.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
        await board.screenshot({ path: '../tmp/b4-' + name + '.png' })
        await d.setViewportSize(size)
      }
    }
    const check = async () => {
      const box = d.getByRole('dialog').getByRole('checkbox')
      await box.check()
    }
    await click('Batch grading')
    await button(d, 'Grade all (4)').waitFor()
    await shot('selection')
    await d.getByLabel('Filter batch section').selectOption('1')
    await d.getByLabel('Select visible (2)').check()
    await click('Grade selected (2)')
    assert(await button(d, 'Start grading').isDisabled())
    await check()
    grading.next = async (job) => {
      await new Promise((resolve) => setTimeout(resolve, 2600))
      return { scores: job.criteria.map((c) => ({ id: c.id, awarded: c.points })) }
    }
    await click('Start grading')
    await click('Cancel batch')
    await check()
    await click('Confirm cancellation')
    await d.getByText('Batch cancelled', { exact: true }).waitFor()
    await click('New batch')
    grading.next = async () => ({ error: 'unclear' })
    await click('Grade all (4)')
    await check()
    await click('Start grading')
    await d.getByRole('dialog').waitFor({ state: 'hidden' })
    await d.reload()
    await click('Batch grading')
    await button(d, 'Retry failed (1)').waitFor()
    await d.getByText('Accuracy check', { exact: true }).click()
    await d.getByText(/Unclear model responses · 1 of 4/).waitFor()
    await d.getByText('Accuracy check', { exact: true }).click()
    await click('Retry failed (1)')
    await check()
    await click('Retry 1')
    await button(d, 'Review & publish (4)').waitFor()
    const calls = grading.calls.length
    await d.getByText('Accuracy check', { exact: true }).click()
    const reference = d.getByLabel('Reference Q1 for Farah Ashraf')
    await reference.fill('11')
    await d.getByText('Use 0 to 10, up to 3 decimal places.').waitFor()
    await reference.fill('8')
    await d.getByLabel('Allowed total difference').fill('0.25')
    await d.getByText('1 of 1 above tolerance').waitFor()
    await d.getByText('Total difference · -0.5').waitFor()
    const [download] = await Promise.all([d.waitForEvent('download'), click('Download summary')])
    const file = await readFile(await download.path(), 'utf8')
    assert.doesNotMatch(
      file,
      /Farah|2026-01|Check units|\.pdf|enrollmentId|studentNo|suggested|7\.5|reviewed|@hnu/,
    )
    assert.equal(JSON.parse(file).totalMeanAbsoluteError, 0.5)
    assert.equal(JSON.parse(file).questions[0].meanAbsoluteError, 0.5)
    await d.setViewportSize({ width: 375, height: 812 })
    assert(await d.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await click('Clear comparison')
    assert.equal(await reference.inputValue(), '')
    assert.equal(grading.calls.length, calls)
    await d.getByText('Accuracy check', { exact: true }).click()
    await d.setViewportSize({ width: 1366, height: 900 })
    await d.getByLabel('Mark for Farah Ashraf').fill('9')
    assert(await button(d, 'Review & publish (4)').isDisabled())
    await click('Save edit')
    await d.getByText('Reviewed', { exact: true }).waitFor()
    await click('Regrade with latest guide')
    await click('Grade selected (4)')
    await check()
    await click('Start grading')
    await d.getByRole('dialog').waitFor({ state: 'hidden' })
    await button(d, 'Review & publish (4)').waitFor()
    await d.getByText(/Previous .*Your mark 9/).waitFor()
    assert.equal(await d.getByLabel('Mark for Farah Ashraf').inputValue(), '9')
    await d.getByLabel('Include Test student 03').uncheck()
    await shot('review')
    await d.setViewportSize({ width: 375, height: 812 })
    await shot('phone')
    assert(await d.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await click('Review & publish (3)')
    await d.getByRole('dialog').getByText('9 / 10').waitFor()
    assert.equal(await d.getByRole('dialog').getByText('Test student 03').count(), 0)
    assert(await d.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await click('Approve & publish 3 marks')
    await d.getByText('3 marks published.').waitFor()
    const s = await open('2026-01-03-00001')
    await s.locator('.tw-note strong').getByText('Score · 9 / 10').waitFor()
    assert.equal(await button(s, 'Batch grading').count(), 0)
    assert.doesNotMatch(
      await s.locator('main').innerText(),
      /Gemini|7\.5|Check units and method|Accuracy check|Reference Q1/,
    )
    assert.deepEqual(errors, [])
  } catch (err) {
    if (d) {
      console.log((await d.locator('main').innerText()).slice(-950))
      await d.screenshot({ path: '../tmp/b4-failure.png', fullPage: true })
    }
    throw err
  } finally {
    await browser.close()
    await fixture.stop()
  }
})
