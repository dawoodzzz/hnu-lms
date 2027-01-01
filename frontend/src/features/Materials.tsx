import { SectionPicker } from './teaching/SectionPicker'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api, ApiError, materialFile, message, queries, uploadMaterial } from '../app/session'
import type { CreatePostResponse, OfferingItem } from '../shared/contracts'
import { postKey, type Portal } from '../shared/queries'
import { label, postDate, safeLink, termName, type FeedItem } from '../shared/academic'
import { Empty, Icon, Result } from '../shared/ui'
import '../styles/materials.css'

const groupName = (c: OfferingItem) =>
  c.course.code + ' · Group ' + c.code + ' · ' + termName(c.facultyTerm.term)
const bytes = (size: number) =>
  size < 1024
    ? size + ' B'
    : size < 1048576
      ? Math.ceil(size / 1024) + ' KB'
      : (size / 1048576).toFixed(1) + ' MB'
const fileKinds = '.pdf,.ppt,.pptx,.mp4,.webm,.mov'

type EarlierFile = {
  id: string
  createdAt: string
  revision: number
  fileSize: number
  fileName: string
}
type Storage = {
  used: number
  limit: number
  retentionDays: number
  historyEnabled: boolean
  screening: boolean
}
function FileTools({
  entry,
  restored,
  busy,
  lock,
}: {
  entry?: FeedItem
  restored: () => Promise<void>
  busy: boolean
  lock: (state: boolean) => void
}) {
  const [error, setError] = useState('')
  const quota = useQuery({
    queryKey: ['materials-storage'],
    queryFn: ({ signal }) => api<{ data: Storage }>('/materials/storage', signal),
    staleTime: 0,
  })
  const storage = quota.data?.data
  const path = entry ? '/offerings/' + entry.offering.id + '/posts/' + entry.id + '/versions' : ''
  const history = useQuery({
    queryKey: ['versions', entry?.id, entry?.revision],
    queryFn: ({ signal }) => api<{ data: EarlierFile[] }>(path, signal),
    enabled: !!entry && !!storage?.historyEnabled,
  })
  async function restore(id: string) {
    if (busy || !entry) return
    lock(true)
    setError('')
    try {
      await api(path + '/' + id + '/restore', undefined, { revision: entry.revision })
      await restored()
    } catch (e) {
      setError(message(e))
    } finally {
      lock(false)
    }
  }
  if (!storage) return quota.error ? <p role="alert">{message(quota.error)}</p> : null
  return (
    <div className="material-history">
      <div className="spread">
        <strong>My storage</strong>
        <span>
          {bytes(storage.used)} of {bytes(storage.limit)}
        </span>
      </div>
      <progress value={storage.used} max={storage.limit} aria-label="Storage used" />
      {storage.screening && (
        <p>
          Files are screened before publication. Earlier attachments count toward your limit for{' '}
          {storage.retentionDays} days.
        </p>
      )}
      {entry && storage.historyEnabled && (
        <details>
          <summary>Earlier attachments ({history.data?.data.length ?? 0})</summary>
          <p>Restoring replaces the current file only. Unsaved edits will be lost.</p>
          {history.data?.data.length === 0 && <p>No previous attachments.</p>}
          {history.data?.data.map((v) => (
            <div key={v.id} className="security-row">
              <div>
                <strong>{v.fileName}</strong>
                <small>
                  Revision {v.revision} · {bytes(v.fileSize)} · {postDate(v.createdAt)}
                </small>
              </div>
              <button type="button" className="link" disabled={busy} onClick={() => void restore(v.id)}>
                Restore attachment
              </button>
            </div>
          ))}
          {(error || history.error) && <p role="alert">{error || message(history.error)}</p>}
        </details>
      )}
    </div>
  )
}

