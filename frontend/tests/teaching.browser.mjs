import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { readFileSync } from 'node:fs'
import { strFromU8, unzipSync } from 'fflate'
import { fileURLToPath } from 'node:url'
import { startPortal } from '../../backend/tests/portal-fixture.mjs'

// Normal test runs use an ephemeral schema. The optional TLS exercise is pinned
// to the isolated security profile and must never use demo credentials.
const tls = process.env.HNU_TEACHING_TLS === 'security'
const code = tls ? 'LAB401' : 'TST777'
const assignment = 'Robot motion report'
const quiz = 'Sensors and feedback'
const button = (p, name) => p.getByRole('button', { name, exact: true })
const task = (p, name) => p.locator('.tw-activity').filter({ hasText: name })
const cairo = (n) =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
    .format(new Date(Date.now() + 60000 * n))
    .replace(' ', 'T')

test('Teaching across three logins, file receipt, release, attendance, quiz recovery and discussion', async () => {
  const fixture = tls ? null : await startPortal()
  let browser
  const errors = []
  const pages = []
  try {
    if (fixture) await fixture.openTeaching()
    const origin = tls ? 'https://localhost:8447' : fixture.origin
    const credentials = tls
      ? readFileSync(new URL('../../deploy/.state/security/Team-Accounts.txt', import.meta.url), 'utf8')
          .split(/\r?\n/)
          .filter((s) => s.includes('@hnu.test'))
          .map((l) => l.split(' | ').slice(2))
      : []
    browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome', headless: true })
    async function session(handle, index) {
      const p = await browser.newPage({
        viewport: { width: 1366, height: 900 },
        timezoneId: 'America/New_York',
        ignoreHTTPSErrors: tls,
      })
      pages.push(p)
      p.on('pageerror', (e) => errors.push(e.message))
      p.setDefaultTimeout(10000)
      const [email, password] = tls
        ? credentials[index]
        : [handle + '@hnu.test', process.env.HNU_DEMO_PASSWORD]
      await p.goto(origin + '/teaching')
      await p.locator('[name=email]').fill(email)
      await p.locator('[name=password]').fill(password)
      await p.locator('form button[type=submit]').click()
      const select = p.getByLabel('Course and group')
      const option = select.locator('option').filter({ hasText: code })
      await option.waitFor({ state: 'attached' })
      await select.selectOption(await option.getAttribute('value'))
      return p
    }
    const d = await session('nour', 5)
    for (const [kind, title, max] of [
      ['ASSIGNMENT', assignment, 20],
      ['QUIZ', quiz, 1],
    ]) {
      await button(d, 'Add activity').click()
      await d.locator('select[name=kind]').selectOption(kind)
      for (const [key, value] of Object.entries({
        title,

        maximum: max,
        opens: cairo(-60),
        due: cairo(1200),
        closes: cairo(1500),
      }))
        await d.locator('[name=' + key + ']').fill(String(value))
      if (kind === 'QUIZ') {
        await d.getByLabel('Question text').fill('How many channels does a quadrature encoder use?')
        await d.getByLabel('Option 1').fill('One')
        await d.getByLabel('Option 2').fill('Two')
        await d.getByLabel('Correct answer').selectOption('Two')
      }
      await button(d, 'Save activity').click()
      await d.getByRole('heading', { name: title }).waitFor()
      await button(d, 'Publish ' + kind.toLowerCase()).click()
      await button(d, 'Unpublish ' + kind.toLowerCase()).waitFor()
    }
    const s = await session('2026-01-03-00001', 4)
    await task(s, assignment).click()
    await s.locator('[name=response]').fill('Joint positions and motor speeds are attached.')
    const pdf = Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF')
    await s
      .locator('input[name=file]')
      .setInputFiles({ name: 'motion.pdf', mimeType: 'application/pdf', buffer: pdf })
    await button(s, 'Submit work').click()
    await s.getByText(/Receipt 1/).waitFor()
    const ta = await session('hana.ta', 9)
    const person = tls ? 'Omar Hany' : 'Farah Ashraf'
    async function review(p, title) {
      await task(p, title).click()
      await p.getByLabel('Find student work').fill(person)
      await button(p, 'Refresh roster').click()
    }
    await review(ta, assignment)
    const [download] = await Promise.all([
      ta.waitForEvent('download'),
      button(ta, 'Download motion.pdf').click(),
    ])
    assert.deepEqual(readFileSync(await download.path()), pdf)
    await ta.locator('input[name=score]').fill('18')
    await ta.locator('textarea[name=feedback]').fill('Good trajectory analysis.')
    await button(ta, 'Save mark').click()
    await ta.locator('option').filter({ hasText: '18 / 20 · Saved' }).waitFor({ state: 'attached' })
    await s.reload()
    await s.getByText(/Awaiting release/).waitFor()
    assert.equal(await s.getByText('Good trajectory analysis.').count(), 0)
    await review(d, assignment)
    await button(d, 'Publish grades · 18 / 20').click()
    await d.locator('.tw-success').filter({ hasText: 'Good trajectory analysis.' }).waitFor()
    await s.reload()
    await s.getByText('Good trajectory analysis.').waitFor()
    assert.equal(await s.locator('.tw-note strong').innerText(), 'Score · 18 / 20')
    await s.screenshot({
      path: fileURLToPath(new URL('../../tmp/p5-coursework.png', import.meta.url)),
      fullPage: true,
    })
    await s.setViewportSize({ width: 360, height: 810 })
    assert.ok(
      await s.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'No horizontal overflow on mobile',
    )
    await task(s, quiz).click()
    await button(s, 'Start quiz').click()
    await s.getByLabel('One', { exact: true }).check()
    await s.getByText('Saved on server').waitFor()
    await s.context().setOffline(true)
    await s.getByLabel('Two', { exact: true }).check()
    await s.getByText(/Connection interrupted/).waitFor()
    await s.context().setOffline(false)
    await s.getByText('Saved on server').waitFor()
    await s.reload()
    await s.getByText('Saved on server').waitFor()
    assert.equal(await s.getByLabel('Two', { exact: true }).isChecked(), true)
    await button(s, 'Submit quiz').click()
    await button(s, 'Confirm submission').click()
    await s.getByText(/Receipt · /).waitFor()
    await review(d, quiz)
    await button(d, 'Publish grades · 1 / 1').click()
    await d.locator('.tw-success').filter({ hasText: '1 / 1' }).waitFor()
    await s.reload()
    await s.locator('.tw-note').filter({ hasText: 'Score · 1 / 1' }).waitFor()
    assert.equal(
      await s.getByText(/Correct answer:/).count(),
      0,
      'Keys stay private while classmates can attempt the quiz',
    )
    await s.getByRole('button', { name: /^Updates/ }).click()
    await button(s, 'Mark as read').first().click()
    await s.locator('.tw-review').getByText('Read', { exact: true }).first().waitFor()
    await button(ta, 'Attendance').click()
    await button(ta, 'Mark unrecorded present').click()
    await button(ta, 'Save attendance').click()
    await ta.getByText('Attendance saved.').waitFor()
    const mark = ta.getByLabel('Attendance for ' + person)
    await mark.selectOption('LATE')
    await ta.getByLabel('Correction reason').fill('Arrival checked against lab register')
    await button(ta, 'Save attendance').click()
    await ta.getByLabel('Correction reason').waitFor({ state: 'detached' })
    await button(s, 'Attendance').click()
    const lab = s.getByRole('combobox', { name: 'Meeting' })
    await lab.locator('option').first().waitFor({ state: 'attached' })
    const labIndex = await lab
      .locator('option')
      .evaluateAll((rows) => rows.findIndex((row) => row.textContent.includes('Section')))
    if (labIndex >= 0) await lab.selectOption({ index: labIndex })
    await s.locator('.tw-list .tag').filter({ hasText: 'Late' }).first().waitFor()
    assert.equal(await button(s, 'Export Excel').count(), 0)
    await button(ta, 'Export Excel').waitFor()
    await button(ta, 'Assessments').click()
    await button(ta, 'Add activity').click()
    await ta.locator('[name=kind]').selectOption('QUIZ')
    await ta.getByLabel('Submission method').selectOption('manual')
    await ta.getByLabel('Audience').selectOption({ index: 1 })
    await ta.locator('[name=title]').fill('Section quiz')
    await ta.locator('[name=maximum]').fill('12')
    await button(ta, 'Save activity').click()
    await ta.getByRole('heading', { name: 'Section quiz' }).waitFor()
    await button(ta, 'Publish quiz').click()
    await ta.getByLabel('Find student work').fill(person)
    await ta.locator('input[name=score]').fill('0')
    await button(ta, 'Save mark').click()
    await button(ta, 'Publish grades · 0 / 12').click()
    await ta.locator('.tw-success').filter({ hasText: '0 / 12' }).waitFor()
    await button(ta, 'Gradebook').click()
    await ta.locator('.tw-book tbody').getByText('0 / 12', { exact: true }).waitFor()
    await ta.setViewportSize({ width: 360, height: 810 })
    assert.ok(
      await ta.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'gradebook mobile overflow',
    )
    await ta.setViewportSize({ width: 1366, height: 930 })
    await button(s, 'Activities').click()
    await s.reload()
    await task(s, 'Section quiz').click()
    await s.locator('.tw-note strong').getByText('Score · 0 / 12').waitFor()

    const [report] = await Promise.all([d.waitForEvent('download'), button(d, 'Export Excel').click()])
    assert(report.suggestedFilename().startsWith('HNU-' + code + '-'))
    assert(report.suggestedFilename().endsWith('.xlsx'))
    const parts = unzipSync(readFileSync(await report.path()))
    const workbook = strFromU8(parts['xl/workbook.xml'])
    for (const sheet of ['Students', 'Grades', 'Attendance']) assert(workbook.includes(sheet))
    const contents = Object.values(parts)
      .map((bytes) => strFromU8(bytes))
      .join('')
    assert(contents.includes(person) && contents.includes(assignment) && contents.includes('Late'))
    assert(!contents.includes('Good trajectory analysis.'))
    await d.locator('.tw-switch a').click()
    await button(d, 'Start discussion').click()
    await d.getByLabel('Discussion title').fill('Encoder wiring')
    await d.locator('.tw-discuss textarea').fill('Which signal leads when the motor turns?')
    await button(d, 'Open discussion').click()
    await d.getByText('Encoder wiring', { exact: true }).first().waitFor()
    await s.locator('.tw-switch a').click()
    await button(s, 'Reply').first().click()
    await s.locator('.tw-discuss textarea').fill('Channel A leads in this configuration.')
    await button(s, 'Post reply').click()
    await s
      .locator('.reply')
      .filter({ hasText: 'Channel A leads in this configuration.' })
      .first()
      .waitFor()
    await d.goto(
      origin + '/teaching?group=' + new URL(ta.url()).searchParams.get('group') + '&tab=gradebook',
    )
    const row = d.locator('.tw-book tbody tr').filter({ hasText: person }).first()
    await row.getByText('0 / 12', { exact: true }).waitFor()
    await row.getByRole('link', { name: 'Enter mark' }).click()
    await d.getByLabel('Final mark out of 100').waitFor()
    await d.locator('.ar h2').filter({ hasText: person }).waitFor()
    assert.deepEqual(errors, [])
  } catch (e) {
    for (const p of pages)
      console.error(
        p.url().split('?')[0],
        (await p.locator('[role=alert]').allTextContents()).join(' ').slice(0, 240),
        (
          await p
            .locator('.tw')
            .first()
            .innerText({ timeout: 500 })
            .catch(() => '')
        ).slice(-380),
      )
    throw e
  } finally {
    await browser?.close()
    await fixture?.stop()
  }
})
