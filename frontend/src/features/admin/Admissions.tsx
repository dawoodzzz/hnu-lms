import { useState } from 'react'
import type { FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Icon } from '../../shared/ui'
import type { AdmissionInput, AdmissionResult } from '../../shared/contracts'
import { adminError, field, FacultyFields, IdentityFields, post, Title, useAdmin } from './shared'

const year = new Date().getFullYear()
function download(file: Blob, name: string) {
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
export function Admissions() {
  const [many, select] = useState(false)
  const [busy, wait] = useState(false)
  const [receipt, save] = useState<AdmissionResult[]>([])
  const { faculties, programs, complete, overview } = useAdmin()
  const [error, fail] = useState('')
  const [file, pick] = useState<File>()
  const [preview, review] = useState<AdmissionInput[]>([])
  const [choice, choose] = useState('')
  const available = programs.filter(
    (p) => p.active && faculties.some((f) => f.id === p.facultyId && f.active),
  )
  function reset() {
    save([])
    review([])
    pick(undefined)
    fail('')
  }
  async function prepare() {
    if (!choice) return
    try {
      const { template } = await import('./workbook')
      download(template(choice, year), 'HNU-admissions.xlsx')
    } catch {
      fail('Could not prepare the template. Please try again.')
    }
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    fail('')
    wait(true)
    const d = new FormData(e.currentTarget)
    try {
      if (!many) {
        const input: AdmissionInput = {
          nameEn: field(d, 'nameEn'),
          nameAr: field(d, 'nameAr'),
          email: field(d, 'email'),
          programId: field(d, 'programId'),
          admissionYear: Number(field(d, 'admissionYear')),
        }
        save([await post<AdmissionResult>('students', input)])
      } else if (file) {
        if (!file.name.toLowerCase().endsWith('.xlsx') || file.size > 512 * 1024 || !file.size)
          return fail('Choose a non-empty .xlsx workbook up to 512 KB.')
        if (!preview.length) {
          review(await post<AdmissionInput[]>('students/import/preview', file))
          return
        }
        save(await post<AdmissionResult[]>('students/import', file))
      } else return fail('Choose the completed Excel workbook first.')
      await complete()
    } catch (e) {
      fail(adminError(e))
    } finally {
      wait(false)
    }
  }
  const count = receipt.filter((r) => r.created).length
  return (
    <>
      <Title title="Admissions" sub="Create student accounts and assign university numbers.">
        <Link className="route a-outline" to="/directory?role=STUDENT">
          <Icon name="people" />
          Student accounts
        </Link>
      </Title>
      <div className="tabs" role="group" aria-label="Admission method">
        {['Single student', 'Import Excel'].map((name, i) => (
          <button
            key={name}
            type="button"
            disabled={busy}
            aria-pressed={many === !!i}
            onClick={() => {
              if (many !== !!i) {
                reset()
                select(!!i)
              }
            }}
          >
            {name}
          </button>
        ))}
      </div>
      {receipt.length ? (
        <section className="surface a-panel">
          <div className="spread wrap">
            <h2 role="status">
              {count} new · {receipt.length - count} already registered
            </h2>
            <button className="a-outline" onClick={reset} disabled={busy}>
              {many ? 'Import another file' : 'Admit another student'}
            </button>
          </div>
          <p className="a-hint">
            Students can activate their accounts with their university email and assigned student number.
          </p>
          <div className="a-table-wrap">
            <table className="a-table">
              <thead>
                <tr>
                  <th>Email</th>
                  <th>Student number</th>
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {receipt.map((r) => (
                  <tr key={r.id}>
                    <td>{r.email}</td>
                    <td>
                      <Link
                        className="route link"
                        to={'/directory?q=' + encodeURIComponent(r.studentNo)}
                      >
                        {r.studentNo}
                      </Link>
                    </td>
                    <td>{r.created ? 'Created' : 'Existing'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        <div className="a-admit">
          <form className="surface a-panel" key={many ? 'bulk' : 'single'} onSubmit={submit}>
            <h2>{many ? 'Import students' : 'Student details'}</h2>
            {!many ? (
              <fieldset className="a-fields" disabled={busy}>
                <IdentityFields />
                <FacultyFields />
                <label>
                  Admission year
                  <input
                    type="number"
                    required
                    name="admissionYear"
                    min={1900}
                    max={year + 1}
                    defaultValue={year}
                  />
                </label>
              </fieldset>
            ) : (
              <fieldset className="a-fields" disabled={busy}>
                <div className="wide a-file">
                  <Icon name="upload" />
                  <b>{file?.name || 'Choose an Excel file'}</b>
                  <small>.xlsx · Up to 512 KB · 200 students</small>
                  <input
                    type="file"
                    aria-label="Excel workbook"
                    accept=".xlsx"
                    onChange={(e) => {
                      pick(e.target.files?.[0])
                      review([])
                      fail('')
                    }}
                  />
                </div>
                {preview.length > 0 && (
                  <div className="wide">
                    <b role="status">Preview · {preview.length} students</b>
                    <p className="small">Check the records below. Nothing has been saved yet.</p>
                    <div className="a-table-wrap a-preview">
                      <table className="a-table">
                        <thead>
                          <tr>
                            <th>Student</th>
                            <th>Program</th>
                            <th>Year</th>
                          </tr>
                        </thead>
                        <tbody>
                          {preview.map((r) => (
                            <tr key={r.email}>
                              <td>
                                {r.nameEn}
                                <small lang="ar">{r.nameAr}</small>
                                <small>{r.email}</small>
                              </td>
                              <td>{programs.find((p) => p.id === r.programId)?.name}</td>
                              <td>{r.admissionYear}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </fieldset>
            )}
            {error && (
              <p role="alert" className="form-error">
                {error}
              </p>
            )}
            <div className="a-actions">
              <button
                type="submit"
                className="primary"
                disabled={busy || (!many && !available.length) || (many && !file)}
              >
                <Icon name={many ? 'upload' : 'admit'} />
                {busy
                  ? 'Processing…'
                  : many
                    ? preview.length
                      ? 'Confirm import'
                      : 'Preview import'
                    : 'Admit student'}
              </button>
            </div>
          </form>
          <aside className="surface a-panel a-guide">
            <h2>{many ? 'Excel template' : 'Student number'}</h2>
            {many ? (
              <>
                <p>
                  Choose a program to prefill its ID and the admission year in the first student row.
                </p>
                <label>
                  Template program
                  <select value={choice} onChange={(e) => choose(e.target.value)}>
                    <option value="">Choose a program</option>
                    {faculties
                      .filter((f) => f.active)
                      .map((f) => (
                        <optgroup key={f.id} label={f.name}>
                          {f.programs
                            .filter((p) => p.active)
                            .map((p) => (
                              <option value={p.id} key={p.id}>
                                {p.name}
                              </option>
                            ))}
                        </optgroup>
                      ))}
                  </select>
                </label>
                <button className="a-outline" disabled={!choice} onClick={prepare}>
                  <Icon name="download" />
                  Download template
                </button>
                <p>
                  Keep the five headers in order. Enter one student per row and repeat the program ID and
                  numeric year for each student.
                </p>
                <small>University email domains · {overview.emailDomains.join(', ')}</small>
              </>
            ) : (
              <>
                <div className="a-example">{year}-01-03-00001</div>
                <p>
                  The university assigns a number using the admission year, faculty code, program code
                  and a five-digit sequence.
                </p>
                <p>Submitting the same admission again returns the existing student number.</p>
              </>
            )}
            <Link className="route link" to="/faculties">
              View programs <Icon name="arrow" />
            </Link>
          </aside>
        </div>
      )}
    </>
  )
}
