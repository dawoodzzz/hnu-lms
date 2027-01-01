import { useEffect, useRef, useState } from 'react'
import { api, message } from '../../app/session'
import type { ApiData } from '../../shared/contracts'
import { label } from '../../shared/academic'
import { fmt } from './shared'

export type RegisterSession = {
  id: string
  meetingId: string
  heldOn: string
  revision: number
  mode: 'SKIPPED' | 'MANUAL' | 'SMART'
  open: boolean
  openedAt: string | null
  closesAt: string | null
  lateAt: string | null
  closedAt: string | null
  checks: { enrollmentId: string; decision: string; checkedAt: string }[]
}
export const reasons: Record<string, string> = {
  OUTSIDE: 'Outside the campus boundary',
  UNCERTAIN: 'Location accuracy is too low or near the boundary',
  STALE: 'Location reading expired',
  NO_LOCATION: 'Location unavailable',
  NO_CAMERA: 'Camera unavailable',
}
type Props = { path: string; session: RegisterSession; reload: () => Promise<void> }
type Fix = { latitude: number; longitude: number; accuracy: number; timestamp: number }
function getFix(): Promise<Fix | null> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null)
    navigator.geolocation.getCurrentPosition(
      ({ coords, timestamp }) => {
        const { latitude, longitude, accuracy } = coords
        resolve({
          latitude,
          longitude,
          accuracy: Math.max(accuracy, 1),
          timestamp: Math.floor(timestamp),
        })
      },
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 },
    )
  })
}
export function CheckIn({ path, session, reload }: Props) {
  const [scanning, setScanning] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, show] = useState('')
  const [problem, error] = useState('')
  const video = useRef<HTMLVideoElement>(null)
  const pending = session.checks[0]
  const currentId = session.id
  const onResult = useRef(submit)
  async function submit(token?: string, position?: Fix | null) {
    setScanning(false)
    setBusy(true)
    error('')
    show('Checking your attendance…')
    try {
      const body = token
        ? position
          ? { token, position }
          : { token, unavailable: 'NO_LOCATION' }
        : { unavailable: 'NO_CAMERA' }
      const { data } = await api<ApiData<{ mark: string | null; decision: string }>>(
        path + '/attendance/check-in',
        undefined,
        { sessionId: currentId, ...body },
      )
      show(data.mark ? 'Recorded · ' + label(data.mark) : 'Sent to your instructor for review.')
      await reload()
    } catch (e) {
      show('')
      error(message(e) + ' Retry or ask your instructor to mark you manually.')
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    onResult.current = submit
  })
  useEffect(() => {
    if (!scanning) return
    let stopped = false,
      stream: MediaStream | undefined,
      frame = 0
    const el = video.current!
    function stop() {
      stopped = true
      window.cancelAnimationFrame(frame)
      stream?.getTracks().forEach((track) => track.stop())
      el.srcObject = null
    }
    async function run() {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia)
        throw new Error('Open the portal over HTTPS on a device with a camera.')
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      })
      if (stopped) {
        stop()
        return
      }
      el.srcObject = stream
      await el.play()
      if (stopped) return
      show('Getting one location reading…')
      const [fix, { default: decode }] = await Promise.all([getFix(), import('jsqr')])
      if (stopped) return
      show(
        fix
          ? 'Point your camera at the current QR code.'
          : 'Location unavailable. Scan to request a manual review.',
      )
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      if (!ctx) throw new Error('Camera preview unavailable.')
      let last = 0
      function read(time: number) {
        if (fix && Date.now() - fix.timestamp > 55000) {
          stop()
          setScanning(false)
          show('')
          error('Location expired. Scan again to take a fresh reading.')
          return
        }
        if (stopped) return
        if (time - last > 160 && el.readyState >= 2 && el.videoWidth) {
          last = time
          const size = Math.min(el.videoWidth, el.videoHeight)
          const side = Math.min(size, 800)
          canvas.width = canvas.height = side
          ctx!.drawImage(
            el,
            (el.videoWidth - size) / 2,
            (el.videoHeight - size) / 2,
            size,
            size,
            0,
            0,
            side,
            side,
          )
          const qr = decode(ctx!.getImageData(0, 0, side, side).data, side, side, {
            inversionAttempts: 'dontInvert',
          })
          if (qr?.data.startsWith('HNU1.')) {
            stop()
            void onResult.current(qr.data, fix)
            return
          }
        }
        frame = window.requestAnimationFrame(read)
      }
      frame = window.requestAnimationFrame(read)
    }
    run().catch(() => {
      if (!stopped) {
        stop()
        setScanning(false)
        show('')
        error('Camera unavailable. Allow camera access over HTTPS and try again, or request a review.')
      }
    })
    return stop
  }, [scanning, currentId])
  return (
    <section className="att-panel att-check">
      <div className="spread wrap">
        <h3>Check in on campus</h3>
        <span className="att-live">Open until {fmt(session.closesAt!)}</span>
      </div>
      <p>
        Scan the code shown in class. We use one location reading and discard the coordinates after
        verification.
      </p>
      {pending && (
        <div className="att-alert">
          {reasons[pending.decision]} · Awaiting staff review. You can retry.
        </div>
      )}
      {scanning && <video autoPlay muted playsInline ref={video} aria-label="Scanner preview" />}
      {status && <b role="status">{status}</b>}
      {problem && (
        <p role="alert" className="form-error">
          {problem}
        </p>
      )}
      <div className="row wrap">
        <button
          type="button"
          className={scanning ? 'tw-light' : 'primary'}
          disabled={busy}
          onClick={() => {
            error('')
            show(scanning ? '' : 'Allow camera access to continue…')
            setScanning(!scanning)
          }}
        >
          {scanning ? 'Cancel scan' : 'Scan attendance'}
        </button>
        {!scanning && !pending && (
          <button type="button" className="tw-link" disabled={busy} onClick={() => void submit()}>
            No camera? Request review
          </button>
        )}
      </div>
    </section>
  )
}

