import { useSyncExternalStore } from 'react'
import { QueryClient } from '@tanstack/react-query'
import { remember } from '../shared/preferences'
import type {
  ApiFailure,
  LoginRequest,
  LoginResponse,
  MeResponse,
  RefreshResponse,
  UserProfile,
} from '../shared/contracts'

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}
export const queries = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      retry: (failures, e) => failures < 1 && (!(e instanceof ApiError) || e.status >= 500),
      refetchOnWindowFocus: true,
    },
  },
})
const base = import.meta.env.VITE_API_BASE || '/api/v1'
let token = ''
let epoch = 0
let profile: UserProfile | null | undefined
let startupError = false
let refreshing: Promise<void> | undefined
const listeners = new Set<() => void>()
const sessionKey = 'hnu.session-change'
function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
export function useProfile() {
  return useSyncExternalStore(subscribe, () => profile)
}
export function restorationFailed() {
  return startupError
}
function setProfile(next: typeof profile) {
  profile = next
  listeners.forEach((l) => l())
}
function clear() {
  epoch++
  token = ''
  refreshing = undefined
  queries.clear()
  setProfile(null)
}
function broadcast(action: 'signed-in' | 'signed-out') {
  // Only a change notification crosses tabs. Secrets never enter Web Storage.
  remember(sessionKey, action + '-' + crypto.randomUUID())
}
async function exclusive(work: () => Promise<void>): Promise<void> {
  if (navigator.locks) await navigator.locks.request('hnu-auth-cookie', work)
  else await work()
}
async function request<T>(
  path: string,
  body?: unknown,
  bearer?: string,
  signal?: AbortSignal,
  method?: 'POST' | 'PATCH' | 'DELETE',
): Promise<T> {
  const headers = new Headers()
  if (bearer) headers.set('Authorization', 'Bearer ' + bearer)
  if (body !== undefined)
    headers.set(
      'Content-Type',
      body instanceof File
        ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        : 'application/json',
    )
  const response = await fetch(base + path, {
    redirect: 'error',
    cache: 'no-store',
    method: method ?? (body === undefined ? 'GET' : 'POST'),
    credentials: 'include',
    headers,
    body: body instanceof File ? body : body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.any([
      ...(signal ? [signal] : []),
      AbortSignal.timeout(
        path.endsWith('/ai/start') || path === '/admin/grading'
          ? 115000
          : path.startsWith('/admin/academic/imports')
            ? 65000
            : body instanceof File
              ? 45000
              : 20000,
      ),
    ]),
  })
  if (response.status === 204) return undefined as T
  const data = await response.json().catch(() => null)
  if (!response.ok || !data) {
    const failure = data as ApiFailure | null
    const field = failure?.fields?.[0]?.split('.')
    const detail =
      field?.length && field[0]
        ? /^\d+$/.test(field[0])
          ? ' Check row ' + (Number(field[0]) + 2) + ' (' + (field[1] ?? 'record') + ').'
          : ' Check ' + field[0] + '.'
        : ''
    throw new ApiError(
      response.status,
      failure?.error
        ? failure.error + detail
        : 'The university server is unavailable. Please try again.',
    )
  }
  return data
}
export function accountRequest<T>(path: string, body: unknown) {
  return request<T>('/auth/' + path, body)
}
export type Factor = {
  challenge: string
  expiresAt: string
  setup: { qr: string; secret: string } | null
}
export function finishLogin(result: LoginResponse) {
  clear()
  token = result.accessToken
  startupError = false
  setProfile(result.user)
  broadcast('signed-in')
}
export async function login(input: LoginRequest) {
  let pending: Factor | undefined
  await exclusive(async () => {
    const result = await accountRequest<LoginResponse | Factor>('login', input)
    if ('challenge' in result) pending = result
    else finishLogin(result)
  })
  return pending
}
export async function verifyFactor(challenge: string, code: string, reset: boolean) {
  let pending: (LoginResponse & { recoveryCodes?: string[] }) | undefined
  await exclusive(async () => {
    const result = await accountRequest<(LoginResponse & { recoveryCodes?: string[] }) | undefined>(
      'mfa/verify',
      { challenge, code, reset },
    )
    if (!result) return
    if (result.recoveryCodes) pending = result
    else finishLogin(result)
  })
  return pending
}
export function endSession(id: string) {
  return authorized((access) => request<void>('/auth/sessions/' + id, {}, access, undefined, 'DELETE'))
}
export function endOtherSessions() {
  return authorized((access) => request<void>('/auth/sessions', {}, access, undefined, 'DELETE'))
}
function refresh() {
  if (refreshing) return refreshing
  const generation = epoch
  const task = exclusive(async () => {
    if (generation !== epoch) return
    const pair = await accountRequest<RefreshResponse>('refresh', { expectedUserId: profile?.id })
    if (generation === epoch) token = pair.accessToken
  })
    .catch((e) => {
      if (generation === epoch && (!profile || (e instanceof ApiError && e.status === 401))) {
        startupError = !(e instanceof ApiError && e.status === 401)
        clear()
      }
      throw e
    })
    .finally(() => {
      if (refreshing === task) refreshing = undefined
    })
  refreshing = task
  return task
}
export async function restore() {
  startupError = false
  const generation = epoch
  setProfile(undefined)
  try {
    await refresh()
    if (generation !== epoch) return
    const { user } = await request<MeResponse>('/auth/me', undefined, token)
    if (generation === epoch) setProfile(user)
  } catch (e) {
    if (generation === epoch) {
      startupError = !(e instanceof ApiError && e.status === 401)
      clear()
    }
  }
}
export async function api<T>(path: string, signal?: AbortSignal, body?: unknown): Promise<T> {
  return authorized((access) => request<T>(path, body, access, signal))
}
export function patch<T>(path: string, body: unknown) {
  return authorized((access) => request<T>(path, body, access, undefined, 'PATCH'))
}
export const materialFile = (offeringId: string, postId: string) =>
  base + '/auth/materials/' + encodeURIComponent(offeringId) + '/' + encodeURIComponent(postId) + '/file'

