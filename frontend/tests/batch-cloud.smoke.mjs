import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { startPortal } from '../../backend/tests/portal-fixture.mjs'
import { demoGrader } from '../../backend/tests/grading-demo.mjs'

// Explicit opt-in. Only a generated physics exercise from a disposable cohort can leave the test.
// The controller is deliberately capped, even in the event of automatic retries.
test(
  'Two synthetic PDFs through the university worker',
  { skip: process.env.HNU_BATCH_SMOKE !== '1' },
  async () => {
    let calls = 0,
      expected
    const grading = async (job) => {
      if (
        job.action !== 'grade' ||
        job.answer !== expected ||
        job.reference ||
        job.instructions !== 'Check units and method.' ||
        calls >= 2
      )
        return { error: 'blocked' }
      calls++
      return demoGrader(job)
    }
    const fixture = await startPortal({ grading })
    const browser = await chromium.launch({
      channel: process.env.BROWSER_CHANNEL || 'chrome',
      headless: true,
    })
    try {
      const page = await browser.newPage({ viewport: { width: 1366, height: 950 } })
      await page.setContent(
        '<h1>Forces and motion</h1><p>Find the net force on a 2 kg object accelerating at 4 metres per second squared.</p><p>Solution: Newton’s second law gives F = ma. Substitution yields F = 2 kg × 4 m/s² = 8 kg m/s² = 8 N.</p>',
      )
      const pdf = await page.pdf()
      expected = pdf.toString('base64')
      const { group, task } = await fixture.openBatch(pdf)
      const button = (name) => page.getByRole('button', { name, exact: true })
      await page.goto(fixture.origin + '/teaching?group=' + group.id + '&task=' + task.id)
      await page.locator('[name=email]').fill('nour@hnu.test')
      await page.locator('[name=password]').fill(process.env.HNU_DEMO_PASSWORD)
      await page.locator('form button[type=submit]').click()
      await button('Batch grading').click()
      await page.getByLabel('Filter batch section').selectOption('1')
      await page.getByLabel('Select visible (2)').check()
      await button('Grade selected (2)').click()
      await page.getByRole('dialog').getByRole('checkbox').check()
      await button('Start grading').click()
      await page.getByText('Batch finished', { exact: true }).waitFor({ timeout: 165000 })
      const board = page.locator('.bg-board')
      const marks = await board.locator('.bg-model b').allTextContents()
      console.log({ calls, marks })
      if (marks.includes('—')) console.log(await board.locator('.bg-result > small').allTextContents())
      assert.equal(calls, 2)
      assert.deepEqual(marks, ['10', '10'])
      await board.getByText(/2 ready · 0 failed · 0 published/).waitFor()
    } finally {
      await browser.close()
      await fixture.stop()
    }
  },
)
