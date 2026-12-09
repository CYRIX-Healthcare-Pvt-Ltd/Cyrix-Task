import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query'
import { supabase, friendlyError } from '@/lib/supabase'
import { localDay } from '@/lib/when'
import type { Tone } from '@/lib/tones'

/** Where a task stands: to do, waiting for the manager's approval, or approved. */
export type TaskStatus = 'open' | 'done' | 'approved'

/** How critical a task is — chosen by the person, changeable by their manager. */
export type Criticality = 'critical' | 'moderate' | 'non_critical'
export const CRIT_ORDER: Criticality[] = ['critical', 'moderate', 'non_critical']

export interface Task {
  id: string
  employee_id: string
  employee_name: string
  employee_ecode: string
  title: string
  details: string | null
  /** "2026-10-07" */
  due_on: string
  /** The day it reaches the person at 9 AM (mt_0014). */
  release_on?: string
  /** "17:30:00"; null = any time that day (mt_0016). */
  due_at?: string | null
  /** The owner's own task: their manager is told when it is added, completed and overdue (mt_0016). */
  notify_manager?: boolean
  /** The first name of the manager who last changed the due date; null while it is the person's own. Once set, only the manager changes it (mt_0005). */
  due_set_by: string | null
  criticality: Criticality
  /** The first name of the manager who last changed how critical it is; null while it is the person's own choice. Once set, only the manager changes it (mt_0004). */
  criticality_set_by: string | null
  status: TaskStatus
  /** What they did to complete it — required when they mark it complete. */
  done_note: string | null
  done_at: string | null
  approved_at: string | null
  approved_by_name: string | null
  created_at: string
  updated_at: string
  reminders: number
  last_reminded_at: string | null
  comments: number
  sent_back: number
  /** Times the manager reopened it after approving it. */
  reopened: number
  /** Steps the other side took that this person has not opened yet. */
  unseen: number
  unseen_kinds: EventKind[] | null
  /** The manager who assigned it; null for a task the person added (mt_0007). Only an assigned task waits for approval. */
  assigned_by_name: string | null
  /** The manager's remarks on an assigned task. */
  remarks: string | null
  /** How far along a task still to do is: 0, 25, 50 or 75; completing it is 100. */
  progress: number
  /** Made from a mail in Outlook (mt_0025): its subject; the link only for the task's maker. */
  mail_subject?: string | null
  mail_link?: string | null
}

/** The steps of progress, as the person picks them (the user, 24 Oct: "if selected in progress we can show 50%"). */
export const PROGRESS: Array<[number, string]> = [[0, 'Not started'], [25, 'Started'], [50, 'In progress'], [75, 'Almost done']]
/** The bar's colour by how far it is, as the stage dots: started light blue, in progress blue, almost done indigo; red when overdue (the user, 18 Nov: "why the bar color is not based on the %?"). */
export const progressColor = (p: number, overdue = false): string =>
  overdue ? 'rgb(239 68 68)' : p >= 100 ? 'rgb(34 197 94)' : p >= 75 ? 'rgb(99 102 241)' : p >= 50 ? 'rgb(14 165 233)' : p >= 25 ? 'rgb(125 211 252)' : 'rgb(148 163 184)'
export const progressWord = (p: number) => PROGRESS.find(([v]) => v === p)?.[1] ?? 'Not started'
/** When an assigned task reaches the person: 9 AM, India, on its day (mt_0010). */
export const releaseAt = (due: string) => Date.parse(`${due}T09:00:00+05:30`)
/**
 * Assigned for later and not yet with the person: the manager sees it as Scheduled; it counts in nothing until then
 * (the user, 24 Oct: "show in pending, but for calculation don't use future tasks").
 */
export const isScheduled = (t: Pick<Task, 'assigned_by_name' | 'status' | 'due_on' | 'release_on'>, at = Date.now()) =>
  !!t.assigned_by_name && t.status === 'open' && at < releaseAt(t.release_on ?? t.due_on)
/** "27 Oct, 9 AM" */
/** Hours from when the task reached the person — 9 AM on its scheduled date, if later than when it was added (the user, 29 Oct) — to marking it complete. */
export const tatHours = (t: Pick<Task, 'created_at' | 'done_at' | 'release_on' | 'assigned_by_name'>): number | null =>
  t.done_at ? Math.max(0, Date.parse(t.done_at) - Math.max(Date.parse(t.created_at), t.assigned_by_name && t.release_on ? releaseAt(t.release_on) : 0)) / 3_600_000 : null

export const releaseWords = (due: string) => `${shortDay(due)}, 9 AM`

/** Approved for an assigned task; completed for one the person added, which needs no approval (mt_0007). */
export const closedWord = (t: Pick<Task, 'assigned_by_name'>) => (t.assigned_by_name ? 'Approved' : 'Completed')