export function uploadMaterial<T>(
  path: string,
  method: 'POST' | 'PATCH',
  fields: FormData,
  signal: AbortSignal,
  progress: (percentage: number) => void,
) {
  return authorized(
    (access) =>
      new Promise<T>((resolve, reject) => {
        if (signal.aborted) {
          reject(signal.reason)
          return
        }
        const xhr = new XMLHttpRequest()
        xhr.open(method, base + path)
        xhr.withCredentials = true
        xhr.responseType = 'json'
        xhr.timeout = 600000
        xhr.ontimeout = () => reject(new DOMException('Upload timed out', 'TimeoutError'))
        xhr.setRequestHeader('Authorization', 'Bearer ' + access)
        const abort = () => xhr.abort()
        signal.addEventListener('abort', abort, { once: true })
        xhr.onloadend = () => signal.removeEventListener('abort', abort)
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable) progress(Math.round((100 * e.loaded) / e.total))
        }
        xhr.onabort = () => reject(new DOMException('Upload cancelled', 'AbortError'))
        xhr.onerror = () => reject(new Error('Network error'))
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300 && xhr.response) resolve(xhr.response as T)
          else
            reject(new ApiError(xhr.status, xhr.response?.error || 'The upload could not be completed.'))
        }
        xhr.send(fields)
      }),
  )
}
async function authorized<T>(send: (access: string) => Promise<T>): Promise<T> {
  const used = token,
    generation = epoch
  if (!used) throw new ApiError(401, 'Please sign in.')
  const current = async (access: string) => {
    const result = await send(access)
    if (generation !== epoch) throw new DOMException('Session changed', 'AbortError')
    return result
  }
  try {
    return await current(used)
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401 || generation !== epoch) throw error
    if (token === used) await refresh()
    if (!token || generation !== epoch) throw error
    try {
      return await current(token)
    } catch (e) {
      if (e instanceof ApiError && e.status === 401 && generation === epoch) clear()
      throw e
    }
  }
}
export async function changePassword(currentPassword: string, password: string) {
  await exclusive(async () => {
    await request('/auth/password/change', { currentPassword, password }, token)
    clear()
    broadcast('signed-out')
  })
}
export async function signOut() {
  // Serialize cookie changes with other tabs and refresh only if necessary.
  const generation = epoch
  await exclusive(async () => {
    if (generation !== epoch) return
    try {
      await request('/auth/logout', {}, token)
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 401) throw e
      try {
        const pair = await accountRequest<RefreshResponse>('refresh', { expectedUserId: profile?.id })
        await request('/auth/logout', {}, pair.accessToken)
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 401) throw error
      }
    }
    clear()
    broadcast('signed-out')
  })
}
window.addEventListener('storage', (event) => {
  if (event.key !== sessionKey) return
  clear()
  if (event.newValue?.startsWith('signed-in')) void restore()
})
export function message(error: unknown) {
  if (!navigator.onLine) return 'You are offline. Check your connection before trying again.'
  if (error instanceof DOMException && error.name === 'TimeoutError')
    return 'The request timed out. Check whether your changes were saved before trying again.'
  if (error instanceof ApiError) {
    if (error.status === 403) return 'You do not have access to this resource.'
    if (error.status === 404) return 'This item is no longer available.'
    return error.message
  }
  return 'Could not reach the university server. Check your connection and try again.'
}
export function teachingFile(
  path: string,
  unavailable = 'This submission is unavailable.',
  signal?: AbortSignal,
) {
  return authorized(async (access) => {
    const r = await fetch(base + path, {
      signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(120000)]),
      redirect: 'error',
      cache: 'no-store',
      headers: { Authorization: 'Bearer ' + access },
      credentials: 'include',
    })
    if (!r.ok) {
      const failure: ApiFailure | null = await r.json().catch(() => null)
      throw new ApiError(r.status, failure?.error ?? unavailable)
    }
    return r.blob()
  })
}
export async function downloadTeachingFile(path: string, name: string, unavailable?: string) {
  const blob = await teachingFile(path, unavailable)
  const link = document.createElement('a')
  link.download = name
  link.href = URL.createObjectURL(blob)
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60000)
}
