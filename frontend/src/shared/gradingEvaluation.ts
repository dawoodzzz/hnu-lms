export type Sample = {
  id: string
  name: string
  studentNo: string
  decision: string
  issue: string | null
  stale: boolean
  suggested: number | null
  breakdown: { id: string; points: number; awarded: number }[]
}
export type References = Record<string, Record<string, string>>
const units = (n: number) => Math.round(1000 * n)
const points = (n: number) => Math.round(n) / 1000
export function readMark(value: string, maximum: number) {
  if (!/^(?:\d+(?:\.\d{1,3})?|\.\d{1,3})$/.test(value.trim())) return null
  const mark = Number(value)
  return mark <= maximum ? mark : null
}
function groupQuestions(row: Sample) {
  const questions = new Map<string, { max: number; score: number }>()
  for (const c of row.breakdown) {
    const key = c.id.split('.')[0]!
    const totals = questions.get(key) ?? { max: 0, score: 0 }
    totals.max += units(c.points)
    totals.score += units(c.awarded)
    questions.set(key, totals)
  }
  return [...questions].map(([id, q]) => ({ id, max: points(q.max), score: points(q.score) }))
}

// Compare complete, independently marked scripts. Never use the edited or published mark as a reference.
export function evaluate(rows: Sample[], references: References, tolerance: number | null) {
  const current = rows.filter((r) => !r.stale && ['READY', 'PUBLISHED', 'FAILED'].includes(r.decision))
  const failures = current.filter((r) => r.decision === 'FAILED')
  const unclear = failures.filter((r) => r.issue === 'unclear').length
  const unreadable = failures.filter((r) => r.issue === 'pdf').length
  const scored = current.filter(
    (r) => r.decision !== 'FAILED' && r.suggested !== null && r.breakdown.length,
  )
  const attempted = scored.length + unclear
  const perQuestion = new Map<string, number>()
  const differences: number[] = []
  const scripts = scored.map((row) => {
    const questions = groupQuestions(row).map((q) => {
      const raw = references[row.id]?.[q.id] ?? ''
      const mark = readMark(raw, q.max)
      return {
        ...q,
        raw,
        invalid: raw !== '' && mark === null,
        difference: mark === null ? null : points(units(q.score) - units(mark)),
      }
    })
    let delta: number | null = null
    if (questions.every((q) => q.difference !== null)) {
      let total = 0
      for (const q of questions) {
        const diff = units(q.difference!)
        total += diff
        perQuestion.set(q.id, (perQuestion.get(q.id) ?? 0) + Math.abs(diff))
      }
      delta = points(total)
      differences.push(Math.abs(total))
    }
    return { row, questions, delta }
  })
  const count = differences.length
  return {
    scripts,
    count,
    unclear,
    unreadable,
    excluded: rows.length - current.length,
    failures: failures.length,
    attempted,
    unclearPercent: attempted ? Math.round((1000 * unclear) / attempted) / 10 : null,
    mean: count ? points(differences.reduce((s, n) => s + n, 0) / count) : null,
    largest: count ? points(Math.max(...differences)) : null,
    over: count && tolerance !== null ? differences.filter((x) => x > units(tolerance)).length : null,
    questions: [...perQuestion].map(([id, sum]) => ({ id, mean: points(sum / count) })),
  }
}
