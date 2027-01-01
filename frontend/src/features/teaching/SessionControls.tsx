import { useState } from 'react'
import { api } from '../../app/session'
import { fmt, useSave } from './shared'
import { LiveCode, type RegisterSession } from './CheckIn'

type Props = {
  path: string
  meetingId: string
  day: string
  today: string
  session?: RegisterSession
  campus: string
  title: string
  count: string
  hasMarks: boolean
  dirty: boolean
  reload: () => Promise<void>
}
export function SessionControls({
  path,
  meetingId,
  day,
  today,
  session,
  campus,
  title,
  count,
  hasMarks,
  dirty,
  reload,
}: Props) {
  const save = useSave()
  const [option, choose] = useState<'SMART' | 'SKIPPED' | 'MANUAL'>()
  const [minutes, setMinutes] = useState('10')
  const [late, setLate] = useState('5')
  const mode = session?.mode ?? 'MANUAL'
  const current = option ?? mode
  const ready = day === today && campus !== 'DISABLED'
  const invalid =
    Number(minutes) < 1 ||
    Number(minutes) > 120 ||
    !Number.isInteger(+minutes) ||
    +late < 0 ||
    !Number.isInteger(+late) ||
    +late >= +minutes
  const submit = (action: 'MANUAL' | 'SKIPPED' | 'SMART' | 'END') =>
    void save.run(
      async () => {
        await api(path + '/attendance/session', undefined, {
          action,
          meetingId,
          heldOn: day,
          revision: session?.revision ?? 0,
          ...(action === 'SMART'
            ? { minutes: Number(minutes), lateAfter: Number(late) || null }
            : action === 'SKIPPED'
              ? { confirm: hasMarks }
              : {}),
        })
        choose(undefined)
        await reload()
      },
      action === 'END' ? 'Check-in closed. Review the register below.' : 'Attendance settings saved.',
    )
  return (
    <div className="att-panel">
      <div className="spread wrap">
        <h3>Attendance mode</h3>
        <span className="att-status">
          {session?.open
            ? 'Live check-in'
            : mode === 'SKIPPED'
              ? 'Excluded from reports'
              : mode === 'SMART'
                ? 'Check-in closed'
                : 'Manual register'}
        </span>
      </div>
      <div className="att-modes" role="group" aria-label="Attendance mode">
        {(
          [
            ['MANUAL', 'Manual'],
            ['SMART', 'Smart QR'],
            ['SKIPPED', 'No attendance'],
          ] as const
        ).map(([key, name]) => (
          <button
            key={key}
            aria-pressed={current === key}
            disabled={save.busy || dirty}
            onClick={() => choose(key === mode ? undefined : key)}
          >
            {name}
          </button>
        ))}
      </div>
      {dirty && <small>Save or discard your edits before switching modes.</small>}
      {current === 'SMART' && !session?.open && (
        <>
          {!ready ? (
            <p className="att-alert">
              {day !== today
                ? 'Smart check-in is available on the scheduled day only. Choose a meeting for today.'
                : 'Campus verification is unavailable. Use the manual register.'}
            </p>
          ) : (
            <>
              <div className="tw-fields">
                <label>
                  Check-in window (minutes)
                  <input
                    type="number"
                    min={1}
                    max={120}
                    value={minutes}
                    onChange={(e) => setMinutes(e.target.value)}
                  />
                </label>
                <label>
                  Late after (minutes, 0 to disable)
                  <input
                    type="number"
                    min={0}
                    max={119}
                    value={late}
                    onChange={(e) => setLate(e.target.value)}
                  />
                </label>
              </div>
              <small>
                Each code lasts 15 seconds. Students must be inside the HNU campus.{' '}
                {campus === 'PILOT' ? 'Pilot boundary · ' : ''}
                <a href="https://www.openstreetmap.org/way/1225604018" target="_blank" rel="noreferrer">
                  © OpenStreetMap contributors
                </a>
              </small>
              {invalid && (
                <p className="form-error">
                  Choose a window of 1–120 minutes and an earlier late cutoff.
                </p>
              )}
              <div>
                <button
                  className="primary"
                  disabled={invalid || save.busy || dirty}
                  onClick={() => submit('SMART')}
                >
                  {mode === 'SMART' ? 'Reopen check-in' : 'Start smart attendance'}
                </button>
              </div>
            </>
          )}
          {session?.closesAt && (
            <small>
              Last window ended {fmt(session.closedAt ?? session.closesAt)}. Earlier marks are preserved.
            </small>
          )}
        </>
      )}
      {current === 'MANUAL' && mode !== 'MANUAL' && (
        <div className="spread wrap">
          <span>Close any open QR and keep the recorded marks for this date.</span>
          <button className="primary" disabled={save.busy || dirty} onClick={() => submit('MANUAL')}>
            Use manual register
          </button>
        </div>
      )}
      {current === 'SKIPPED' && mode !== 'SKIPPED' && (
        <div className="spread wrap">
          <span>
            Exclude {day} from every student’s report.{' '}
            {hasMarks
              ? 'Existing marks will be kept and restored if you switch back.'
              : 'No absences will be recorded.'}
          </span>
          <button className="primary" disabled={save.busy || dirty} onClick={() => submit('SKIPPED')}>
            Confirm no attendance
          </button>
        </div>
      )}
      {session?.open && (
        <LiveCode
          session={session}
          path={path}
          reload={reload}
          title={title}
          count={count}
          end={() => submit('END')}
          disabled={save.busy}
        />
      )}
      {save.feedback}
    </div>
  )
}
