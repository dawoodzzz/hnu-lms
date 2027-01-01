import { SectionPicker } from './teaching/SectionPicker'
import { Discuss } from './teaching/Discussion'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api, queries, message } from '../app/session'
import { postKey } from '../shared/queries'
import type { Portal } from '../shared/queries'
import type { CreatePost, CreatePostResponse, OfferingItem } from '../shared/contracts'
import type { FeedItem } from '../shared/academic'
import { label, postDate, safeLink } from '../shared/academic'
import { Dot, Empty, Failure, Filter, Heading, Icon, Loading, Subhead } from '../shared/ui'
import { MaterialsPanel } from './Materials'

const glyphs = {
  MATERIAL: 'file',
  DISCUSSION: 'discuss',
  ANNOUNCEMENT: 'announce',
  REPLY: 'discuss',
} as const
const types = ['Announcements', 'Materials', 'Discussions']
const category = (p: FeedItem) => label(p.kind) + 's'
export const postPath = (p: FeedItem) => '/courses/' + p.offering.id + '?post=' + p.id
const title = (p: FeedItem) => p.title || label(p.kind)
function PostIcon({ post }: { post: FeedItem }) {
  const name = glyphs[post.kind]
  return (
    <span className={'posticon ' + name}>
      <Icon name={name} />
    </span>
  )
}
function Post({ post: p, clickable = false }: { post: FeedItem; clickable?: boolean }) {
  const url = safeLink(p.url)
  const content = (
    <>
      <PostIcon post={p} />
      <span className="postbody">
        <span className="small">
          {p.sectionId && (
            <span className="tag neutral">
              Section {p.offering.sections.find((s) => s.id === p.sectionId)?.sectionCode}
            </span>
          )}
          <span className="postflag">{clickable ? p.offering.course.code : label(p.kind)}</span>
          <Dot />
          {p.kind === 'DISCUSSION' && p.authorName ? p.authorName + ' · ' : ''}
          {postDate(p.publishedAt)}
        </span>
        <strong>{title(p)}</strong>
        <span className="postcopy">{p.body}</span>
        {!clickable && p.kind === 'MATERIAL' && (
          <Link className="resource" to={postPath(p)}>
            Week {p.weekNumber} · {p.fileName || 'View material'} <Icon name="right" />
          </Link>
        )}
        {!clickable && url && (
          <a className="resource" target="_blank" rel="noopener noreferrer" href={url}>
            Open resource <Icon name="diag" />
          </a>
        )}
        {!clickable &&
          p.replies.map((r) => (
            <span key={r.id} className="reply">
              <span className="small">
                Reply · {r.authorName} · {postDate(r.publishedAt)}
              </span>
              {r.body}
            </span>
          ))}
      </span>
    </>
  )
  return clickable ? (
    <Link className="route post clickable" to={postPath(p)}>
      {content}
    </Link>
  ) : (
    <article className="post">{content}</article>
  )
}
export function FeedState({ data }: { data: Portal }) {
  const queries = [data.offerings, ...data.feeds]
  const failed = queries.filter((q) => q.isError)
  if (failed.length)
    return <Failure error={failed[0].error} retry={() => failed.forEach((q) => void q.refetch())} />
  if (queries.some((q) => q.isPending)) return <Loading />
  return null
}
const ready = (data: Portal) => [data.offerings, ...data.feeds].every((q) => q.isSuccess)
export function Updates({ data }: { data: Portal }) {
  const [filter, set] = useState('All updates')
  const rows = data.posts.filter((p) => filter === 'All updates' || category(p) === filter).slice(0, 5)
  return (
    <section className="updates">
      <Heading title="Recent activity">
        <Filter
          label="Filter course updates"
          value={filter}
          options={['All updates', ...types]}
          onChange={set}
        />
      </Heading>
      <div className="surface" aria-live="polite">
        <FeedState data={data} />
        {rows.map((p) => (
          <Link key={p.id} to={postPath(p)} className="route update">
            <PostIcon post={p} />
            <span className="newsbody">
              <strong>{title(p)}</strong>
              <span className="small">
                {p.offering.course.code}
                <Dot />
                {label(p.kind)}
              </span>
            </span>
            <time>{postDate(p.publishedAt, false)}</time>
            <Icon name="right" />
          </Link>
        ))}
        {!rows.length && ready(data) && <Empty title="No recent updates" />}
      </div>
    </section>
  )
}
export function Announcements({ data, term }: { data: Portal; term: string }) {
  return (
    <>
      <Subhead
        title="Announcements"
        back={data.student ? '/home' : '/courses'}
        backLabel={data.student ? 'Overview' : 'My courses'}
        note={term + ' · ' + (data.student ? 'Enrolled courses' : 'Your courses')}
      />
      {data.feeds.length > 0 && (
        <div className="feed-actions">
          <button
            className="link"
            disabled={data.feeds.some((q) => q.isFetching)}
            onClick={() => data.feeds.forEach((q) => void q.refetch())}
          >
            {data.feeds.some((q) => q.isFetching) ? 'Refreshing…' : 'Refresh announcements'}
          </button>
        </div>
      )}
      <div className="surface">
        <FeedState data={data} />
        {data.announcements.map((p) => (
          <Post key={p.id} post={p} clickable />
        ))}
        {!data.announcements.length && ready(data) && (
          <Empty title="No announcements yet" icon="announce" />
        )}
      </div>
    </>
  )
}
function Publisher({ data, course, reset }: { data: Portal; course: OfferingItem; reset: () => void }) {
  const [, setParams] = useSearchParams()
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [done, setDone] = useState(false)
  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const fields = new FormData(event.currentTarget)
    const payload: CreatePost = {
      title: String(fields.get('title')).trim(),
      body: String(fields.get('body')).trim(),
      sectionId: String(fields.get('sectionId') ?? '') || null,
      kind: 'ANNOUNCEMENT',
    }
    if (!payload.title || !payload.body) {
      setError('Enter both a title and a message.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await api<CreatePostResponse>('/offerings/' + course.id + '/posts', undefined, payload)
      await queries.invalidateQueries({ queryKey: postKey(data.user.id) })
      reset()
      setDone(true)
      setOpen(false)
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  if (!open)
    return (
      <div className="publish-bar">
        <button
          className="primary"
          onClick={() => {
            setOpen(true)
            setDone(false)
            setError('')
          }}
        >
          <Icon name="announce" />
          New post
        </button>
        {done && <span role="status">Announcement published.</span>}
      </div>
    )
  return (
    <form className="surface composer" onSubmit={publish}>
      <SectionPicker course={course} required={data.user.role === 'TA'} />
      <label>
        Post type
        <select
          name="kind"
          onChange={(e) => {
            if (e.target.value === 'MATERIAL') setParams({ type: 'Materials', create: '1' })
          }}
        >
          <option value="ANNOUNCEMENT">Announcement</option>
          <option value="MATERIAL">Material</option>
        </select>
      </label>
      <label>
        Title
        <input name="title" required maxLength={200} />
      </label>
      <label>
        Message
        <textarea name="body" required rows={4} maxLength={10000} />
      </label>
      {error && (
        <span role="alert" className="form-error">
          {error}
        </span>
      )}
      <div className="row wrap">
        <button className="primary" disabled={busy}>
          Publish announcement
        </button>
        <button type="button" className="link" disabled={busy} onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  )
}
export function CourseFeed({ course, data }: { course: OfferingItem; data: Portal }) {
  const [params, setParams] = useSearchParams()
  const query = data.feeds[0]
  const posts = data.posts.filter((p) => p.offering.id === course.id)
  const chosen = posts.find((p) => p.id === params.get('post'))
  const filter = chosen ? category(chosen) : params.get('type') || 'All posts'
  const refreshDiscussions = query?.refetch
  useEffect(() => {
    if (filter !== 'Discussions' || !refreshDiscussions) return
    const reload = () => {
      if (document.visibilityState === 'visible') void refreshDiscussions({ cancelRefetch: false })
    }
    reload()
    const timer = setInterval(reload, 30000)
    document.addEventListener('visibilitychange', reload)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', reload)
    }
  }, [course.id, filter, refreshDiscussions])
  const startNew = filter === 'Materials' && params.get('create') === '1'
  // Consume the shortcut once so reloading a saved post does not reopen an empty form.
  useEffect(() => {
    if (startNew) setParams({ type: 'Materials' }, { replace: true })
  }, [startNew, setParams])
  const rows = posts
    .filter((p) => filter === 'All posts' || category(p) === filter)
    .sort((a, b) => Number(b === chosen) - Number(a === chosen))
  return (
    <section>
      <Heading title="Course feed" />
      {filter !== 'Materials' &&
        filter !== 'Discussions' &&
        ['TA', 'DOCTOR'].includes(data.user.role) &&
        course.state === 'OPEN' && <Publisher course={course} data={data} reset={() => setParams({})} />}
      <div className="tabs" role="group" aria-label="Filter course posts">
        {['All posts', ...types].map((name) => (
          <button
            key={name}
            onClick={() => setParams(name === 'All posts' ? {} : { type: name }, { replace: true })}
            aria-pressed={filter === name}
          >
            {name}
          </button>
        ))}
      </div>
      {filter === 'Discussions' &&
        ['TA', 'DOCTOR'].includes(data.user.role) &&
        course.state === 'OPEN' && <Discuss data={data} id={course.id} />}
      {filter === 'Materials' ? (
        <MaterialsPanel
          key={course.id + (chosen?.id ?? '')}
          data={data}
          course={course}
          selectedId={chosen?.id}
          startNew={startNew}
        />
      ) : (
        <div className="surface" aria-live="polite">
          {query.isError ? (
            <Failure error={query.error} retry={query.refetch} />
          ) : query.isPending ? (
            <Loading />
          ) : rows.length ? (
            rows.map((p) =>
              p.kind === 'DISCUSSION' && course.state === 'OPEN' ? (
                <div key={p.id}>
                  <Post post={p} />
                  <Discuss data={data} id={course.id} post={p} />
                </div>
              ) : (
                <Post key={p.id} post={p} />
              ),
            )
          ) : (
            <Empty title="Nothing published yet">New course posts will appear here.</Empty>
          )}
        </div>
      )}
    </section>
  )
}
