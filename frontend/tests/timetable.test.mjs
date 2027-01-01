import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DAY, stamp } from '../src/shared/academic.ts'
import {
  dateRange,
  minutes,
  placeMeetings,
  timeWindow,
  weekOf,
  weekStart,
} from '../src/shared/timetable.ts'

const meeting = (weekday, startsAt, endsAt) => ({ weekday, startsAt, endsAt })
test('Schedule uses Saturday through Friday and respects partial terms across New Year', () => {
  const day = stamp('2026-12-29')
  assert.equal(weekStart(day), stamp('2026-12-26'))
  const slots = [
    meeting(3, '08:00', '09:00'),
    meeting(7, '12:00', '14:00'),
    meeting(7, '09:00', '10:00'),
    meeting(6, '08:00', '12:00'),
  ]
  const week = weekOf(day, stamp('2026-12-27'), day, slots)
  assert.equal(week[6].day, stamp('2027-01-01'))
  assert.deepEqual(
    week.map((d) => d.enabled),
    [false, true, true, true, false, false, false],
  )
  assert.deepEqual(
    week.map((d) => d.meetings.length),
    [0, 2, 0, 0, 0, 0, 0],
  )
  assert.deepEqual(week[1].meetings, [slots[2], slots[1]])
  assert.equal(dateRange(week[0].day, week[6].day), 'Dec 26, 2026 – Jan 1, 2027')
  assert.equal(dateRange(day + 4 * DAY, day + 10 * DAY), 'January 2 – 8, 2027')
})
test('The time axis covers early, fractional and late classes without extra full hours', () => {
  assert.equal(minutes('08:30:00'), 510)
  assert.deepEqual(timeWindow([meeting(1, '07:30:00', '09:15:00'), meeting(3, '19:55', '21:00')]), {
    first: 7,
    last: 21,
  })
  assert.deepEqual(timeWindow([meeting(2, '08:59', '09:01')]), { first: 8, last: 10 })
})
test('Overlapping and adjacent classes share only the columns they need', () => {
  const slots = [
    ['08:00', '10:00'],
    ['09:00', '11:00'],
    ['09:15', '09:45'],
    ['10:00', '10:30'],
    ['11:00', '11:45'],
  ]
  assert.deepEqual(
    placeMeetings(slots.map(([s, e]) => meeting(7, s, e))).map((m) => [m.lane, m.columns]),
    [
      [0, 3],
      [1, 3],
      [2, 3],
      [0, 3],
      [0, 1],
    ],
  )
})
