import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  grade,
  termName,
  stamp,
  groupFeed,
  upcoming,
  hoursByPeriod,
  cairoNow,
  safeLink,
} from '../src/shared/academic.ts'
const term = {
  startsOn: '2026-09-20T00:00:00Z',
  endsOn: '2027-01-21T00:00:00Z',
  startYear: 2026,
  season: 'FALL',
}
const slots = [1, 2, 3].map((weekday) => ({ weekday, startsAt: '09:00:00', endsAt: '11:00:00' }))
test('Cairo time and term dates do not depend on the browser timezone', () => {
  assert.deepEqual(cairoNow(new Date('2026-12-24T23:37:00Z')), {
    today: stamp('2026-12-25'),
    time: '01:37',
  })
  assert.equal(termName({ ...term, season: 'SPRING', startsOn: '2027-02-01' }), 'Spring 2027')
  assert.equal(termName({ season: 'SUMMER', startYear: 2025 }), 'Summer 2026')
})
test('Calendar includes concurrent meetings and excludes finished and out-of-term slots', () => {
  const now = { today: stamp('2026-12-21'), time: '12:00' }
  assert.equal(upcoming(slots, term, null, now)[0].slot.weekday, 2)
  assert.equal(upcoming([...slots, ...slots], term, now.today, now).length, 2)
  assert.deepEqual(upcoming(slots, term, null, { ...now, today: stamp('2027-01-23') }), [])
  assert.deepEqual(upcoming(slots, term, stamp('2026-09-14'), now), [])
})
test('Weekly and monthly totals include every meeting and partial months', () => {
  assert.deepEqual(
    hoursByPeriod(slots, term, false).map((x) => x.hours),
    [12, 24, 26, 28, 18],
  )
  assert.deepEqual(
    hoursByPeriod([...slots, { weekday: 1, startsAt: '12:30', endsAt: '14:00' }], term, true).map(
      (x) => x.hours,
    ),
    [0, 3.5, 2, 2, 0, 0, 0],
  )
})
test('A published zero and a special grade differ from unpublished results', () => {
  assert.equal(grade({ publishedAt: null, status: 'ENROLLED', percentage: 0 }), 'Not published')
  assert.equal(
    grade({ publishedAt: '2026-01-01', percentage: 0, band: { code: 'F', points: 0 } }),
    'F · 0 / 100 · 0.00 pts',
  )
  assert.equal(
    grade({ publishedAt: '2026-01-01', percentage: null, band: { code: 'IC', points: 0 } }),
    'IC · 0.00 pts',
  )
})
test('Posts are sorted, replies stay with their parent, and links must use HTTP(S)', () => {
  const rows = groupFeed([
    { kind: 'REPLY', parentId: '1', id: '3' },
    { kind: 'DISCUSSION', id: '1', publishedAt: '2026-10-01' },
    { kind: 'MATERIAL', id: '2', publishedAt: '2026-12-01' },
  ])
  assert.deepEqual(
    rows.map((p) => p.id),
    ['2', '1'],
  )
  assert.equal(rows[1].replies[0].id, '3')
  assert.equal(safeLink('javascript:alert(1)'), null)
  assert.equal(safeLink('https://hnu.test/notes'), 'https://hnu.test/notes')
})
