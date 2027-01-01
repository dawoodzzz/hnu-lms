import { RegistrationReport } from './RegistrationReport'
import { useState } from 'react'
import { api, message, queries } from '../../../app/session'
import { adminKey, useAdmin, useRead } from '../shared'
import { Result } from '../../../shared/ui'
import { nameOf, type Context } from './model'
import '../../../styles/imports.css'

type Grade = { code: string; minPct: number | string | null; points: number | string; gpaMode?: string }
type Scale = { bands: (Grade & { version: number })[]; defaults: Grade[] }

export function Readiness({ ctx }: { ctx: Context }) {
  const { user } = useAdmin()
  const { data, faculty, policy } = ctx
  const [version, choose] = useState(0)
  const [editing, edit] = useState(false),
    [busy, setBusy] = useState(false)
  const [err, setError] = useState(''),
    [notice, setNotice] = useState('')
  const query = useRead<Scale>(user.id, '/admin/academic/scales?facultyId=' + faculty.id)
  const versions = [...new Set(query.data?.bands.map((b) => b.version))]
  const selected = version || policy?.scaleVersion || versions[0] || 0
  const rows =
    selected === 0
      ? query.data?.defaults
      : query.data?.bands
          .filter((b) => b.version === selected && b.minPct !== null)
          .sort((a, b) => Number(b.minPct) - Number(a.minPct))
  const groups = data.groups.filter((g) => g.state === 'OPEN' || g.state === 'DRAFT')
  const checks = groups.map((g) => {
    const issues: string[] = []
    if (!data.staff.some((d) => d.id === g.doctorId && d.role === 'DOCTOR' && d.state === 'ACTIVE'))
      issues.push('Choose an active doctor')
    if (!g.meetings.some((m) => !m.sectionId && m.kind !== 'EXAM')) issues.push('Add a group meeting')
    for (const s of g.sections) {
      if (
        !s.assistants.some((a) =>
          data.staff.some((u) => u.id === a.taId && u.state === 'ACTIVE' && u.role === 'TA'),
        )
      )
        issues.push('Assign a TA to section ' + s.sectionCode)
      if (!g.meetings.some((m) => m.sectionId === s.id && m.kind !== 'EXAM'))
        issues.push('Schedule section ' + s.sectionCode)
    }
    return { group: g, issues }
  })
  const missing = checks.filter((c) => c.issues.length)
  return (
    <div className="imp">
      <section className="surface a-panel">
        <div className="ac-heading">
          <h2>Teaching readiness</h2>
          <span className="tag ac-ready">
            {groups.length - missing.length} of {groups.length} scheduled
          </span>
        </div>
        {!policy ? (
          <p>Configure the faculty term under Terms.</p>
        ) : (
          <>
            <div className="imp-metrics">
              <div>
                <strong>{groups.filter((g) => g.state === 'OPEN').length}</strong>
                <span>Open groups</span>
              </div>
              <div>
                <strong>{groups.filter((g) => g.state === 'DRAFT').length}</strong>
                <span>Draft groups</span>
              </div>
              <div>
                <strong>{missing.length}</strong>
                <span>Need attention</span>
              </div>
            </div>
            <p>
              Credit limits · {policy.lowLimit} / {policy.standardLimit} / {policy.highLimit} · New
              students {policy.entrantLimit ?? 'Unset'} · Improvement{' '}
              {policy.allowImprovement ? 'allowed' : 'off'}
            </p>
            <p>
              GPA cutoffs · {policy.lowCutoff} and {policy.highCutoff} · Assigned scale{' '}
              {policy.scaleVersion}
            </p>
            {missing.map(({ group, issues }) => (
              <div className="imp-line" key={group.id}>
                <b>{nameOf(group, data)}</b>
                <span>{issues.join(' · ')}</span>
                <button className="link" onClick={() => ctx.edit({ kind: 'groups', row: group })}>
                  Edit group
                </button>
              </div>
            ))}
            {!groups.length ? (
              <p>Add teaching groups first.</p>
            ) : (
              !missing.length && <p>All groups have teaching staff and meeting times.</p>
            )}
          </>
        )}
      </section>
      {policy && <RegistrationReport key={policy.id} id={policy.id} />}
      <section className="surface a-panel">
        <div className="ac-heading">
          <h2>Grade scales</h2>
          <div className="row wrap">
            {versions.length > 0 && (
              <select
                value={selected}
                aria-label="View grade scale"
                disabled={editing}
                onChange={(e) => choose(Number(e.target.value))}
              >
                {versions.map((v) => (
                  <option value={v} key={v}>
                    Version {v}
                    {v === policy?.scaleVersion ? ' · In use' : ''}
                  </option>
                ))}
              </select>
            )}
            {!editing && (
              <button
                className="primary"
                onClick={() => {
                  edit(true)
                  setNotice('')
                  setError('')
                }}
              >
                New scale version
              </button>
            )}
          </div>
        </div>
        <Result query={query}>
          <p>
            {editing
              ? 'Set the minimum percentage and points for each grade. A new version preserves existing results.'
              : 'Assign a saved version in Terms before placing students. Earlier scales remain available for imported results.'}
          </p>
          {notice && (
            <p role="status" className="a-success">
              {notice}
            </p>
          )}
          {err && (
            <p className="form-error" role="alert">
              {err}
            </p>
          )}
          <form
            key={selected + String(editing)}
            onSubmit={async (e) => {
              e.preventDefault()
              if (!editing || busy) return
              const form = new FormData(e.currentTarget)
              const values = rows?.map((r, i) => ({
                code: r.code,
                minPct: Number(form.get('pct' + i)),
                points: Number(form.get('points' + i)),
              }))
              try {
                setBusy(true)
                setError('')
                await api('/admin/academic/scales?facultyId=' + faculty.id, undefined, {
                  bands: values,
                  DE: form.get('DE'),
                  Abs: form.get('Abs'),
                })
                await queries.invalidateQueries({ queryKey: adminKey(user.id) })
                choose((versions[0] ?? 0) + 1)
                edit(false)
                setNotice('Scale saved. Existing terms keep their assigned version.')
              } catch (e) {
                setError(message(e))
              } finally {
                setBusy(false)
              }
            }}
          >
            <div className="imp-grade">
              <b>Grade</b>
              <b>Minimum %</b>
              <b>Points</b>
            </div>
            {rows?.map((r, i) => (
              <div className="imp-grade" key={r.code}>
                <strong>{r.code}</strong>
                {editing ? (
                  <>
                    <input
                      aria-label={r.code + ' minimum percentage'}
                      required
                      name={'pct' + i}
                      type="number"
                      min={0}
                      max={100}
                      step={0.01}
                      defaultValue={Number(r.minPct)}
                    />
                    <input
                      aria-label={r.code + ' points'}
                      required
                      name={'points' + i}
                      type="number"
                      min={0}
                      max={4}
                      step={0.01}
                      defaultValue={r.points}
                    />
                  </>
                ) : (
                  <>
                    <span>{Number(r.minPct).toFixed(2)}</span>
                    <span>{Number(r.points).toFixed(2)}</span>
                  </>
                )}
              </div>
            ))}
            <div className="tw tw-form">
              <h3>Special outcomes</h3>
              <small>
                W is excluded. IC and CO keep the GPA pending. Retakes use the highest counted grade.
                Final percentages round to two decimals before the threshold check.
              </small>
              <div className="tw-fields">
                {['DE', 'Abs'].map((code) => {
                  const mode =
                    query.data?.bands.find((b) => b.version === selected && b.code === code)?.gpaMode ??
                    'PENDING'
                  return (
                    <label key={code}>
                      {code === 'DE' ? 'Denied (DE)' : 'Absent (Abs)'}
                      <select name={code} defaultValue={mode} disabled={!editing}>
                        <option value="PENDING">Pending resolution</option>
                        <option value="EXCLUDE">Exclude from GPA</option>
                        <option value="COUNT">Count as zero</option>
                      </select>
                    </label>
                  )
                })}
              </div>
            </div>
            {editing && (
              <div className="imp-confirm">
                <button
                  type="button"
                  className="link"
                  disabled={busy}
                  onClick={() => {
                    edit(false)
                    setError('')
                  }}
                >
                  Cancel
                </button>
                <button className="primary" disabled={busy}>
                  Save new scale
                </button>
              </div>
            )}
          </form>
        </Result>
      </section>
    </div>
  )
}