export type EventKind = 'created' | 'edited' | 'criticality' | 'due' | 'comment' | 'reminder' | 'done' | 'sent_back' | 'approved' | 'reopened' | 'assigned' | 'progress'

export interface TaskEvent {
  id: string
  kind: EventKind
  by_id: string | null
  by_name: string | null
  note: string | null
  at: string
  seen_at: string | null
}

export interface Me {
  manager_id: string | null
  manager_name: string | null
  manager_has_module: boolean
  /** How many people who report to this person keep tasks here. */
  team: number
}

export interface Person {
  id: string
  full_name: string
  ecode: string
  designation: string | null
  avatar: string | null
  /** Whom they report to: everyone below me is here, not only my own reportees (mt_0013). */
  manager_id?: string | null
  manager_name?: string | null
}

/* ------------------------------------------------------------------ */
/* Days                                                                */
/* ------------------------------------------------------------------ */

/** Days are "YYYY-MM-DD" throughout, worked out at midnight UTC so no clock shift can move one. */
const atUtc = (day: string): Date => {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}
const dayOf = (d: Date): string => d.toISOString().slice(0, 10)

export const today = (): string => localDay()

export function addDays(day: string, n: number): string {
  const d = atUtc(day)
  d.setUTCDate(d.getUTCDate() + n)
  return dayOf(d)
}

/** Whole days from a to b: 1 when b is the day after a. */
export const daysBetween = (a: string, b: string): number =>
  Math.round((atUtc(b).getTime() - atUtc(a).getTime()) / 86_400_000)

/** "2026-10" */
export const monthOf = (day: string): string => day.slice(0, 7)

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number)
  return dayOf(new Date(Date.UTC(y, m - 1 + n, 1))).slice(0, 7)
}

/** The month as the calendar shows it: whole weeks, Sunday first, as calendars in India are. */
export function monthGrid(month: string): string[] {
  const first = atUtc(`${month}-01`)
  const [y, m] = month.split('-').map(Number)
  const last = new Date(Date.UTC(y, m, 0))
  const start = addDays(`${month}-01`, -first.getUTCDay())
  const end = addDays(dayOf(last), 6 - last.getUTCDay())
  const days: string[] = []
  for (let d = start; d <= end; d = addDays(d, 1)) days.push(d)
  return days
}

const fmt = (day: string, o: Intl.DateTimeFormatOptions) => atUtc(day).toLocaleDateString(undefined, { ...o, timeZone: 'UTC' })

/** "October 2026" */
export const monthTitle = (month: string): string => fmt(`${month}-01`, { month: 'long', year: 'numeric' })

/** "8 Oct", with the year only when it is not this year's. */
export const shortDay = (day: string): string =>
  fmt(day, { day: 'numeric', month: 'short', ...(day.slice(0, 4) !== today().slice(0, 4) ? { year: 'numeric' } : {}) })

/** "Today", "Tomorrow", "Yesterday", else "Wednesday, 8 Oct". */
export function dayTitle(day: string, now = today()): string {
  const gap = daysBetween(now, day)
  if (gap === 0) return 'Today'
  if (gap === 1) return 'Tomorrow'
  if (gap === -1) return 'Yesterday'
  return `${fmt(day, { weekday: 'long' })}, ${shortDay(day)}`
}

/** "today", "tomorrow", else "Wednesday, 8 Oct" — to sit inside a sentence. */
export function dayInSentence(day: string, now = today()): string {
  const t = dayTitle(day, now)
  return ['Today', 'Tomorrow', 'Yesterday'].includes(t) ? t.toLowerCase() : t
}

/* ------------------------------------------------------------------ */
/* How a task looks                                                    */
/* ------------------------------------------------------------------ */

/** What the person sees a task as: to do, overdue, waiting for approval, or approved. */
export type Look = 'todo' | 'overdue' | 'waiting' | 'approved'

export function lookOf(t: Pick<Task, 'status' | 'due_on'> & { due_at?: string | null }, now = today()): Look {
  if (t.status === 'approved') return 'approved'
  if (t.status === 'done') return 'waiting'
  // A due time (mt_0016) makes it overdue from that time on its day; without one the whole day is allowed.
  if (t.due_on === now && t.due_at && now === today() && clockNow() > t.due_at.slice(0, 5)) return 'overdue'
  return t.due_on < now ? 'overdue' : 'todo'
}

/** "14:05", India time. */
export const clockNow = (): string => new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' })

