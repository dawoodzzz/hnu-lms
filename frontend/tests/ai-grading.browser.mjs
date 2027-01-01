import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { demoGrader } from '../../backend/tests/grading-demo.mjs'
import { startPortal } from '../../backend/tests/portal-fixture.mjs'

const button = (p, name) => p.getByRole('button', { name, exact: true })
const cairo = (minutes) =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
    .format(new Date(Date.now() + minutes * 60000))
    .replace(' ', 'T')
const shot = async (p, name) => {
  const panel = p.locator(name === 'guide' ? '.ai-panel' : '.ai-review')
  const original = p.viewportSize()
  if (name !== 'confirm') await p.setViewportSize({ ...original, height: 1380 })
  await panel.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await panel.screenshot({
    path: fileURLToPath(new URL('../../tmp/b12-' + name + '.png', import.meta.url)),
  })
  await p.setViewportSize(original)
}
const live = process.env.HNU_GEMINI_SMOKE === '1'
test('Doctor reviews one PDF privately and confirms the edited numeric mark', async () => {
  const fixture = await startPortal({ grading: live ? demoGrader : undefined })
  let browser
  const errors = []
  try {
    await fixture.openTeaching()
    browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome', headless: true })
    const sheet = await browser.newPage()
    await sheet.setContent(
      '<h1>Engineering mechanics</h1><p>Question 1. F = m × a</p><p>2 kg × 4 m/s² = 8 N</p>',
    )
    const pdf = await sheet.pdf()
    await sheet.close()
    const open = async (handle) => {
      const p = await browser.newPage({ viewport: { width: 1440, height: 930 } })
      p.setDefaultTimeout(15000)
      p.on('pageerror', (e) => errors.push(e.message))
      await p.goto(fixture.origin + '/teaching')
      await p.locator('[name=email]').fill(handle + '@hnu.test')
      await p.locator('[name=password]').fill(process.env.HNU_DEMO_PASSWORD)
      await p.locator('form button[type=submit]').click()
      const select = p.getByLabel('Course and group')
      const opt = select.locator('option').filter({ hasText: 'TST777' })
      await opt.waitFor({ state: 'attached' })
      await select.selectOption(await opt.getAttribute('value'))
      return p
    }
    const d = await open('nour')
    await button(d, 'Add activity').click()
    await d.locator('select[name=kind]').selectOption('ATTENDANCE')
    await d.locator('[name=title]').fill('Attendance draft')
    assert.equal(await d.locator('[name=weight]').count(),0)
    await d.locator('[name=maximum]').fill('1')
    await button(d, 'Save activity').click()
    await d.getByRole('heading', { name: 'Attendance draft' }).waitFor()
    await button(d, 'Add activity').click()
    await d.locator('select[name=kind]').selectOption('ASSIGNMENT')
    for (const [key, v] of Object.entries({
      title: 'Mechanics worksheet',

      maximum: 10,
      opens: cairo(-90),
      due: cairo(90),
      closes: cairo(180),
    }))
      await d.locator('[name=' + key + ']').fill(String(v))
    await button(d, 'Save activity').click()
    await d.locator('.tw-activity').filter({ hasText: 'Mechanics worksheet' }).waitFor()
    await d.getByRole('heading', { name: 'Mechanics worksheet' }).waitFor()
    await d.getByText('Draft · Hidden from students').waitFor()
    assert.equal(await button(d, 'Publish plan').count(),0)
    const s = await open('2026-01-03-00001')
    await s.getByText('No activities published yet').waitFor()
    await button(d, 'Publish assignment').click()
    await button(d, 'Unpublish assignment').click()
    await button(d, 'Confirm unpublish').click()
    await button(d, 'Publish assignment').click()
    await d.getByText('Published · Group Z', { exact: true }).waitFor()
    await s.reload()
    await s.getByRole('heading', { name: 'Mechanics worksheet' }).waitFor()
    assert.equal(await s.locator('.tw-activity').count(), 1)
    assert.doesNotMatch(await s.locator('body').innerText(), /Attendance draft/)
    assert.equal(await button(s, 'Publish assignment').count(), 0)
    await button(d, 'AI grading').click()
    const form = d.locator('.ai-guide-form')
    await form.locator('textarea').fill('القانون الصحيح مع التعويض والوحدات. Accept equivalent methods.')
    await form
      .locator('input[type=file]')
      .setInputFiles({ name: 'teacher-key.pdf', mimeType: 'application/pdf', buffer: pdf })
    await button(d, '+ Add criterion').click()
    await form.getByLabel('Criterion 2', { exact: true }).fill('Correct units')
    await form.getByLabel('Question 1 criterion 2 points', { exact: true }).fill('2')
    await form.getByRole('alert').filter({ hasText: 'Criteria add up' }).waitFor()
    assert(await button(d, 'Save private guide').isDisabled())
    await form.getByLabel('Question 1 criterion 1 points', { exact: true }).fill('8')
    await form.getByRole('checkbox').check()
    assert((await form.getByRole('checkbox').boundingBox()).width <= 24)
    if (process.env.AI_PREVIEW) await shot(d, 'guide')
    await button(d, 'Save private guide').click()
    await button(d, 'Edit guide').waitFor()
    await d.getByText(/Guide v1 · 1 question/).click()
    const [reference] = await Promise.all([
      d.waitForEvent('download'),
      button(d, 'Download teacher-key.pdf').click(),
    ])
    assert.deepEqual(readFileSync(await reference.path()), pdf)
    await d.getByText(/No submission yet/).waitFor()
    const ta = await open('hana.ta')
    await ta.getByLabel('Find student work').waitFor()
    await s
      .locator('input[name=file]')
      .setInputFiles({ name: 'solution.pdf', mimeType: 'application/pdf', buffer: pdf })
    await button(s, 'Submit work').click()
    await s.getByText(/Receipt 1/).waitFor()
    for (const p of [s, ta]) {
      assert.equal(await button(p, 'AI grading').count(), p===ta?1:0)
      assert.doesNotMatch(await p.locator('body').innerText(), /teacher-key|القانون الصحيح/)
    }
    await button(d, 'Refresh roster').click()
    await d.getByText(/Student work has locked this activity/).waitFor()
    assert.equal(await button(d, 'Unpublish assignment').count(), 0)
    assert(await button(d, 'Grade with Gemini').isDisabled())
    await d.getByRole('checkbox', { name: /anonymous fictional/ }).check()
    await button(d, 'Grade with Gemini').click()
    const suggestion = d.locator('.ai-suggestion strong')
    await suggestion.waitFor({ timeout: live ? 115000 : 15000 })
    assert.equal((await suggestion.innerText()).trim(), live ? '10 / 10' : '7.5 / 10')
    const [document] = await Promise.all([
      d.waitForResponse((r) => r.url().includes('/submissions/') && r.url().endsWith('/file')),
      button(d, 'View submitted PDF').click(),
    ])
    assert.match(document.headers()['content-type'], /^application\/pdf/)
    await d.locator('iframe[title="Student answer PDF"]').waitFor()
    const input = d.getByLabel('Your mark out of 10')
    await input.fill('8')
    await button(d, 'Save private mark').click()
    await d.getByText(/Saved privately · 8/).waitFor()
    if (process.env.AI_PREVIEW) await shot(d, 'review')
    await s.reload()
    await s.getByText(/Receipt 1/).waitFor()
    assert.doesNotMatch(await s.locator('body').innerText(), /Score ·|7\.5|teacher-key|القانون الصحيح/)
    await d.reload()
    await button(d, 'AI grading').click()
    await d.getByText(/Saved privately · 8/).waitFor()
    await d.setViewportSize({ width: 375, height: 830 })
    assert(await d.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await button(d, 'Review & publish').click()
    await d.getByRole('group', { name: 'Confirm publication' }).waitFor()
    if (process.env.AI_PREVIEW) await shot(d, 'confirm')
    await button(d, 'Confirm & publish').click()
    await d.getByText(/Published 8 \/ 10 to Farah/).waitFor()
    await s.reload()
    await s.locator('.tw-note strong').getByText('Score · 8 / 10').waitFor()
    assert.doesNotMatch(
      await s.locator('body').innerText(),
      /7\.5|teacher-key|القانون الصحيح|Gemini suggestion/,
    )
    assert.deepEqual(errors, [])
  } finally {
    await browser?.close()
    await fixture.stop()
  }
})
