import { test } from 'node:test'
import assert from 'node:assert/strict'
import { evaluate, readMark } from '../src/shared/gradingEvaluation.ts'

// Fixed, fictional pairs test the arithmetic only. None are claims about model accuracy.
const scored = (id, awards, extra = {}) => ({
  id,
  decision: 'READY',
  stale: false,
  issue: null,
  suggested: awards.reduce((a, b) => a + b, 0),
  breakdown: awards.map((awarded, i) => ({
    id: ['1.1', '1.2', '2.1'][i],
    awarded,
    points: [3, 2, 5][i],
  })),
  ...extra,
})
const failed = (issue) => ({
  id: issue,
  issue,
  decision: 'FAILED',
  suggested: null,
  breakdown: [],
  stale: false,
})
const samples = [
  scored('English · F = ma, 8 N', [3, 2, 5]),
  scored('الحل بطريقة بديلة', [3, 1, 5], { decision: 'PUBLISHED', reviewed: 7 }),
  scored('Partial credit · sign error', [1, 1, 2.5]),
  scored('إجابة خاطئة بالكامل', [0, 0, 0]),
  failed('pdf'),
  failed('unclear'),
  failed('quota'),
  failed('blocked'),
  scored('Replaced PDF', [1, 1, 1], { stale: true }),
  scored('Discarded', [1, 1, 1], { decision: 'DISCARDED' }),
  scored('Cancelled', [1, 1, 1], { decision: 'CANCELLED' }),
]
const references = Object.fromEntries(
  [
    [5, 5],
    [5, 4],
    [2, 3],
    [0, 0],
  ].map(([a, b], i) => [samples[i].id, { 1: String(a), 2: String(b) }]),
)
test('Opposing differences cannot hide question errors. Real zero and partial credit count.', () => {
  const summary = evaluate(samples, references, 0.25)
  assert.equal(summary.count, 4)
  assert.equal(summary.mean, 0.125)
  assert.equal(summary.largest, 0.5)
  assert.equal(summary.over, 1)
  assert.deepEqual(summary.questions, [
    { id: '1', mean: 0.25 },
    { id: '2', mean: 0.375 },
  ])
  assert.equal(summary.scripts[1].delta, 0)
  assert.equal(summary.scripts[1].questions[0].difference, -1)
  assert.equal(summary.scripts[3].delta, 0)
  assert.equal(summary.unclearPercent, 20)
  assert.equal(summary.unreadable, 1)
  assert.equal(summary.failures, 4)
  assert.equal(summary.excluded, 3)
  assert.equal(evaluate(samples, references, 0.5).over, 0)
})
test('Empty or incomplete samples and failures are never assigned zeros', () => {
  const a = evaluate(samples, { [samples[0].id]: { 1: '0' }, [samples[1].id]: { 1: '6', 2: '4' } }, null)
  assert.equal(a.count, 0)
  assert.equal(a.scripts[1].questions[0].invalid, true)
  for (const field of ['mean', 'largest', 'over']) assert.equal(a[field], null)
  assert.equal(evaluate([failed('pdf')], {}, 0).unclearPercent, null)
  assert.equal(evaluate(samples, references, null).over, null)
  for (const v of ['', ' ', '-1', '1.1111', 'Infinity', 'NaN', '0x1', '1e0', '2.001'])
    assert.equal(readMark(v, 2), null)
  assert.equal(readMark('0', 2), 0)
  assert.equal(readMark('1.125', 2), 1.125)
})
