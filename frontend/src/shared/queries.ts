import { useQuery } from '@tanstack/react-query'
import { useLocation } from 'react-router-dom'
import { useState, useEffect, useRef } from 'react'
import { api, queries } from '../app/session'
import type {
  ApiData,
  EnrollmentItem,
  OfferingItem,
  CoursePost,
  RegistrationNotice,
  PreviewResponse,
  ScheduleResponse,
  TermsResponse,
  UserProfile,
} from './contracts'
import { groupFeed } from './academic'

async function pages<T>(
  path: string,
  signal: AbortSignal,
  read: (url: string, signal: AbortSignal) => Promise<T[]>,
) {
  const all: T[] = []
  for (let offset = 0; ; offset += 100) {
    const url = path + (path.includes('?') ? '&' : '?') + 'limit=100&offset=' + offset
    const page = await read(url, signal)
    all.push(...page)
    if (page.length < 100) return all
  }
}
export const list = <T>(path: string, signal: AbortSignal) =>
  pages<T>(path, signal, async (url, s) => (await api<ApiData<T[]>>(url, s)).data)
export const postKey = (userId: string) => ['posts', userId]
export const rosterList = <T>(courseId: string, signal: AbortSignal) =>
  pages<T>(
    '/offerings/' + courseId + '/roster',
    signal,
    async (url, s) => (await api<ApiData<{ enrollments: T[] }>>(url, s)).data.enrollments,
  )
export function usePortal(user: UserProfile) {
  const student = user.role === 'STUDENT'
  const key = 'hnu.term.' + user.id
  const [choice, choose] = useState(() => sessionStorage.getItem(key))
  const terms = useQuery({
    queryKey: ['terms', user.id],
    enabled: student,
    queryFn: async ({ signal }) => (await api<TermsResponse>('/me/terms', signal)).data,
  })
  const term = terms.data?.find((t) => t.id === choice) ?? terms.data?.[0]
  const id = term?.id
  const query = id ? '?termId=' + encodeURIComponent(id) : ''
  const offerings = useQuery({
    queryKey: ['offerings', user.id, id],
    enabled: !student || !!term,
    queryFn: ({ signal }) => list<OfferingItem>('/offerings' + query, signal),
  })
  const enrollments = useQuery<EnrollmentItem[]>({
    queryKey: ['enrollments', user.id, id],
    refetchInterval: (q) => (q.state.data?.some((e) => e.status === 'WAITLISTED') ? 60000 : false),
    enabled: !!id,
    queryFn: ({ signal }) => list<EnrollmentItem>('/me/enrollments' + query, signal),
  })
  const schedule = useQuery({
    queryKey: ['schedule', user.id, id],
    enabled: !!id,
    queryFn: async ({ signal }) => (await api<ScheduleResponse>('/me/schedule' + query, signal)).data,
  })
  const preview = useQuery({
    queryKey: ['preview', user.id, id],
    enabled: !!id,
    queryFn: async ({ signal }) =>
      (await api<PreviewResponse>('/me/registration-preview' + query, signal)).data,
  })
  const courses = offerings.data ?? []
  const home = useLocation().pathname === '/home'
  const feed = useQuery({
    queryKey: [...postKey(user.id), id, home, courses.map((c) => c.id).join(',')],
    enabled: courses.length > 0,
    queryFn: async ({ signal }) => {
      type Entry = CoursePost & { offeringId: string }
      const path = '/offerings/feed/posts' + query
      return home
        ? (await api<ApiData<Entry[]>>(path + (query ? '&' : '?') + 'limit=100', signal)).data
        : list<Entry>(path, signal)
    },
  })
  const byId = new Map(courses.map((o) => [o.id, o]))
  const feeds = courses.length ? [feed] : []
  const posts = groupFeed(
    (feed.data ?? []).flatMap((p) => {
      const offering = byId.get(p.offeringId)
      return offering ? [{ ...p, offering }] : []
    }),
  )
  type Update = {
    key: string
    kind: string
    at: string
    offeringId: string
    taskId: string
    course: string
    title: string
    read: boolean
  }
  const learning = useQuery({
    queryKey: ['learning', user.id, id],
    enabled: !!id,
    queryFn: async ({ signal }) =>
      (await api<ApiData<Update[]>>('/me/teaching-notices' + query, signal)).data,
    refetchInterval: 30000,
  })
  const notices = useQuery({
    queryKey: ['notices', user.id, id],
    enabled: !!id,
    queryFn: async ({ signal }) =>
      (
        await api<ApiData<RegistrationNotice[]>>(
          '/me/registration-requests/notices' + query + '&limit=20',
          signal,
        )
      ).data,
    refetchInterval: 30000,
  })
  const prev = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!notices.data) return
    const key = id + ':' + (notices.data[0]?.id ?? '')
    if (prev.current && prev.current !== key) {
      for (const k of ['offerings', 'preview', 'schedule', 'enrollments'])
        void queries.invalidateQueries({ queryKey: [k, user.id, id] })
    }
    prev.current = key
  }, [notices.data, id, user.id])
  const announcements = posts.filter((p) => p.kind === 'ANNOUNCEMENT')
  const selectTerm = (value: string) => {
    sessionStorage.setItem(key, value)
    choose(value)
  }
  return {
    user,
    student,
    terms,
    term,
    selectTerm,
    offerings,
    enrollments,
    schedule,
    preview,
    feeds,
    notices,
    learning,
    posts,
    announcements,
    courses,
  }
}
export type Portal = ReturnType<typeof usePortal>
