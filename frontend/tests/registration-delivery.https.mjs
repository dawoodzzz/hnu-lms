// Local, isolated stage only. Exercise a lost response and the actual background SMTP worker.
import { request } from 'playwright-core'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
const { TOTP } = createRequire(new URL('../../backend/package.json', import.meta.url))('otpauth')
const read = (name) =>
  readFileSync(new URL('../../deploy/.state/security/' + name, import.meta.url), 'utf8').trim()
const { ORIGIN: origin, MAIL_PORT: mail } = parseEnv(read('release.env'))
assert.equal(origin, 'https://localhost:8447')
assert.equal(mail, '18030')
const base = origin + '/api/v1'
const sessions = []
async function login(email, password, admin = false) {
  const c = await request.newContext({ ignoreHTTPSErrors: true, extraHTTPHeaders: { Origin: origin } })
  sessions.push(c)
  let res = await c.post(base + '/auth/login', { data: { email, password } })
  if (admin) {
    assert.equal(res.status(), 202)
    const { challenge } = await res.json()
    const otp = new TOTP({ secret: read('isolated-fa1.key') })
    res = await c.post(base + '/auth/mfa/verify', { data: { challenge, code: otp.generate() } })
  }
  assert.equal(res.status(), 200)
  const headers = { Authorization: 'Bearer ' + (await res.json()).accessToken }
  return async (path, body, status = 200) => {
    const response = body
      ? await c.post(base + path, { headers, data: body })
      : await c.get(base + path, { headers })
    assert.equal(response.status(), status)
    return (await response.json()).data
  }
}
try {
  const [, , email, password] = read('Team-Accounts.txt')
    .split(/\r?\n/)
    .filter((s) => s.includes('@hnu.test'))[4]
    .split(' | ')
  const student = await login(email, password)
  const admin = await login('ise.pilot.fa1@hnu.test', read('settings/demo'), true)
  const [term] = await student('/me/terms')
  const { offerings } = await student('/me/registration-preview?termId=' + term.id)
  const { offeringId } = offerings.find((o) => o.course.code === 'LAB402' && o.eligible)
  const input = { termId: term.id, offeringId, requestKey: randomUUID() }
  const submit = () => student('/me/registration-requests', input, 201)
  const { id } = await submit()
  assert.equal((await submit()).id, id)
  const decision = { decision: 'REJECT', note: 'Delivery test ' + randomUUID() }
  const review = () => admin('/admin/registration-requests/' + id + '/decision', decision)
  await review()
  assert.equal((await review()).status, 'REJECTED')
  const messages = await student('/me/registration-requests/notices')
  const matches = messages.filter((m) => m.reason === decision.note)
  assert.equal(matches.length, 1)
  let arrived = false
  for (let i = 0; i < 22 && !arrived; i++) {
    const result = await (await fetch('http://127.0.0.1:' + mail + '/api/v1/messages?limit=100')).json()
    arrived = result.messages.some(
      (m) => m.MessageID?.includes(matches[0].id) && m.Subject === 'HNU registration update',
    )
    if (!arrived) await wait(1000)
  }
  assert.ok(arrived, 'Expected a local Mailpit message with the durable notice ID')
  console.log('Local HTTPS retry and Mailpit delivery verified.')
} finally {
  for (const c of sessions) {
    await c.post(base + '/auth/logout', { data: {} })
    await c.dispose()
  }
}
