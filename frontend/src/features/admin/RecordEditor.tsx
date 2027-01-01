import { useState, type FormEvent } from 'react'
import { patch } from '../../app/session'
import type { AccountDetails, AdminFaculty, AdminProgram } from '../../shared/contracts'
import { AdminDialog, useAdmin, unit, field, adminError } from './shared'

export type RecordEntry = AccountDetails | AdminProgram | AdminFaculty

export function RecordEditor({ entry, close }: { entry: RecordEntry; close: () => void }) {
  const { faculties, complete } = useAdmin()
  const [busy, wait] = useState(false),
    [error, fail] = useState('')
  const faculty = 'programs' in entry ? entry : faculties.find((f) => f.id === entry.facultyId)
  const what =
    'role' in entry ? 'profile' : 'programs' in entry ? 'faculty' : unit(faculty).toLowerCase()
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const values = new FormData(e.currentTarget)
    const read = (k: string) => field(values, k)
    wait(true)
    fail('')
    try {
      if ('role' in entry) {
        const input = {
          nameEn: read('nameEn'),
          nameAr: read('nameAr'),
          ...(values.has('programId') ? { programId: read('programId') || null } : {}),
        }
        await patch('/admin/users/' + entry.id + '/profile', input)
      } else if ('programs' in entry) {
        await patch('/admin/faculties/' + entry.id, { name: read('name'), unitLabel: read('unitLabel') })
      } else {
        const electiveCredits = Number(read('electiveCredits')),
          graduationCredits = Number(read('graduationCredits'))
        if (electiveCredits > graduationCredits)
          return fail('Elective credits cannot exceed graduation credits.')
        await patch('/admin/programs/' + entry.id, {
          name: read('name'),
          graduationCredits,
          electiveCredits,
        })
      }
      await complete('Changes saved to the ' + what + '.')
      close()
    } catch (e) {
      fail(adminError(e))
    } finally {
      wait(false)
    }
  }
  return (
    <AdminDialog title={'Edit ' + what} busy={busy} close={close}>
      <form onSubmit={save}>
        <fieldset className="a-fields" disabled={busy}>
          {'role' in entry ? (
            <>
              <label>
                English name
                <input name="nameEn" required maxLength={140} defaultValue={entry.nameEn} />
              </label>
              <label>
                Arabic name
                <input
                  name="nameAr"
                  dir="auto"
                  lang="ar"
                  required
                  maxLength={140}
                  defaultValue={entry.nameAr}
                />
              </label>
              {['DOCTOR', 'TA'].includes(entry.role) && (
                <label className="wide">
                  {unit(faculty)}
                  <select name="programId" defaultValue={entry.programId ?? ''}>
                    <option value="">Faculty-wide</option>
                    {faculty?.programs
                      .filter((p) => p.active || p.id === entry.programId)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                  </select>
                </label>
              )}
            </>
          ) : (
            <>
              <label className="wide">
                Name
                <input name="name" required maxLength={140} defaultValue={entry.name} />
              </label>
              {'programs' in entry ? (
                <label className="wide">
                  Academic units
                  <select name="unitLabel" defaultValue={entry.unitLabel}>
                    <option value="PROGRAM">Programs</option>
                    <option value="DEPARTMENT">Departments</option>
                  </select>
                </label>
              ) : (
                <>
                  <label>
                    Graduation credits
                    <input
                      name="graduationCredits"
                      type="number"
                      min=".01"
                      step=".01"
                      max="9999"
                      required
                      defaultValue={entry.graduationCredits}
                    />
                  </label>
                  <label>
                    Elective credits
                    <input
                      name="electiveCredits"
                      type="number"
                      min="0"
                      step=".01"
                      max="9999"
                      required
                      defaultValue={entry.electiveCredits}
                    />
                  </label>
                </>
              )}
            </>
          )}
        </fieldset>
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        <div className="a-actions">
          <button type="button" className="a-outline" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button className="primary" type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </form>
    </AdminDialog>
  )
}