type Code = {
  image: string
  expiresAt: number
  endsAt: number
  serverTime: number
  lateAt: number | null
}
function clock(ms: number) {
  const seconds = Math.max(0, Math.ceil(ms / 1000))
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}
export function LiveCode({
  path,
  session,
  reload,
  title,
  count,
  end,
  disabled,
}: Props & { title: string; count: string; end: () => void; disabled: boolean }) {
  const [view, setView] = useState<{ code: Code; offset: number }>()
  const [now, tick] = useState(Date.now)
  const [error, setError] = useState('')
  const modal = useRef<HTMLDialogElement>(null)
  const refetch = useRef(reload)
  useEffect(() => {
    refetch.current = reload
  })
  useEffect(() => {
    const controller = new AbortController()
    let timer: number
    const interval = window.setInterval(() => tick(Date.now()), 250)
    async function update() {
      try {
        const { data: code } = await api<ApiData<Code>>(path + '/attendance/qr', controller.signal, {
          sessionId: session.id,
        })
        if (controller.signal.aborted) return
        const offset = code.serverTime - Date.now()
        setView({ code, offset })
        tick(Date.now())
        setError('')
        timer = window.setTimeout(update, Math.max(150, code.expiresAt - code.serverTime + 30))
      } catch (e) {
        if (controller.signal.aborted) return
        setError(message(e))
        void refetch.current()
        timer = window.setTimeout(update, 3000)
      }
    }
    void update()
    return () => {
      controller.abort()
      window.clearInterval(interval)
      window.clearTimeout(timer)
    }
  }, [session.id, session.openedAt, path])
  const time = now + (view?.offset ?? 0),
    code = view?.code
  const picture =
    code && code.expiresAt > time && !error ? (
      <img className="att-code" alt="Rotating class check-in QR" src={code.image} />
    ) : (
      <div className="att-code att-wait">{error ? 'Reconnecting…' : 'Refreshing QR…'}</div>
    )
  const display = (
    <div className="att-clock">
      <h3>{title}</h3>
      <strong>{code ? clock(code.endsAt - time) : '—'} remaining</strong>
      <div>
        {code && code.lateAt && time >= code.lateAt ? 'Late arrivals' : 'Check-in open'} · QR refresh in{' '}
        {code ? clock(code.expiresAt - time) : '—'}
      </div>
      <b>{count}</b>
      {error && <p role="alert">{error}</p>}
    </div>
  )
  return (
    <>
      <div className="att-screen">
        {picture}
        <div>
          {display}
          <div className="row wrap">
            <button className="primary" onClick={() => modal.current?.showModal()}>
              Show full screen
            </button>
            <button className="tw-light" disabled={disabled} onClick={end}>
              End attendance
            </button>
          </div>
        </div>
      </div>
      <dialog ref={modal} className="att-projector" aria-label="Class attendance QR">
        <div>
          {display}
          {picture}
          <div className="row wrap">
            <button className="tw-light" onClick={() => modal.current?.close()}>
              Back to register
            </button>
            <button
              className="primary"
              disabled={disabled}
              onClick={() => {
                modal.current?.close()
                end()
              }}
            >
              End attendance
            </button>
          </div>
        </div>
      </dialog>
    </>
  )
}
