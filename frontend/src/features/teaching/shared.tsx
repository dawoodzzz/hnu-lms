import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, message, queries, downloadTeachingFile } from '../../app/session'
import type { ApiData, OfferingItem } from '../../shared/contracts'
import type { Portal } from '../../shared/queries'
export type Question = {
  id: string
  kind: string
  prompt: string
  points: number
  choices: string[]
  answerKey?: string | null
}
export type Receipt = {
  id: string
  version: number
  response: string | null
  fileName: string | null
  fileSize: number | null
  createdAt: string
}
export type Work = {
  id: string
  revision: number
  deadlineAt: string | null
  submittedAt: string | null
  startedAt: string | null
  response: string | null
  score: number | null
  feedback: string | null
  releasedAt: string | null
  locked: boolean
  answers: { questionId: string; response: string; awarded: number | null }[]
  submissions: Receipt[]
}
export type Task = {
  id: string
  title: string
  publishedAt: string | null
  hasResults?: boolean
  kind: string
  sectionId: string | null
  canManage?: boolean
  maxScore: number
  instructions: string | null
  opensAt: string | null
  dueAt: string | null
  closesAt: string | null
  timeLimitMin: number | null
  questions: Question[]
  questionCount: number
  result: Work | null
}
export type Plan = {
  state: string
  revision: number
  now: string
  writable: boolean
  history: {
    id: string
    createdAt: string
    action: string
    oldValue: string
    newValue: string
    reason: string | null
  }[]
  items: Task[]
}
export type Context = {
  portal: Portal
  course: OfferingItem
  path: string
  plan: Plan
  reload: () => Promise<void>
  staff: boolean
  student: boolean
}
export const fmt = (value?: string | null) =>
  value
    ? new Date(value).toLocaleString('en-GB', {
        timeZone: 'Africa/Cairo',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      })
    : '—'
export const local = (v: string | null | undefined) =>
  v
    ? new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Africa/Cairo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      })
        .format(new Date(v))
        .replace(' ', 'T')
    : ''
export const manual = (kind: string) => !['ASSIGNMENT', 'PROJECT', 'QUIZ'].includes(kind)
export function useTeaching<T>(uid: string, path: string, enabled = true, live = false) {
  return useQuery({
    queryKey: ['teaching', uid, path],
    enabled,
    refetchOnMount: 'always',
    refetchOnWindowFocus: live ? 'always' : true,
    refetchInterval: live ? 30000 : false,
    queryFn: async ({ signal }) => (await api<ApiData<T>>(path, signal)).data,
  })
}
export async function refresh(uid: string) {
  await Promise.all(
    ['teaching', 'learning'].map((key) => queries.invalidateQueries({ queryKey: [key, uid] })),
  )
}
export function useSave() {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [info, setInfo] = useState('')
  async function run(fn: () => Promise<void>, notice = '') {
    if (busy) return
    setBusy(true)
    setError('')
    setInfo('')
    try {
      await fn()
      setInfo(notice)
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  return {
    busy,
    run,
    feedback: (
      <>
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        {info && (
          <p role="status" className="tw-success">
            {info}
          </p>
        )}
      </>
    ),
  }
}
export function Receipts({ ctx, task, work }: { ctx: Context; task: Task; work: Work }) {
  const save = useSave()
  return (
    <div className="tw-receipts">
      {work.submissions.map((s, i) => (
        <details key={s.id} open={i === 0}>
          <summary>
            Receipt {s.version} · {fmt(s.createdAt)}{' '}
            {task.dueAt && s.createdAt > task.dueAt ? ' · Late' : ''}
          </summary>
          <small>Reference · {s.id}</small>
          {s.response && (
            <p dir="auto" className="tw-copy">
              {s.response}
            </p>
          )}
          {s.fileName && (
            <button
              className="tw-link"
              disabled={save.busy}
              onClick={() =>
                void save.run(() =>
                  downloadTeachingFile(ctx.path + '/submissions/' + s.id + '/file', s.fileName!),
                )
              }
            >
              Download {s.fileName}
            </button>
          )}
        </details>
      ))}
      {!work.submissions.length && work.response && (
        <p className="tw-copy" dir="auto">
          {work.response}
        </p>
      )}
      {save.feedback}
    </div>
  )
}
