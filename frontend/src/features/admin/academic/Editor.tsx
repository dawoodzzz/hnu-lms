import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../../app/session'
import type { PreviewResponse } from '../../../shared/contracts'
import type { FormEvent, ReactNode } from 'react'
import { label, termName } from '../../../shared/academic'
import { AdminDialog, adminError, post, unit, useAdmin } from '../shared'
import {
  catalogFor,
  days,
  editable,
  nameOf,
  seasons,
  sectionsOf,
  type Context,
  type Editor,
} from './model'

type Value = number | string | null | undefined
function Input({
  title,
  name,
  value,
  type = 'text',
  min,
  max,
  step,
  optional = false,
  readOnly = false,
  wide = false,
}: {
  title: string
  name: string
  value?: Value
  type?: string
  min?: number
  max?: number
  step?: number
  optional?: boolean
  readOnly?: boolean
  wide?: boolean
}) {
  return (
    <label className={wide ? 'wide' : ''}>
      {title}
      <input
        type={type}
        name={name}
        defaultValue={value ?? ''}
        required={!optional}
        readOnly={readOnly}
        min={min}
        max={max}
        maxLength={name.toLowerCase().includes('code') ? 24 : 140}
        step={step}
      />
    </label>
  )
}
type Option = { value: string; label: string }
function Select({
  title,
  name,
  options,
  value,
  empty = 'Choose…',
  optional = false,
  wide = false,
  onChange,
}: {
  title: string
  name: string
  options: (Option | string)[]
  value?: Value
  empty?: string
  optional?: boolean
  wide?: boolean
  onChange?: (v: string) => void
}) {
  return (
    <label className={wide ? 'wide' : ''}>
      {title}
      <select
        name={name}
        required={!optional}
        defaultValue={value ?? ''}
        onChange={(e) => onChange?.(e.target.value)}
      >
        <option value="">{empty}</option>
        {options.map((o) =>
          typeof o === 'string' ? (
            <option key={o} value={o}>
              {label(o)}
            </option>
          ) : (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ),
        )}
      </select>
    </label>
  )
}
function Toggle({ title, name, checked }: { title: string; name: string; checked?: boolean }) {
  return (
    <label className="ac-toggle">
      <input type="checkbox" name={name} defaultChecked={checked} />
      {title}
    </label>
  )
}
function Checks({
  title,
  name,
  options,
  selected,
}: {
  title: string
  name: string
  options: Option[]
  selected: string[]
}) {
  return (
    <div className="wide">
      <b>{title}</b>
      <div className="ac-checks">
        {options.map((o) => (
          <label key={o.value} className="ac-toggle">
            <input
              type="checkbox"
              name={name}
              value={o.value}
              defaultChecked={selected.includes(o.value)}
            />
            {o.label}
          </label>
        ))}
        {!options.length && <small>No available choices</small>}
      </div>
    </div>
  )
}
function startOf(d: string, days: number, hour = '09:00') {
  return new Date(new Date(d).getTime() + days * 86400000).toISOString().slice(0, 10) + 'T' + hour
}
function formData(form: HTMLFormElement) {
  const data = new FormData(form)
  const result: Record<string, unknown> = {}
  for (const [k, val] of data) {
    const field = form.elements.namedItem(k)
    const v = String(val).trim()
    result[k] = !v
      ? null
      : (field instanceof HTMLInputElement && field.type === 'number') || k === 'weekday'
        ? Number(v)
        : v
  }
  for (const c of form.querySelectorAll<HTMLInputElement>('input[type=checkbox]'))
    result[c.name] = c.checked
  return result
}
export function SetupEditor({
  ctx,
  panel: p,
  close,
  onSuccess,
}: {
  ctx: Context
  panel: Editor
  close: () => void
  onSuccess: (id: string, title: string) => Promise<void>
}) {
  const { data: d, faculty: f, term: t, policy } = ctx
  const { root, user } = useAdmin()
  const assignment = p.kind === 'enroll' ? p.student.terms[0].id : undefined
  const options = useQuery({
    enabled: !!assignment,
    queryKey: ['admin', user.id, 'registration-options', f.id, assignment],
    staleTime: 0,
    queryFn: async ({ signal }) =>
      (
        await api<PreviewResponse>(
          '/admin/academic/registration-options?facultyId=' + f.id + '&studentTermId=' + assignment,
          signal,
        )
      ).data,
  })
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const [program, selectProgram] = useState(p.kind === 'plans' ? (p.row?.programId ?? '') : '')
  const [groupId, selectGroup] = useState(p.kind === 'meetings' ? (p.group?.id ?? '') : '')
  const programs = f.programs
    .filter((a) => a.active)
    .map((a) => ({ value: a.id, label: a.code + ' · ' + a.name }))
  const levels = (id: string) =>
    d.levels
      .filter((l) => l.programId === id)
      .map((l) => ({ value: l.id, label: l.number + ' · ' + l.label }))
  const people = (role: string) =>
    d.staff
      .filter((s) => s.role === role && s.state === 'ACTIVE')
      .map((s) => ({ value: s.id, label: s.nameEn + ' · ' + s.employeeNo }))
  const groups = d.groups
    .filter((g) => editable(g, d))
    .map((g) => ({ value: g.id, label: nameOf(g, d) }))
  const courses = catalogFor(d).map((c) => ({ value: c.id, label: c.code + ' · ' + c.titleEn }))
  const row = 'row' in p ? p.row : undefined
  const extra: Record<string, unknown> = {}
  let title = '',
    fields: ReactNode = null
  let button = 'Save changes',
    canSave = true
  const numeric = (title: string, name: string, value: Value, optional = false, max = 9999) => (
    <Input
      key={name}
      title={title}
      name={name}
      value={value}
      type="number"
      min={0}
      max={max}
      step={0.01}
      optional={optional}
    />
  )
  const code = (title: string, name: string, value?: Value, optional = false) => (
    <Input name={name} title={title} value={value} optional={optional} />
  )
  const capacity = (v?: number) => (
    <Input title="Capacity" name="capacity" type="number" min={1} max={100000} value={v ?? 30} />
  )
  const programChoice = (id?: string) => (
    <Select title={unit(f)} name="programId" options={programs} value={id} wide />
  )
  switch (p.kind) {
    case 'terms': {
      const r = p.row
      title = r ? 'Edit term' : 'Add term'
      if (r) extra.id = r.id
      fields = (
        <>
          <Input
            name="startYear"
            title="Academic start year"
            type="number"
            min={1900}
            max={2200}
            value={r?.startYear ?? new Date().getFullYear()}
          />
          <Select title="Season" name="season" value={r?.season ?? 'FALL'} options={seasons} />
          <Input title="First day" name="startsOn" value={r?.startsOn.slice(0, 10)} type="date" />
          <Input title="Last day" name="endsOn" value={r?.endsOn.slice(0, 10)} type="date" />
          <small className="wide">
            The start year is the year of the fall semester. Spring and summer use the next calendar
            year. This calendar applies to all faculties.
          </small>
        </>
      )
      break
    }
    case 'policies': {
      const r = policy,
        summer = t!.season === 'SUMMER'
      title = r ? 'Edit registration rules' : 'Set up faculty term'
      extra.termId = t!.id
      const date = (title: string, name: string, value: string | null | undefined, offset?: number) => (
        <Input
          title={title}
          name={name}
          type="datetime-local"
          value={value ?? (offset !== undefined ? startOf(t!.startsOn, offset) : '')}
          optional={offset === undefined}
        />
      )
      fields = (
        <>
          <b className="wide">Registration windows · Cairo time</b>
          {date('Registration opens', 'registerFrom', r?.registerFrom, -21)}
          {date('Registration closes', 'registerUntil', r?.registerUntil, -1)}
          {date('Add/drop opens', 'addDropFrom', r?.addDropFrom, 0)}
          {date('Add/drop closes', 'addDropUntil', r?.addDropUntil, 10)}
          {date('Late deadline (optional)', 'lateUntil', r?.lateUntil)}
          {date('Withdrawal deadline', 'withdrawUntil', r?.withdrawUntil, summer ? 30 : 65)}
          <b className="wide">Credit limits and GPA</b>
          {numeric('Low GPA cutoff', 'lowCutoff', r?.lowCutoff ?? 2, false, 4)}
          {numeric('High GPA cutoff', 'highCutoff', r?.highCutoff ?? 3, false, 4)}
          {numeric('Low limit', 'lowLimit', r?.lowLimit ?? (summer ? 3 : 12))}
          {numeric('Standard limit', 'standardLimit', r?.standardLimit ?? (summer ? 6 : 18))}
          {numeric('High limit', 'highLimit', r?.highLimit ?? (summer ? 9 : 21))}
          {numeric(
            'New students (optional)',
            'entrantLimit',
            r ? r.entrantLimit : summer ? 6 : 18,
            true,
          )}
          <Input
            title="Grade scale version"
            name="scaleVersion"
            type="number"
            value={r?.scaleVersion ?? 1}
            min={1}
            max={32767}
          />
          <Toggle
            name="allowImprovement"
            title="Allow grade improvement"
            checked={r?.allowImprovement ?? true}
          />
        </>
      )
      break
    }
    case 'levels': {
      const r = p.row
      title = r ? 'Edit level' : 'Add level'
      if (r) {
        extra.id = r.id
        extra.programId = r.programId
      }
      fields = (
        <>
          {!r && programChoice()}
          <Input title="Level name" name="label" value={r?.label} wide />
          <Input name="number" title="Level number" type="number" min={0} max={99} value={r?.number} />
          {numeric('Minimum credits', 'minCredits', r?.minCredits ?? 0)}
        </>
      )
      break
    }
    case 'courses': {
      const r = p.row
      title = r ? 'Edit course' : 'Add course'
      if (r) extra.id = r.id
      fields = (
        <>
          {!r && programChoice()}
          <Input name="code" title="Course code" value={r?.code} readOnly={r?.locked} />
          <Input
            title="Credits"
            name="credits"
            type="number"
            step={0.01}
            min={0}
            max={9999}
            value={r?.credits ?? 3}
            readOnly={r?.locked}
          />
          <Input name="titleEn" title="English title" value={r?.titleEn} />
          <Input name="titleAr" title="Arabic title (optional)" value={r?.titleAr} optional />
          {numeric('Lecture hours', 'lectureHours', r?.lectureHours ?? 2)}
          {numeric('Tutorial hours', 'tutorialHours', r?.tutorialHours ?? 0)}
          {numeric('Lab hours', 'labHours', r?.labHours ?? 0)}
          {numeric('Workshop hours', 'workshopHours', r?.workshopHours ?? 0)}
          <Checks
            title="Prerequisites"
            name="requiredIds"
            options={d.courses
              .filter(
                (c) => !c.archived && c.id !== r?.id && (root || c.plans.some((plan) => plan.active)),
              )
              .map((c) => ({ value: c.id, label: c.code + ' · ' + c.titleEn }))}
            selected={r?.requirements.map((x) => x.id) ?? []}
          />
          {!root && r?.requirements.some((req) => !courses.some((c) => c.value === req.id)) && (
            <small className="wide">
              Prerequisites outside the active faculty catalog are maintained by the university.
            </small>
          )}
          {!r && (
            <small className="wide">
              The first plan entry is mandatory and specialized by default. Edit its category, level and
              season under the course.
            </small>
          )}
        </>
      )
      break
    }
    case 'plans': {
      const r = p.row
      title = (r ? 'Edit plan · ' : 'Link program · ') + p.course.code
      extra.courseId = p.course.id
      if (r) extra.programId = r.programId
      fields = (
        <>
          {!r && (
            <Select
              title={unit(f)}
              name="programId"
              options={programs.filter((v) => !p.course.plans.some((l) => l.programId === v.value))}
              onChange={selectProgram}
              wide
            />
          )}
          <Select
            name="category"
            title="Category"
            options={['UNIVERSITY', 'GENERAL', 'FACULTY', 'SPECIALIZATION', 'PROJECT', 'TRAINING']}
            value={r?.category ?? 'SPECIALIZATION'}
          />
          <Select
            key={program}
            title="Recommended level"
            name="levelId"
            options={levels(program)}
            value={r?.levelId}
            optional
            empty="Any level"
          />
          <Select
            name="season"
            title="Recommended term"
            options={seasons}
            value={r?.season}
            optional
            empty="Any season"
          />
          <Toggle title="Mandatory" name="mandatory" checked={r?.mandatory ?? true} />
          <Toggle title="Active in plan" name="active" checked={r?.active ?? true} />
        </>
      )
      break
    }
    case 'groups': {
      const r = p.row
      title = r ? 'Edit group' : 'Add group'
      extra.facultyTermId = policy!.id
      if (r) {
        extra.id = r.id
        extra.courseId = r.courseId
      }
      fields = (
        <>
          {r ? (
            <b className="wide">{nameOf(r, d)}</b>
          ) : (
            <Select name="courseId" title="Course" options={courses} wide />
          )}
          {code('Group code', 'code', r?.code)}
          {!r && (
            <small>
              Save a draft first. Add the timetable and teaching assistants, then edit this group to open
              registration.
            </small>
          )}
          {capacity(r?.capacity)}
          <Select name="doctorId" title="Doctor" options={people('DOCTOR')} value={r?.doctorId} />
          <Select
            name="state"
            title="Group status"
            options={r ? ['DRAFT', 'OPEN', 'CLOSED', 'CANCELLED'] : ['DRAFT']}
            value={r?.state ?? 'DRAFT'}
          />
        </>
      )
      break
    }
    case 'sections': {
      const r = p.row
      title = (r ? 'Edit section · ' : 'Add section · ') + nameOf(p.group, d)
      extra.offeringId = p.group.id
      if (r) extra.id = r.id
      const plan = d.courses.find((c) => c.id === p.group.courseId)?.plans
      fields = (
        <>
          {code('Section code', 'sectionCode', r?.sectionCode)}
          {capacity(r?.capacity ?? p.group.capacity)}
          <Select
            name="programId"
            title="Program access"
            options={programs.filter((a) => plan?.some((l) => l.active && l.programId === a.value))}
            optional
            empty="Shared section"
            value={r?.programId}
            wide
          />
          <Checks
            name="taIds"
            title="Teaching assistants"
            options={people('TA')}
            selected={r?.assistants.map((a) => a.taId) ?? []}
          />
        </>
      )
      break
    }
    case 'meetings': {
      const r = p.row,
        g = d.groups.find((v) => v.id === groupId)
      title = r ? 'Edit meeting' : 'Add meeting'
      if (r) {
        extra.id = r.id
        extra.offeringId = p.group!.id
      }
      fields = (
        <>
          {!r ? (
            <Select
              title="Teaching group"
              name="offeringId"
              value={groupId}
              options={groups}
              onChange={selectGroup}
              wide
            />
          ) : (
            <b className="wide">{nameOf(p.group!, d)}</b>
          )}
          <Select
            key={groupId}
            title="Audience"
            name="sectionId"
            value={r?.sectionId}
            options={g ? sectionsOf(g, f) : []}
            optional
            empty="Whole group"
          />
          <Select
            title="Meeting type"
            name="kind"
            value={r?.kind ?? 'LECTURE'}
            options={['LECTURE', 'TUTORIAL', 'LAB', 'WORKSHOP', 'EXAM']}
          />
          <Select
            title="Day"
            name="weekday"
            value={r?.weekday ?? 1}
            options={days.slice(1).map((label, i) => ({ value: String(i + 1), label }))}
          />
          <Input title="Room" name="room" value={r?.room} />
          <Input title="Start time" name="startsAt" type="time" value={r?.startsAt ?? '09:00'} />
          <Input title="End time" name="endsAt" type="time" value={r?.endsAt ?? '11:00'} />
          <small className="wide">Weekly classes use campus time in Cairo.</small>
        </>
      )
      break
    }
    case 'placements': {
      const r = p.students.length === 1 ? p.students[0].terms[0] : undefined
      extra.studentIds = p.students.map((s) => s.id)
      extra.facultyTermId = policy!.id
      title = r ? 'Edit student term' : 'Assign to term'
      fields = (
        <>
          <b className="wide">
            {p.students.length === 1 ? p.students[0].user.nameEn : p.students.length + ' students'}
          </b>
          <Select
            title="Academic level"
            name="levelId"
            options={levels(p.students[0].currentProgramId)}
            value={r?.levelId}
          />
          <Select
            name="standing"
            title="Standing"
            options={['GOOD', 'PROBATION']}
            value={r?.standing ?? 'GOOD'}
          />
          <Select
            title="Advisor (optional)"
            name="advisorId"
            optional
            empty="No advisor"
            options={people('DOCTOR')}
            value={r?.advisorId}
            wide
          />
          {code('Default group', 'groupCode', r?.groupCode, true)}
          {code('Default section', 'sectionCode', r?.sectionCode, true)}
          <Input name="overrideReason" title="Reason for a manual change" optional wide />
          {r?.overrideReason && <small className="wide">Last change · {r.overrideReason}</small>}
          <small className="wide">
            Enter both default codes or leave both blank. Changing defaults never moves an existing
            enrollment.
          </small>
        </>
      )
      break
    }
    case 'enroll': {
      title = 'Enroll in a group'
      const st = p.student.terms[0]
      extra.studentTermId = st.id
      const list = options.data?.offerings ?? []
      const choices = list
        .filter((c) => c.eligible)
        .map((c) => ({
          value: c.offeringId,
          label:
            c.course.code +
            ' · ' +
            c.course.titleEn +
            ' · Group ' +
            c.offeringCode +
            (c.section ? ' · Section ' + c.section.sectionCode : '') +
            ' · ' +
            c.course.credits +
            ' credits',
        }))
      const blocked = list.filter(
        (c) => !c.eligible && !c.reasons.some((r) => r.code === 'ALREADY_ENROLLED'),
      )
      canSave = choices.length > 0 && options.isSuccess
      fields = (
        <>
          <b className="wide">
            {p.student.user.nameEn} · {p.student.studentNo}
          </b>
          {options.isLoading ? (
            <p className="wide">Checking eligibility…</p>
          ) : options.isError ? (
            <p className="wide form-error" role="alert">
              {adminError(options.error)}
            </p>
          ) : options.data?.window === 'CLOSED' ? (
            <p className="wide">Registration is closed for this term. Check the dates under Terms.</p>
          ) : canSave ? (
            <>
              <Select title="Open group" name="offeringId" options={choices} wide />
              <small className="wide">
                This adds the student directly after checking eligibility, schedule and seats. Courses
                awaiting approval are listed in Requests.
              </small>
            </>
          ) : (
            <p className="wide">No additional groups are eligible for direct enrollment in this term.</p>
          )}
        </>
      )
      if (options.data && options.data.window !== 'CLOSED' && blocked.length)
        fields = (
          <>
            {fields}
            <div className="wide reg-blocked">
              <b>Unavailable groups</b>
              {blocked.map((c) => (
                <small key={c.offeringId}>
                  {c.course.code} · Group {c.offeringCode} — {c.reasons.map((r) => r.message).join(' ')}
                </small>
              ))}
            </div>
          </>
        )
      button = 'Confirm enrollment'
      break
    }
    case 'archive': {
      const action = p.row.archived ? 'Restore' : 'Archive'
      title = action + ' ' + p.name
      Object.assign(extra, { id: p.row.id, entity: p.entity, archived: !p.row.archived })
      fields = (
        <p className="wide">
          {p.row.archived
            ? 'This restores access to setup. Previously closed groups stay closed until reopened.'
            : 'Open and draft groups will close. Existing registrations, grades and materials are preserved.'}
        </p>
      )
      button = 'Confirm ' + action.toLowerCase()
      break
    }
    case 'remove-meeting': {
      title = 'Remove meeting'
      extra.id = p.row.id
      extra.offeringId = p.group.id
      fields = (
        <p className="wide">
          Remove {nameOf(p.group, d)} · {days[p.row.weekday]} {p.row.startsAt} · {p.row.room} from the
          timetable?
        </p>
      )
      button = 'Remove meeting'
      break
    }
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy || !canSave) return
    const el = e.currentTarget
    const values = formData(el)
    for (const k of ['requiredIds', 'taIds'])
      if ((k === 'requiredIds' && p.kind === 'courses') || (k === 'taIds' && p.kind === 'sections'))
        values[k] = new FormData(el).getAll(k)
    setBusy(true)
    setError('')
    try {
      const result = await post<{ id: string }>('academic/' + p.kind + '?facultyId=' + f.id, {
        ...values,
        ...extra,
      })
      await onSuccess(result.id, title)
    } catch (e) {
      setError(adminError(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <AdminDialog title={title} busy={busy} close={close}>
      <form onSubmit={submit} className="ac-form">
        <p className="a-hint">
          {p.kind === 'terms' || (p.kind === 'archive' && p.entity === 'term')
            ? 'University calendar'
            : f.name +
              (t && !['levels', 'courses', 'plans'].includes(p.kind) ? ' · ' + termName(t) : '')}
        </p>
        <fieldset className="a-fields" disabled={busy}>
          {fields}
        </fieldset>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="a-actions">
          <button type="button" className="a-outline" onClick={close} disabled={busy}>
            Cancel
          </button>
          <button className="primary" type="submit" disabled={busy || !canSave}>
            {busy
              ? 'Saving…'
              : button === 'Save changes' && !row && p.kind !== 'policies'
                ? 'Save'
                : button}
          </button>
        </div>
      </form>
    </AdminDialog>
  )
}
