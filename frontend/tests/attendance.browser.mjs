// Full React/Express/PostgreSQL loop on a temporary schema. Only the camera and location are simulated.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { startPortal } from '../../backend/tests/portal-fixture.mjs'
const button = (p, name) => p.getByRole('button', { name, exact: true })
test('Doctor, TA and mobile student use a dated QR register', async () => {
  const fixture = await startPortal()
  const errors = []
  let browser
  try {
    const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Cairo' }).format(new Date())
    await fixture.openTeaching(new Date(day).getUTCDay() || 7)
    browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome', headless: true })
    const login = async (handle, mobile = false) => {
      const p = await browser.newPage({
        viewport: mobile ? { width: 375, height: 820 } : { width: 1366, height: 900 },
        timezoneId: 'America/New_York',
        permissions: ['geolocation'],
        geolocation: { latitude: 29.87052, longitude: 31.31688, accuracy: 8 },
      })
      p.setDefaultTimeout(11000)
      p.on('pageerror', (err) => errors.push(err.message))
      await p.goto(fixture.origin + '/teaching')
      await p.locator('[name=email]').fill(handle + '@hnu.test')
      await p.locator('[name=password]').fill(process.env.HNU_DEMO_PASSWORD)
      await button(p, 'Sign in').click()
      const select = p.getByLabel('Course and group')
      const option = select.locator('option').filter({ hasText: 'TST777' })
      await option.waitFor({ state: 'attached' })
      await select.selectOption(await option.getAttribute('value'))
      await button(p, 'Attendance').click()
      await button(p, 'Refresh register').waitFor()
      return p
    }
    const d = await login('nour'),
      s = await login('2026-01-03-00001', true),
      ta = await login('hana.ta')
    const choose = async (p, mode) => button(p, mode).click()
    await choose(d, 'No attendance')
    await choose(d, 'Confirm no attendance')
    await d.getByText(/No attendance required on/).waitFor()
    await d.reload()
    await d.getByText(/No attendance required on/).waitFor()
    const date = d.getByLabel('Class date')
    await date.selectOption({ index: 1 })
    await button(d, 'Mark unrecorded present').waitFor()
    await date.selectOption({ index: 0 })
    await choose(d, 'Manual')
    await choose(d, 'Use manual register')
    await button(d, 'Mark unrecorded present').waitFor()
    await choose(d, 'Smart QR')
    await choose(d, 'Start smart attendance')
    const qr = d.locator('.att-screen img')
    await qr.waitFor()
    await choose(d, 'Show full screen')
    await d.getByRole('dialog').getByRole('img').waitFor()
    assert.equal(await d.getByRole('dialog').getByText(/00001/).count(), 0)
    await choose(d, 'Back to register')
    await choose(s, 'Refresh register')
    await button(s, 'Scan attendance').waitFor()
    await s.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        throw new DOMException('No camera', 'NotAllowedError')
      }
    })
    await choose(s, 'Scan attendance')
    await s.getByRole('alert').filter({ hasText: 'Camera unavailable' }).waitFor()
    await choose(s, 'No camera? Request review')
    await s
      .getByText(/Awaiting staff review/)
      .first()
      .waitFor()
    await button(ta, 'Refresh register').click()
    await choose(ta, 'Review requests')
    await ta.getByText(/Camera unavailable/).waitFor()
    assert(await button(ta, 'Mark unrecorded present').isDisabled())
    const capture = async () => {
      await qr.waitFor()
      const src = await qr.getAttribute('src')
      assert.ok(src?.startsWith('data:image/png'))
      await s.evaluate(async (src) => {
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 640
        const ctx = canvas.getContext('2d')
        const img = new Image()
        img.src = src
        await img.decode()
        // Feed the exact image the doctor sees through an actual MediaStream.
        navigator.mediaDevices.getUserMedia = async () => {
          const stream = canvas.captureStream(12)
          const id = setInterval(() => {
            if (!stream.active) clearInterval(id)
            else ctx.drawImage(img, 0, 0)
          }, 80)
          window.lastCamera = stream
          return stream
        }
      }, src)
      await choose(s, 'Scan attendance')
    }
    // Wait for the previous image to be replaced, rather than sleeping for a guessed duration.
    const firstImage = await qr.getAttribute('src')
    await d.waitForFunction(
      (old) => {
        const next = document.querySelector('.att-screen img')?.src
        return !!next && next !== old
      },
      firstImage,
      { timeout: 21000 },
    )
    await s.route('**/attendance/check-in', (route) => route.abort('internetdisconnected'), { times: 1 })
    await capture()
    await s.getByRole('alert').filter({ hasText: 'Retry' }).waitFor()
    await s.context().setGeolocation({ latitude: 30.03, longitude: 31.31, accuracy: 8 })
    await capture()
    await s.getByText(/Outside the campus boundary/).waitFor()
    assert.equal(await s.evaluate(() => window.lastCamera.active), false)
    await s.context().setGeolocation({ latitude: 29.87052, longitude: 31.31688, accuracy: 8 })
    await capture()
    await s.getByText(/Attendance recorded · Present/).waitFor()
    assert.equal(await s.evaluate(() => window.lastCamera.active), false)
    await d.getByText('1 of 1 recorded', { exact: true }).waitFor()
    assert.equal(await s.locator('.att-stats strong').first().innerText(), '1')
    for (const p of [s, d, ta])
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (process.env.ATTENDANCE_PREVIEW === '1') {
      await d.screenshot({ path: '../tmp/att-doctor.png', fullPage: true })
      await s.evaluate(() => window.scrollTo(0, 0))
      await s.screenshot({ path: '../tmp/att-student.png', fullPage: true })
    }
    await choose(d, 'End attendance')
    await button(d, 'Reopen check-in').waitFor()
    await choose(d, 'Manual')
    await choose(d, 'Use manual register')
    await d.getByText('Manual register', { exact: true }).waitFor()
    await choose(d, 'No attendance')
    await choose(d, 'Confirm no attendance')
    await d.getByText(/No attendance required on/).waitFor()
    await choose(s, 'Refresh register')
    await s.getByText(/No attendance required on/).waitFor()
    assert.equal(await s.locator('.att-stats strong').first().innerText(), '0')
    await choose(d, 'Manual')
    await choose(d, 'Use manual register')
    await d.getByText('1 of 1 recorded', { exact: true }).waitFor()
    assert.deepEqual(errors, [])
  } finally {
    await browser?.close()
    await fixture.stop()
  }
})