function Editor({
  ta,
  course,
  entry,
  week,
  onSave,
  cancel,
}: {
  ta: boolean
  course: OfferingItem
  entry?: FeedItem
  week: number
  onSave: (week: number) => Promise<void>
  cancel: () => void
}) {
  const [file, choose] = useState<File | null>(null)
  const [remove, setRemove] = useState(false)
  const [progress, update] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState(false)
  const pending = useRef<AbortController | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const [restoring, setRestoring] = useState(false)
  const busy = progress !== null || restoring
  useEffect(() => {
    form.current?.scrollIntoView({ block: 'nearest' })
    return () => pending.current?.abort()
  }, [])
  const current = entry?.fileName && !remove && !file
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || pending.current) return
    const fields = new FormData(event.currentTarget)
    const value = (name: string) => String(fields.get(name) ?? '').trim()
    const name = value('title'),
      url = value('url')
    if (!name) return setError('Enter a title for this material.')
    if (!file && !current && !value('body') && !url)
      return setError('Attach a file, add a link or enter notes.')
    if (url) {
      const link = safeLink(url)
      if (!link || new URL(link).username || new URL(link).password)
        return setError('Use an HTTP or HTTPS link without embedded credentials.')
    }
    if (file) {
      const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
      if (!fileKinds.split(',').includes('.' + ext) || !file.size)
        return setError('Choose a non-empty PDF, PowerPoint or supported video.')
      const max = ['mp4', 'mov', 'webm'].includes(ext) ? 512 : 50
      if (file.size > max * 1024 * 1024) return setError('This file exceeds the ' + max + ' MB limit.')
      fields.set('file', file)
    }
    if (!fields.get('sectionId')) fields.delete('sectionId')
    fields.set('kind', 'MATERIAL')
    if (entry) fields.set('revision', String(entry.revision))
    if (remove && !file) fields.set('removeFile', 'true')
    const controller = new AbortController()
    pending.current = controller
    update(0)
    setError('')
    try {
      const path = '/offerings/' + course.id + '/posts' + (entry ? '/' + entry.id : '')
      const { data } = await uploadMaterial<CreatePostResponse>(
        path,
        entry ? 'PATCH' : 'POST',
        fields,
        controller.signal,
        update,
      )
      if (!controller.signal.aborted) await onSave(data.weekNumber!)
    } catch (e) {
      if (!controller.signal.aborted) {
        setConflict(e instanceof ApiError && e.status === 409)
        setError(message(e))
      }
    } finally {
      pending.current = null
      update(null)
    }
  }
  function clearFile() {
    if (picker.current) picker.current.value = ''
    choose(null)
  }
  return (
    <form ref={form} className="surface materialEditor" onSubmit={submit}>
      <div className="spread">
        <h3>{entry ? 'Edit material' : 'Add material'}</h3>
        <button type="button" className="link" onClick={cancel} aria-label="Close editor">
          <Icon name="close" />
        </button>
      </div>
      <p className="material-target">
        <Icon name="book" /> {groupName(course)}
      </p>
      <FileTools
        entry={entry}
        restored={() => onSave(entry?.weekNumber ?? week)}
        lock={setRestoring}
        busy={busy}
      />
      <fieldset disabled={busy}>
        <div className="material-fields">
          <SectionPicker course={course} required={ta} fixed={entry?.sectionId} />
          <label>
            Title
            <input
              required
              name="title"
              maxLength={200}
              placeholder="Lecture title"
              defaultValue={entry?.title ?? ''}
            />
          </label>
          <label>
            Week
            <select name="weekNumber" defaultValue={entry?.weekNumber ?? week}>
              {Array.from({ length: course.teachingWeeks }, (_, i) => (
                <option key={i} value={i + 1}>
                  Week {i + 1}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label>
          Notes <small>Optional</small>
          <textarea
            name="body"
            rows={3}
            maxLength={10000}
            defaultValue={entry?.body ?? ''}
            placeholder="What should students review?"
          />
        </label>
        <label>
          Resource link <small>Optional</small>
          <input
            name="url"
            type="url"
            maxLength={2048}
            placeholder="https://"
            defaultValue={entry?.url ?? ''}
          />
        </label>
        <div className="file-field">
          <label className="upload-picker">
            <Icon name="file" />
            <span>
              <b>{file ? 'Change selection' : current ? 'Replace file' : 'Choose a file'}</b>
              <small>PDF, PPT, PPTX up to 50 MB · MP4, WebM, MOV up to 512 MB</small>
            </span>
            <input
              ref={picker}
              type="file"
              aria-label="Material file"
              accept={fileKinds}
              onChange={(e) => {
                choose(e.target.files?.[0] ?? null)
                setRemove(false)
                setError('')
              }}
            />
          </label>
          {(current || file) && (
            <div className="picked-file">
              <span>
                {file?.name ?? entry?.fileName} · {bytes(file?.size ?? entry?.fileSize ?? 0)}
              </span>
              <button
                type="button"
                className="link"
                onClick={() => (file ? clearFile() : setRemove(true))}
              >
                {file ? 'Clear' : 'Remove file'}
              </button>
            </div>
          )}
          {remove && (
            <div className="picked-file">
              Attachment will be removed on save.
              <button className="link" type="button" onClick={() => setRemove(false)}>
                Undo
              </button>
            </div>
          )}
        </div>
      </fieldset>
      {busy && (
        <div role="status" className="upload-progress">
          <progress value={progress ?? undefined} max={100} />
          {restoring
            ? 'Restoring…'
            : progress === 100
              ? 'Checking and saving…'
              : 'Uploading ' + progress + '%'}
        </div>
      )}
      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
      <div className="row wrap">
        <button className="primary" type="submit" disabled={busy || conflict}>
          {busy ? 'Saving…' : entry ? 'Save changes' : 'Publish material'}
        </button>
        <button type="button" className="link" onClick={cancel}>
          {busy ? 'Cancel upload' : 'Cancel'}
        </button>
      </div>
    </form>
  )
}

function Resource({ post, edit }: { post: FeedItem; edit: () => void }) {
  const [play, setPlay] = useState(false)
  const [failed, setFailed] = useState(false)
  const fileUrl = materialFile(post.offering.id, post.id) + '?v=' + post.revision
  const isVideo = post.fileType?.startsWith('video/'),
    isPdf = post.fileType === 'application/pdf'
  const url = safeLink(post.url)
  return (
    <article className="post material-item">
      <span
        className={
          'material-icon ' +
          (isVideo ? 'is-video' : isPdf ? 'is-pdf' : post.fileName ? 'is-slides' : 'is-link')
        }
        aria-hidden="true"
      >
        <Icon name={isVideo ? 'play' : post.fileName || !url ? 'file' : 'link'} />
      </span>
      <div className="material-main">
        <div className="material-line">
          <h3>
            {post.title}
            {post.sectionId && (
              <small>
                {' '}
                · Section {post.offering.sections.find((s) => s.id === post.sectionId)?.sectionCode}
              </small>
            )}
          </h3>
          {post.canEdit && (
            <button className="link edit-material" onClick={edit} aria-label={'Edit ' + post.title}>
              <Icon name="edit" />
              Edit
            </button>
          )}
        </div>
        <div className="material-meta">
          {post.editedAt ? 'Edited ' + postDate(post.editedAt) : postDate(post.publishedAt)}
          {post.fileName && (
            <>
              {' '}
              · {post.fileName} · {bytes(post.fileSize ?? 0)}
            </>
          )}
        </div>
        {post.body && <p className="postcopy">{post.body}</p>}
        {(post.fileName || url) && (
          <div className="material-actions">
            {isVideo && (
              <button className="link" onClick={() => setPlay(!play)} aria-expanded={play}>
                <Icon name="play" />
                {play ? 'Close video' : 'Watch video'}
              </button>
            )}
            {isPdf && (
              <a href={fileUrl} target="_blank" rel="noopener noreferrer">
                <Icon name="diag" />
                Open PDF
              </a>
            )}
            {post.fileName && (
              <a href={fileUrl + '&download=1'} download={post.fileName}>
                <Icon name="download" />
                Download
              </a>
            )}
            {url && (
              <a href={url} rel="noopener noreferrer" target="_blank">
                <Icon name="link" />
                Open link
              </a>
            )}
          </div>
        )}
        {isVideo && play && (
          <>
            <video
              key={fileUrl}
              aria-label={post.title ?? 'Lecture video'}
              controls
              playsInline
              preload="metadata"
              src={fileUrl}
              onError={() => setFailed(true)}
            />
            {failed && (
              <p role="alert" className="small">
                Unable to play in this browser. Download the video or sign in again.
              </p>
            )}
          </>
        )}
      </div>
    </article>
  )
}

export function MaterialsPanel({
  course,
  data,
  selectedId,
  startNew = false,
  hub = false,
}: {
  course: OfferingItem
  data: Portal
  selectedId?: string
  startNew?: boolean
  hub?: boolean
}) {
  const query = data.feeds[0]
  const items = data.posts.filter((p) => p.offering.id === course.id && p.kind === 'MATERIAL')
  const selected = items.find((p) => p.id === selectedId)
  const writable = ['TA', 'DOCTOR'].includes(data.user.role) && course.state === 'OPEN'
  const [editor, setEditor] = useState<FeedItem | 'new' | null>(startNew && writable ? 'new' : null)
  const [week, setWeek] = useState<number>(selected?.weekNumber ?? 0)
  const [notice, setNotice] = useState('')
  const weeks = Array.from(new Set(items.map((p) => p.weekNumber!))).sort((a, b) => a - b)
  const show = week && weeks.includes(week) ? week : 0
  function openEdit(value: FeedItem | 'new') {
    setNotice('')
    setEditor(value)
  }
  async function saved(n: number) {
    const status = editor === 'new' ? 'Published' : 'Updated'
    await queries.invalidateQueries({ queryKey: postKey(data.user.id) })
    setWeek(n)
    setEditor(null)
    setNotice(status + ' · ' + groupName(course) + ' · Week ' + n)
  }
  return (
    <section className="materials-area" aria-label="Weekly materials">
      {hub && (
        <div className="materials-heading">
          <div>
            <h2>{course.course.titleEn}</h2>
            <p>{groupName(course)}</p>
          </div>
          <Link to={'/courses/' + course.id} className="route link">
            Course feed
            <Icon name="arrow" />
          </Link>
        </div>
      )}
      {editor && writable ? (
        <Editor
          ta={data.user.role === 'TA'}
          key={editor === 'new' ? 'new' : editor.id}
          course={course}
          entry={editor === 'new' ? undefined : editor}
          week={show || 1}
          onSave={saved}
          cancel={() => {
            setEditor(null)
            void query.refetch()
          }}
        />
      ) : (
        <div className="materials-tools">
          <label className="filter">
            <select
              aria-label="Filter by week"
              value={show}
              onChange={(e) => {
                setWeek(Number(e.target.value))
                setNotice('')
              }}
            >
              <option value={0}>All weeks</option>
              {weeks.map((n) => (
                <option key={n} value={n}>
                  Week {n}
                </option>
              ))}
            </select>
            <Icon name="down" />
          </label>
          <button
            className="link refresh-materials"
            aria-label="Refresh materials"
            disabled={query.isFetching}
            onClick={() => {
              setNotice('')
              void query.refetch()
            }}
          >
            <Icon name="refresh" />
          </button>
          {writable && (
            <button className="primary" onClick={() => openEdit('new')}>
              <Icon name="plus" />
              Add material
            </button>
          )}
          {!writable && hub && <span className="tag neutral">{label(course.state)} · Read only</span>}
        </div>
      )}
      {notice && (
        <p className="material-note" role="status">
          {notice}
        </p>
      )}
      <Result query={query}>
        {!items.length && !editor && (
          <div className="surface">
            <Empty icon="file" title="No materials yet">
              {writable
                ? 'Add notes, a link or a file for group ' + course.code + '.'
                : 'Materials for your group will appear here.'}
            </Empty>
          </div>
        )}
        {weeks
          .filter((n) => !show || show === n)
          .map((n) => {
            const rows = items
              .filter((p) => p.weekNumber === n)
              .sort((a, b) => Number(b === selected) - Number(a === selected))
            return (
              <section className="material-week" key={n}>
                <div className="week-title">
                  <Icon name="calendar" />
                  <h3>Week {n}</h3>
                  <span>
                    {rows.length} {rows.length === 1 ? 'resource' : 'resources'}
                  </span>
                </div>
                <div className="surface">
                  {rows.map((p) => (
                    <Resource
                      key={p.id + ':' + p.revision}
                      post={editor ? { ...p, canEdit: false } : p}
                      edit={() => openEdit(p)}
                    />
                  ))}
                </div>
              </section>
            )
          })}
      </Result>
    </section>
  )
}

export function MaterialsPage({ data }: { data: Portal }) {
  const [params, set] = useSearchParams()
  const groups = [...data.courses].sort(
    (a, b) =>
      Number(b.state === 'OPEN') - Number(a.state === 'OPEN') ||
      b.facultyTerm.term.startYear - a.facultyTerm.term.startYear ||
      a.course.code.localeCompare(b.course.code) ||
      a.code.localeCompare(b.code),
  )
  const selected = params.get('group')
  const course = selected ? groups.find((c) => c.id === selected) : groups[0]
  return (
    <section className="materials-page">
      <div className="subhead">
        <h1>Materials</h1>
        <p>Organize lectures, slides and links by teaching group and week.</p>
      </div>
      <Result query={data.offerings}>
        {!groups.length ? (
          <div className="surface">
            <Empty title="No teaching groups assigned" />
          </div>
        ) : (
          <div className="materials-grid">
            <aside className="surface group-list">
              <h2>Teaching groups</h2>
              <select
                aria-label="Teaching group"
                value={course?.id ?? ''}
                onChange={(e) => set({ group: e.target.value })}
              >
                {!course && <option value="">Select group</option>}
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {groupName(g)} · {g.course.titleEn}
                  </option>
                ))}
              </select>
              <div className="group-options">
                {groups.map((g) => (
                  <button
                    key={g.id}
                    aria-pressed={course?.id === g.id}
                    onClick={() => set({ group: g.id })}
                  >
                    <span className="group-code">
                      {g.course.code} · Group {g.code}
                    </span>
                    <strong>{g.course.titleEn}</strong>
                    <span className="group-term">
                      {termName(g.facultyTerm.term)} · {label(g.state)}
                    </span>
                  </button>
                ))}
              </div>
            </aside>
            {course ? (
              <MaterialsPanel key={course.id} course={course} data={data} hub />
            ) : (
              <Empty title="Choose an available teaching group" />
            )}
          </div>
        )}
      </Result>
    </section>
  )
}
