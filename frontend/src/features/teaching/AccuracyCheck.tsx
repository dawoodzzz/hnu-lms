import { useState } from 'react'
import { evaluate, readMark, type Sample, type References } from '../../shared/gradingEvaluation'

const signed = (n: number) => (n > 0 ? '+' : '') + n
export function AccuracyCheck({
  rows,
  maximum,
  version,
}: {
  rows: Sample[]
  maximum: number
  version: number
}) {
  const [refs, setRefs] = useState<References>({})
  const [threshold, setThreshold] = useState('')
  const [open, setOpen] = useState(false)
  const tolerance = readMark(threshold, maximum)
  const result = open ? evaluate(rows, refs, tolerance) : null
  function download() {
    if (!result?.count) return
    // Explicit allowlist. No roster, submission identifiers, rubric labels or private marks.
    const report = {
      guideVersion: version,
      maximumPoints: maximum,
      totalRows: rows.length,
      scored: result.scripts.length,
      compared: result.count,
      excluded: result.excluded,
      failures: result.failures,
      unreadablePDF: result.unreadable,
      unclear: result.unclear,
      scoredOrUnclear: result.attempted,
      unclearPercent: result.unclearPercent,
      totalMeanAbsoluteError: result.mean,
      largestAbsoluteError: result.largest,
      tolerance,
      aboveTolerance: result.over,
      questions: result.questions.map((q) => ({ questionNumber: q.id, meanAbsoluteError: q.mean })),
    }
    const link = document.createElement('a')
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }),
    )
    link.download = 'grading-check-v' + version + '.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  return (
    <details className="bg-accuracy" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Accuracy check</summary>
      {result && (
        <div className="bg-comparison">
          <p>
            Use marks you assigned independently. This comparison stays on this page and clears when you
            leave. It makes no AI requests and never changes grades.
          </p>
          <div className="bg-summary">
            <div>
              <b>
                {result.count} / {result.scripts.length}
              </b>
              Compared
            </div>
            <div>
              <b>{result.mean ?? '—'}</b>Mean absolute error
            </div>
            <div>
              <b>{result.largest ?? '—'}</b>Largest total error
            </div>
          </div>
          <small>
            Unclear model responses · {result.unclear} of {result.attempted}{' '}
            {result.unclearPercent !== null && '(' + result.unclearPercent + '%)'} · Unreadable PDFs ·{' '}
            {result.unreadable} · Other failures · {result.failures - result.unclear - result.unreadable}{' '}
            · Excluded · {result.excluded}
          </small>
          {result.scripts.length > 0 && (
            <>
              <div className="spread wrap">
                <label>
                  Allowed total difference
                  <input
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder={'0 – ' + maximum}
                    value={threshold}
                    aria-invalid={!!threshold && tolerance === null}
                    onChange={(e) => setThreshold(e.target.value)}
                  />
                </label>
                {threshold && tolerance === null ? (
                  <small>Enter 0 to {maximum}, up to 3 decimal places.</small>
                ) : (
                  result.over !== null && (
                    <b>
                      {result.over} of {result.count} above tolerance
                    </b>
                  )
                )}
                <button
                  type="button"
                  className="tw-light"
                  onClick={download}
                  disabled={!result.count || (!!threshold && tolerance === null)}
                >
                  Download summary
                </button>
                <button
                  type="button"
                  className="tw-link"
                  onClick={() => {
                    setRefs({})
                    setThreshold('')
                  }}
                >
                  Clear comparison
                </button>
              </div>
              {result.questions.length > 0 && (
                <div>
                  Mean absolute error by question ·{' '}
                  {result.questions.map((q) => 'Q' + q.id + ' ' + q.mean).join(' · ')}
                </div>
              )}
              <small>
                Enter all questions for each sample. Differences show the original suggestion minus your
                reference, in points. Leave unsampled rows blank.
              </small>
              <div className="bg-scroll">
                {result.scripts.map(({ row, questions, delta }) => (
                  <div key={row.id} className="bg-person">
                    <div className="spread wrap">
                      <strong>
                        {row.name} · {row.studentNo}
                      </strong>
                      {delta !== null && <b>Total difference · {signed(delta)}</b>}
                    </div>
                    <div className="bg-question-grid">
                      {questions.map((q) => (
                        <label key={q.id}>
                          Q{q.id} / {q.max}
                          <input
                            aria-label={'Reference Q' + q.id + ' for ' + row.name}
                            aria-invalid={q.invalid}
                            type="text"
                            inputMode="decimal"
                            autoComplete="off"
                            value={q.raw}
                            placeholder="Your mark"
                            onChange={(e) =>
                              setRefs({ ...refs, [row.id]: { ...refs[row.id], [q.id]: e.target.value } })
                            }
                          />
                          {q.invalid ? (
                            <small>Use 0 to {q.max}, up to 3 decimal places.</small>
                          ) : (
                            delta !== null && (
                              <small>
                                Suggested {q.score} · Δ {signed(q.difference!)}
                              </small>
                            )
                          )}
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </details>
  )
}