/** "17:30:00" → "5:30 pm" */
export function timeWords(t: string): string {
  const [h, m] = t.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`
}

export const LOOK_TONE: Record<Look, Tone> = { todo: 'sky', overdue: 'red', waiting: 'amber', approved: 'green' }
export const LOOK_ORDER: Look[] = ['overdue', 'todo', 'waiting', 'approved']

/** The calendar's dot for each look: literal classes, so Tailwind keeps them. */
export const LOOK_DOT: Record<Look, string> = {
  todo: 'bg-sky-500',
  overdue: 'bg-cyrixRed-600',
  waiting: 'bg-amber-500',
  approved: 'bg-green-600',
}

/** Days a task is past its due date: still to do today, or when it was marked complete. */
export function daysLate(t: Pick<Task, 'status' | 'due_on' | 'done_at'>, now = today()): number {
  const until = t.status === 'open' ? now : t.done_at ? localDay(t.done_at) : now
  return Math.max(0, daysBetween(t.due_on, until))
}

/** "Kevin" from "Kevin R" — how a one-person screen names somebody. */
export const firstName = (full: string | null | undefined): string => (full ?? '').trim().split(/\s+/)[0] ?? ''

/* ------------------------------------------------------------------ */
/* Reading                                                             */
/* ------------------------------------------------------------------ */

async function call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new Error(friendlyError(error))
  return data as T
}

export function useMe() {
  return useQuery({
    queryKey: ['tasks', 'me'],
    queryFn: () => call<Me | null>('task_me'),
  })
}

export interface Range { from: string; to: string }

/**
 * Tasks: mine, one person's, or (team) everyone's who reports to me. Every
 * task still to do or waiting is there whatever its date; approved ones only
 * when due in the range — the weeks the calendar shows.
 */
export function useTasks(range: Range, who: { employeeId?: string; team?: boolean } = {}, enabled = true) {
  return useQuery({
    enabled,
    queryKey: ['tasks', 'list', range.from, range.to, who.employeeId ?? null, !!who.team],
    // A thousand at a time: the server hands back at most 1,000 a call, and a team's tasks over time run past that.
    queryFn: async () => {
      const out: Task[] = []
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase.rpc('task_list', {
          p_from: range.from, p_to: range.to, p_employee_id: who.employeeId ?? null, p_team: !!who.team,
        }).range(from, from + 999)
        if (error) throw new Error(friendlyError(error))
        out.push(...((data ?? []) as Task[]))
        if ((data ?? []).length < 1000) break
      }
      return out
    },
    // Turning a month keeps the last one on screen until the next arrives.
    placeholderData: keepPreviousData,
  })
}

export function usePeople(enabled = true) {
  return useQuery({
    enabled,
    queryKey: ['tasks', 'people'],
    queryFn: () => call<Person[]>('task_people'),
  })
}

export function useHistory(taskId: string | null) {
  return useQuery({
    enabled: !!taskId,
    queryKey: ['tasks', 'history', taskId],
    queryFn: () => call<TaskEvent[]>('task_history', { p_task_id: taskId }),
  })
}

/* ------------------------------------------------------------------ */
/* Doing                                                               */
/* ------------------------------------------------------------------ */

export type Action =
  | { fn: 'task_add'; args: { p_title: string; p_details: string; p_due_on: string; p_criticality: Criticality; p_due_at: string | null; p_notify_manager: boolean; p_files?: Array<{ path: string; name: string }> | null } }
  | { fn: 'task_edit'; args: { p_task_id: string; p_title: string; p_details: string; p_due_on: string; p_due_at?: string | null; p_set_time?: boolean } }
  | { fn: 'task_set_criticality'; args: { p_task_id: string; p_criticality: Criticality } }
  | { fn: 'task_set_due'; args: { p_task_id: string; p_due_on: string } }
  | { fn: 'task_reopen'; args: { p_task_id: string; p_note: string; p_due_on: string | null } }
  | { fn: 'task_done'; args: { p_task_id: string; p_note: string } }
  | { fn: 'task_comment'; args: { p_task_id: string; p_note: string; p_files?: Array<{ path: string; name: string }> | null } }
  | { fn: 'task_remind'; args: { p_task_id: string; p_note: string | null } }
  | { fn: 'task_approve'; args: { p_task_id: string; p_note: string | null } }
  | { fn: 'task_send_back'; args: { p_task_id: string; p_note: string } }
  | { fn: 'task_delete'; args: { p_task_id: string } }
  | { fn: 'task_seen'; args: { p_task_id: string } }
  | { fn: 'task_progress'; args: { p_task_id: string; p_progress: number; p_note: string } }
  | { fn: 'task_set_notify'; args: { p_task_id: string; p_on: boolean } }
  | { fn: 'task_assign'; args: { p_people: string[]; p_title: string; p_details: string; p_due_on: string; p_criticality: Criticality; p_remarks: string; p_release_on: string; p_due_at: string | null; p_files?: Array<{ path: string; name: string }> | null } }

/** Every change goes through one of the database's task functions, and then everything shown is read again. */
export function useTaskAction() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (a: Action) => call<unknown>(a.fn, a.args),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['tasks'] }),
  })
}
