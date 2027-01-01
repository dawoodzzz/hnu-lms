import { useState, type FormEvent } from 'react'
import { api, queries } from '../../app/session'
import { postKey, type Portal } from '../../shared/queries'
import { type FeedItem } from '../../shared/academic'
import { SectionPicker } from './SectionPicker'
import { useSave } from './shared'
export function Discuss({ data, id, post }: { data: Portal; id: string; post?: FeedItem }) {
  const save = useSave()
  const [open, set] = useState(false),
    [hide, target] = useState('')
  const course = data.courses.find((c) => c.id === id)
  const doctor = data.user.role === 'DOCTOR' || (data.user.role === 'TA' && !!post?.sectionId)
  const locked = post?.locked
  async function send(body: object) {
    await save.run(async () => {
      await api('/teaching/' + id + '/discussions', undefined, body)
      await queries.invalidateQueries({ queryKey: postKey(data.user.id) })
      set(false)
      target('')
    })
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    void send(
      hide
        ? { action: 'HIDE', postId: hide, reason: form.get('reason') }
        : post
          ? { action: 'REPLY', parentId: post.id, body: form.get('body') }
          : {
              action: 'OPEN',
              sectionId: form.get('sectionId') || null,
              title: form.get('title'),
              body: form.get('body'),
            },
    )
  }
  if (data.user.role.endsWith('ADMIN')) return null
  return (
    <div className="tw tw-discuss">
      <div className="row wrap">
        {locked ? (
          <small>Discussion closed</small>
        ) : (
          !open && (
            <button
              className="tw-light"
              onClick={() => {
                set(true)
                target('')
              }}
            >
              {post ? 'Reply' : 'Start discussion'}
            </button>
          )
        )}
        {post && doctor && (
          <>
            <button
              className="tw-link"
              disabled={save.busy}
              onClick={() => void send({ action: locked ? 'UNLOCK' : 'LOCK', postId: post.id })}
            >
              {locked ? 'Reopen' : 'Close discussion'}
            </button>
            <select
              aria-label="Moderate discussion"
              value={hide}
              onChange={(e) => {
                target(e.target.value)
                set(false)
              }}
            >
              <option value="">Moderate…</option>
              <option value={post.id}>Hide thread</option>
              {post.replies.map((r) => (
                <option key={r.id} value={r.id}>
                  Hide reply · {r.authorName} · {r.body?.slice(0, 32)}
                </option>
              ))}
            </select>
          </>
        )}
      </div>
      {(open || hide) && (
        <form className="tw-form" onSubmit={submit}>
          {hide ? (
            <label>
              Reason for hiding
              <input dir="auto" name="reason" minLength={3} maxLength={500} required />
            </label>
          ) : (
            <>
              {!post && course && <SectionPicker course={course} required={data.user.role === 'TA'} />}
              {!post && (
                <label>
                  Discussion title
                  <input dir="auto" name="title" required maxLength={160} />
                </label>
              )}
              <label>
                {post ? 'Your reply' : 'Opening question'}
                <textarea dir="auto" name="body" required rows={3} maxLength={4000} />
              </label>
            </>
          )}
          <div className="row wrap">
            <button className="primary" disabled={save.busy}>
              {hide ? 'Confirm hide' : post ? 'Post reply' : 'Open discussion'}
            </button>
            <button
              type="button"
              className="tw-link"
              onClick={() => {
                set(false)
                target('')
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      {save.feedback}
    </div>
  )
}
