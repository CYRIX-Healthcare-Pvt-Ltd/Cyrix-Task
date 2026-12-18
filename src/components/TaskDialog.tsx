import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import clsx from 'clsx'
import {
  ArrowLeft, BadgeCheck, BellRing, CalendarClock, CheckCircle2, Circle, Clock3, ExternalLink, Mail, MessageSquare, Gauge, Pencil, Plus, RotateCcw, Send, Trash2, Undo2, UserPlus, TrendingUp,
  type LucideIcon,
} from 'lucide-react'
import DropPick from '@/components/DropPick'
import Dialog from '@/components/Dialog'
import PassTo from '@/components/PassTo'
import { CritPicker, CritPill, critOf } from '@/components/Criticality'
import IconChip from '@/components/IconChip'
import { Alert, Spinner } from '@/components/ui'
import { toast } from '@/components/Toast'
import { FileList, dropUploads, uploadFiles, useAttach, useTaskFiles, type TaskFile } from '@/components/Attach'
import { WaIcon, taskMessage, waLink } from '@/lib/whatsapp'
import { DueField, TaskFields, dueProblem, fieldsProblem, type Fields } from '@/components/TaskForm'
import type { Opening } from '@/components/TaskRow'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { TONE_CLASS, type Tone } from '@/lib/tones'
import { dateTime } from '@/lib/when'
import {
  PROGRESS, closedWord, progressColor, isScheduled, releaseWords, dayInSentence, dayTitle, daysLate, firstName, lookOf, today, useHistory, useTaskAction,
  type Action, type Criticality, type EventKind, type Look, type Me, type Task, type TaskEvent,
  timeWords,
} from '@/lib/tasks'

type Step = 'view' | 'complete' | 'edit' | 'remind' | 'reminded' | 'due' | 'approve' | 'sendback' | 'reopen' | 'delete'

const STEP_TITLE: Record<Exclude<Step, 'view'>, string> = {
  complete: 'Mark as completed', edit: 'Change the task', remind: 'Send a reminder', reminded: 'Reminder sent', due: 'Change the due date',
  approve: 'Approve', sendback: 'Send back', reopen: 'Reopen the task', delete: 'Delete the task',
}

const LOOK_ICON: Record<Look, [LucideIcon, Tone, string]> = {
  todo: [Circle, 'sky', 'To do'],
  overdue: [Circle, 'red', 'Overdue'],
  waiting: [Clock3, 'amber', 'Waiting for approval'],
  approved: [CheckCircle2, 'green', 'Approved'],
}

const EVENT: Record<EventKind, [LucideIcon, Tone, string]> = {
  created: [Plus, 'slate', 'added the task'],
  edited: [Pencil, 'slate', 'changed the task'],
  criticality: [Gauge, 'orange', 'changed how critical it is'],
  due: [CalendarClock, 'sky', 'changed the due date'],
  comment: [MessageSquare, 'indigo', 'commented'],
  reminder: [BellRing, 'violet', 'sent a reminder'],
  done: [CheckCircle2, 'amber', 'marked it complete'],
  sent_back: [Undo2, 'rose', 'sent it back'],
  approved: [BadgeCheck, 'green', 'approved it'],
  reopened: [RotateCcw, 'orange', 'reopened it'],
  assigned: [UserPlus, 'teal', 'assigned the task'],
  progress: [TrendingUp, 'sky', 'updated the progress'],
}
/** A step this version does not know yet — one a later version added — still shows, plainly. */
const OTHER_EVENT: [LucideIcon, Tone, string] = [Pencil, 'slate', 'changed the task']

const NL = String.fromCharCode(10)
const plural =(n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/**
 * A task: what it is, where it stands, its history and comments, and what
 * the reader may do with it.
 *
 * The person whose task it is marks it complete (saying what they did) or
 * changes it while it is to do. Their reporting manager sends a reminder,
 * changes the due date, approves it or sends it back, reopens it once
 * approved, and may delete it. Both comment while it is to do; once the
 * person marks it complete, only the manager does (mt_0005). Each action
 * is a step inside the same window, with Back to the task.
 */
export default function TaskDialog({
  task: t, manage, me, opening = 'view', onClose,
}: {
  task: Task
  /** The reporting manager is reading, not the person whose task it is. */
  manage: boolean
  me: Me | null | undefined
  opening?: Opening
  onClose: () => void
}) {
  const { employee } = useAuth()
  const [step, setStep] = useState<Step>(opening)
  const [error, setError] = useState<string | null>(null)
  const act = useTaskAction()
  const seen = useTaskAction()
  const now = today()
  const look = lookOf(t, now)
  const late = daysLate(t, now)
  const owner = firstName(t.employee_name)
  const manager = firstName(me?.manager_name)

  // Opening it is seeing it: what the other side did is no longer new.
  const markedSeen = useRef(false)
  useEffect(() => {
    if (markedSeen.current || t.unseen === 0) return
    markedSeen.current = true
    seen.mutate({ fn: 'task_seen', args: { p_task_id: t.id } })
  }, [t.id, t.unseen, seen])

  const go = (s: Step) => { setError(null); setStep(s) }
  // Opened straight on a step from the list (Remind, Complete, Approve): that step is the whole window. A press outside,
  // the cross or finishing it goes back to the list, and there is no Back to a task never shown (the user, 18 Nov).
  const direct = opening !== 'view' && step === opening
  const back = direct ? undefined : () => go('view')
  const done = () => (direct ? onClose() : go('view'))

  /** Runs one action; true when it went through, the database's reason on screen when not. */
  const run = async (a: Action, said: string) => {
    setError(null)
    try {
      await act.mutateAsync(a)
      toast(said)
      return true
    } catch (e) {
      setError((e as Error).message)
      return false
    }
  }

  const [LookIcon, lookTone, lookWord0] = LOOK_ICON[look]
  // A task the person added is completed, not approved: it needs no approval (mt_0007).
  const lookWord = look === 'approved' ? closedWord(t) : lookWord0
  const assigned = !!t.assigned_by_name
  const assigner = firstName(t.assigned_by_name)
  const title = step === 'view' ? t.title : STEP_TITLE[step]

  return (
    <Dialog
      title={<span className="break-words">{title}</span>}
      label={step === 'view' ? `Task: ${t.title}` : `${title}: ${t.title}`}
      icon={<IconChip icon={step === 'view' ? LookIcon : STEP_ICON[step]} tone={step === 'view' ? lookTone : STEP_TONE[step]} />}
      onClose={step === 'view' || direct ? onClose : () => go('view')}
      wide={step === 'view'}
      twoSide={step === 'edit'}
      tools={step === 'view' && !manage && t.status === 'open' && !assigned && (
        <button type="button" onClick={() => go('edit')} aria-label="Change the task" title="Change"
          className="btn-press grid h-8 w-8 place-items-center rounded-full text-ink-500 hover:bg-ink-100 hover:text-ink-900">
          <Pencil className="h-[18px] w-[18px]" />
        </button>
      )}
    >
      {step !== 'view' && (
        <div className="rounded-lg bg-ink-50 px-3 py-2 text-sm">
          <p className="break-words font-medium text-ink-900">{t.title}</p>
          <p className="text-xs text-ink-500">{manage ? `${t.employee_name} · ` : ''}Due {dayInSentence(t.due_on, now)}{t.due_at ? `, by ${timeWords(t.due_at)}` : ''}</p>
        </div>
      )}

      {step === 'view' && (
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            <Chip tone={lookTone}>{look === 'waiting'
              ? (manage ? `${owner} completed · waiting for your approval` : `Completed · waiting for ${assigner || manager || 'your manager'}’s approval`)
              : lookWord}</Chip>
            {isScheduled(t) && <Chip tone="violet">Scheduled · {releaseWords(t.release_on ?? t.due_on)}</Chip>}
            {look === 'overdue' && <Chip tone="red">{plural(late, 'day')} overdue</Chip>}
            {t.status !== 'open' && late > 0 && <Chip tone="orange">Done {plural(late, 'day')} late</Chip>}
            {t.status === 'open' && t.reminders > 0 && <Chip tone="violet"><BellRing className="h-3 w-3" aria-hidden /> Reminded {plural(t.reminders, 'time')}</Chip>}
            {/* Notify my manager (mt_0016), at the end of this line rather than a row of its own (the user, 27 Nov).
                On a completed task too: turning it on tells the manager it was completed (mt_0021). */}
            {!assigned && (manage || manager) && (manage ? !!t.notify_manager : true) && (
              <button type="button" role="switch" aria-checked={!!t.notify_manager} disabled={act.isPending}
                onClick={() => run({ fn: 'task_set_notify', args: { p_task_id: t.id, p_on: !t.notify_manager } },
                  t.notify_manager ? (manage ? `You will not be told about ${owner}’s task` : `${manager} will not be told`) : t.status === 'open' ? `${manager} will be told` : `${manager} is told you completed it`)}
                className="btn-press ml-auto flex items-center gap-2 rounded-full py-1 pl-2 pr-1 text-xs font-semibold text-ink-700 hover:bg-ink-50 disabled:opacity-60">
                <BellRing className={t.notify_manager ? 'h-4 w-4 shrink-0 text-teal-600' : 'h-4 w-4 shrink-0 text-ink-400'} aria-hidden />
                {manage ? `Notify me` : `Notify ${manager}`}
                <span aria-hidden className={`relative h-5 w-9 shrink-0 rounded-full transition-colors duration-200 ${t.notify_manager ? 'bg-teal-600' : 'bg-ink-300'}`}>
                  <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-[left] duration-200 ${t.notify_manager ? 'left-[18px]' : 'left-0.5'}`} />
                </span>
              </button>
            )}
          </div>

          {manage && <p className="text-sm text-ink-600">{assigned ? 'Assigned to' : 'Entered by'} <span className="font-semibold text-ink-900">{t.employee_name}</span> · {t.employee_ecode}</p>}

          {/* Given by the manager: who, and their remarks (mt_0007). */}
          {assigned && (
            <div className="rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2.5">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-teal-800"><UserPlus className="h-3.5 w-3.5" aria-hidden />Assigned by {t.assigned_by_name}</p>
              {t.remarks && <p className="mt-1 whitespace-pre-wrap break-words text-sm text-ink-800">{t.remarks}</p>}
            </div>
          )}

          <FromMail taskId={t.id} />

          <CriticalityRow task={t} manage={manage} owner={owner} />
          <DueRow task={t} manage={manage} overdue={look === 'overdue'} now={now} onChange={() => go('due')} />

          {t.details
            ? <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink-800">{t.details}</p>
            : <p className="text-sm text-ink-400">No description.</p>}

          <TaskOwnFiles taskId={t.id} myId={employee?.id ?? null} open={t.status === 'open'} />

          {t.status !== 'open' && t.done_note && (
            <div className={clsx('rounded-xl border p-3.5', t.status === 'approved' ? 'border-green-200 bg-green-50' : 'border-amber-200 bg-amber-50')}>
              <p className="label !mb-1">{manage ? `What ${owner} did` : 'What you did'}</p>
              <p className="whitespace-pre-wrap break-words text-sm text-ink-900">{t.done_note}</p>
              <p className="mt-2 text-xs text-ink-500">
                Marked complete {t.done_at ? dateTime(t.done_at) : ''}
                {t.status === 'approved' && t.approved_at && assigned ? ` · approved by ${firstName(t.approved_by_name) || 'the manager'}, ${dateTime(t.approved_at)}` : ''}
              </p>
            </div>
          )}

          {/* Progress: the person's; seen by the manager (the user, 24 Oct). */}
          {t.status === 'open' && (manage
            // The bar and the two nudges on one line; on a phone the buttons are icons only (the user, 1 Dec).
            ? (
              <div className="flex items-end gap-3 sm:gap-4">
                <div className="min-w-0 flex-1"><ProgressShown value={t.progress} /></div>
                {!isScheduled(t) && (
                  <div className="flex shrink-0 gap-2">
                    <button type="button" className="btn-secondary max-sm:!px-3" onClick={() => go('remind')} aria-label="Send reminder">
                      <BellRing className="bell-ring h-4 w-4 text-violet-500" /><span className="max-sm:hidden">Send reminder</span>
                    </button>
                    <a href={waLink(taskMessage('reminder', t))} target="_blank" rel="noopener noreferrer" aria-label="WhatsApp"
                      className="btn-press inline-flex items-center gap-2 rounded-xl bg-[#128C7E] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#0B6B60] max-sm:px-3">
                      <WaIcon className="wa-ring h-4 w-4" /><span className="max-sm:hidden">WhatsApp</span>
                    </a>
                  </div>
                )}
              </div>
            )
            : <StatusPicker task={t} onCompleted={() => go('complete')} />)}
          {!manage && t.status === 'open' && <PassTo task={t} onDone={onClose} />}


          {error && <Alert kind="error">{error}</Alert>}

          <div className="flex flex-wrap gap-2">
            {!manage && t.status === 'done' && (
              <p className="text-sm text-ink-600">
                {assigner ? `${assigner} approves it, or sends it back to you with a reason.` : manager ? `${manager} approves it, or sends it back to you with a reason.` : 'It waits for your reporting manager’s approval.'}
              </p>
            )}
            {manage && t.status === 'done' && (
              <>
                <button type="button" className="btn-primary" onClick={() => go('approve')}>
                  <BadgeCheck className="h-4 w-4" /> Approve
                </button>
                <button type="button" className="btn-secondary" onClick={() => go('sendback')}>
                  <Undo2 className="h-4 w-4 text-rose-600" /> Send back
                </button>
              </>
            )}
            {/* Approved was final; now the manager can bring it back (the user, 6 Oct: "manager can reopen task even if it is completed"). */}
            {manage && t.status === 'approved' && (
              <button type="button" className="btn-secondary" onClick={() => go('reopen')}>
                <RotateCcw className="h-4 w-4 text-orange-600" /> Reopen
              </button>
            )}
          </div>

          {/* Once the person marks it complete it is with the manager, and the person's comments close (the user, 6 Oct). */}
          <History task={t} manage={manage} canComment={manage || t.status === 'open'} myId={employee?.id ?? null} owner={owner} manager={manager} />

          {manage && (
            <div className="border-t border-ink-100 pt-3">
              <button type="button" onClick={() => go('delete')} className="btn-press inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-medium text-cyrixRed-600 hover:bg-cyrixRed-50">
                <Trash2 className="h-4 w-4" /> Delete task
              </button>
            </div>
          )}
        </>
      )}

      {step === 'complete' && (
        <NoteForm
          label="What did you do to complete it?"
          placeholder="For example: checked the 14 PM dates with the hospital and sent the list"
          required minLength={3}
          help={!assigned
            ? undefined
            : !me?.manager_name
              ? 'Nobody is set as your reporting manager, so nobody can approve it. Tell HR.'
              : me.manager_has_module
                ? `It then waits for ${assigner || manager}’s approval.`
                : `${manager} does not have My Task yet, so it waits for approval until the software administrator gives it to ${manager}.`}
          button={<><CheckCircle2 className="h-4 w-4" /> Mark as completed</>}
          busy={act.isPending} error={error} onBack={back}
          onSubmit={async note => { if (await run({ fn: 'task_done', args: { p_task_id: t.id, p_note: note } }, 'Marked complete')) done() }}
        />
      )}

      {step === 'edit' && (
        <EditForm task={t} now={now} myId={employee?.id ?? null} busy={act.isPending} error={error} onBack={back} onDelete={() => go('delete')}
          onSubmit={async (f, time, files, changed) => {
            // Files added here go on the task as an update of files alone ("You added a file"), then the fields if changed.
            if (files.length) {
              setError(null)
              let up: Array<{ path: string; name: string }> = []
              try {
                up = await uploadFiles(files)
                await act.mutateAsync({ fn: 'task_comment', args: { p_task_id: t.id, p_note: '', p_files: up } })
              } catch (err) { await dropUploads(up.map(u => u.path)); setError((err as Error).message); return }
              if (!changed) { toast(files.length === 1 ? 'File added' : `${files.length} files added`); done(); return }
            }
            if (await run({ fn: 'task_edit', args: { p_task_id: t.id, p_title: f.title, p_details: f.details, p_due_on: f.due, p_due_at: time || null, p_set_time: true } }, 'Task changed')) done()
          }}
        />
      )}

      {step === 'due' && (
        <DueForm task={t} now={now} owner={owner} busy={act.isPending} error={error} onBack={back}
          onSubmit={async day => { if (await run({ fn: 'task_set_due', args: { p_task_id: t.id, p_due_on: day } }, `Due ${dayInSentence(day, now)} — ${owner} sees the change`)) done() }}
        />
      )}

      {step === 'remind' && (
        <NoteForm
          label="Add a line"
          placeholder="For example: needed by 3 PM today"
          help={`${owner} sees it on this task, marked new, the next time ${owner} opens My Task.${t.reminders > 0 && t.last_reminded_at ? ` Reminded ${plural(t.reminders, 'time')} so far, last ${dateTime(t.last_reminded_at)}.` : ''}`}
          button={<><BellRing className="bell-ring h-4 w-4" /> Send reminder</>}
          busy={act.isPending} error={error} onBack={back}
          onSubmit={async note => {
            if (!(await run({ fn: 'task_remind', args: { p_task_id: t.id, p_note: note || null } }, `Reminder sent to ${owner}`))) return
            // From the list's Remind: WhatsApp offered next (the user, 2 Dec); inside the task it already sits beside Send reminder.
            if (opening === 'remind') go('reminded'); else onClose()
          }}
        />
      )}

      {step === 'reminded' && (
        <div className="space-y-4">
          <p className="text-sm font-medium text-ink-800">Reminder sent to {owner}</p>
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
            <a href={waLink(taskMessage('reminder', t))} target="_blank" rel="noopener noreferrer"
              className="btn-press inline-flex items-center justify-center gap-2 rounded-xl bg-[#128C7E] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#0B6B60]">
              <WaIcon className="wa-ring h-5 w-5" />Also on WhatsApp
            </a>
            <button type="button" className="btn-secondary px-5" onClick={onClose}>OK</button>
          </div>
        </div>
      )}

      {step === 'approve' && (
        <>
          {t.done_note && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5">
              <p className="label !mb-1">What {owner} did</p>
              <p className="whitespace-pre-wrap break-words text-sm text-ink-900">{t.done_note}</p>
            </div>
          )}
          <NoteForm
            label={`A word for ${owner}`}
            placeholder="For example: well done"
            help="Approving closes the task."
            button={<><BadgeCheck className="h-4 w-4" /> Approve</>}
            busy={act.isPending} error={error} onBack={back}
            onSubmit={async note => { if (await run({ fn: 'task_approve', args: { p_task_id: t.id, p_note: note || null } }, `Approved — ${owner}’s task is closed`)) onClose() }}
          />
        </>
      )}

      {step === 'sendback' && (
        <NoteForm
          label="Why is it going back?"
          placeholder="For example: attach the hospital’s reply too"
          required minLength={1}
          help={`${owner} sees the reason, and the task is to do again.`}
          button={<><Undo2 className="h-4 w-4" /> Send back</>}
          busy={act.isPending} error={error} onBack={back}
          onSubmit={async note => { if (await run({ fn: 'task_send_back', args: { p_task_id: t.id, p_note: note } }, `Sent back to ${owner}`)) onClose() }}
        />
      )}

      {step === 'reopen' && (
        <ReopenForm task={t} now={now} owner={owner} busy={act.isPending} error={error} onBack={back}
          onSubmit={async (note, due) => {
            if (await run({ fn: 'task_reopen', args: { p_task_id: t.id, p_note: note, p_due_on: due === t.due_on ? null : due } }, `Reopened — ${owner} has it to do again`)) onClose()
          }}
        />
      )}

      {step === 'delete' && (
        <>
          <Alert kind="warning" title="It goes for good">
            {manage ? <>The task, its history and its comments are removed for you and for {owner}. A copy is kept in the audit log.</> : 'The task, its history and its comments are removed.'}
          </Alert>
          {error && <Alert kind="error">{error}</Alert>}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" className="btn-secondary" onClick={() => go(manage ? 'view' : 'edit')}><ArrowLeft className="h-4 w-4" /> Back</button>
            <button
              type="button" className="btn-danger" disabled={act.isPending} data-autofocus
              onClick={async () => { if (await run({ fn: 'task_delete', args: { p_task_id: t.id } }, 'Task deleted')) onClose() }}
            >
              {act.isPending ? <Spinner className="h-4 w-4" /> : <Trash2 className="h-4 w-4" />} Delete task
            </button>
          </div>
        </>
      )}
    </Dialog>
  )
}

const STEP_ICON: Record<Exclude<Step, 'view'>, LucideIcon> = {
  complete: CheckCircle2, edit: Pencil, remind: BellRing, reminded: BellRing, due: CalendarClock, approve: BadgeCheck, sendback: Undo2, reopen: RotateCcw, delete: Trash2,
}
const STEP_TONE: Record<Exclude<Step, 'view'>, Tone> = {
  complete: 'green', edit: 'slate', remind: 'violet', reminded: 'violet', due: 'sky', approve: 'green', sendback: 'rose', reopen: 'orange', delete: 'red',
}

/**
 * How critical the task is. The person changes it while it is to do; their
 * manager until it is approved. Each change is a step in the history.
 */
function CriticalityRow({ task: t, manage, owner }: { task: Task; manage: boolean; owner: string }) {
  const act = useTaskAction()
  const [error, setError] = useState<string | null>(null)
  // Once the manager has set it, it is the manager's to change (mt_0004; the user, 5 Oct).
  const setByManager = !manage && !!t.criticality_set_by
  const canChange = manage ? t.status !== 'approved' : t.status === 'open' && !setByManager
  if (!canChange) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="label !mb-0">How critical</span>
        <CritPill value={t.criticality} />
        {setByManager && t.status === 'open' && (
          <span className="text-xs text-ink-500">Set by {t.criticality_set_by}, so only {t.criticality_set_by} can change it</span>
        )}
      </div>
    )
  }
  const change = async (c: Criticality) => {
    setError(null)
    try {
      await act.mutateAsync({ fn: 'task_set_criticality', args: { p_task_id: t.id, p_criticality: c } })
      toast(manage ? `Now ${critOf(c).word} — ${owner} sees the change` : `Now ${critOf(c).word}`)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <div className="space-y-2">
      <span className="label !mb-0" id={`crit-${t.id}`}>How critical</span>
      <CritPicker value={t.criticality} onChange={c => { void change(c) }} disabled={act.isPending} labelledBy={`crit-${t.id}`} />
      {error && <Alert kind="error">{error}</Alert>}
    </div>
  )
}

/**
 * When it is due. The person moves it with Change while it is to do; the
 * manager changes it here whenever it is not approved, and when reopening
 * it. Once the manager has, it is theirs to change (mt_0005; the user,
 * 6 Oct: "once manager is changing the due date then the emp cannot change
 * it but manager can change anytime").
 */
function DueRow({ task: t, manage, overdue, now, onChange }: {
  task: Task; manage: boolean; overdue: boolean; now: string; onChange: () => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="label !mb-0">Due date</span>
      <span className={clsx('text-sm font-semibold', overdue ? 'text-cyrixRed-700' : 'text-ink-900')}>{dayTitle(t.due_on, now)}</span>
      {manage && t.status !== 'approved' && (
        <button
          type="button"
          onClick={onChange}
          aria-label="Change the due date"
          className="btn-press inline-flex items-center gap-1 rounded-lg px-2 py-1 text-sm font-medium text-ink-600 hover:bg-ink-100 hover:text-ink-900"
        >
          <CalendarClock className="h-4 w-4" aria-hidden /> Change
        </button>
      )}
      {!manage && t.due_set_by && t.status === 'open' && (
        <span className="text-xs text-ink-500">Set by {t.due_set_by}, so only {t.due_set_by} can change it</span>
      )}
    </div>
  )
}

function Chip({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={clsx('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium', TONE_CLASS[tone])}>{children}</span>
}

/** How far along it is, as the manager sees it: a bar and its word. */
function ProgressShown({ value }: { value: number }) {
  const word = PROGRESS.find(([v]) => v === value)?.[1] ?? 'Not started'
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="label !mb-0">Progress</span>
        <span className="text-sm font-semibold tabular-nums text-ink-900">{word} · {value}%</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-ink-100"><div className="h-full rounded-full transition-all duration-500" style={{ width: `${value}%`, background: progressColor(value) }} /></div>
    </div>
  )
}

/**
 * The person's status (the user, 24 Oct): Not started, Started, In progress, Almost done — and Completed, which asks
 * what they did and, for an assigned task, sends it to the manager for approval. An assigned task starts Not started.
 */
function StatusPicker({ task: t, onCompleted }: { task: Task; onCompleted: () => void }) {
  const act = useTaskAction()
  const [error, setError] = useState<string | null>(null)
  // A new stage first asks what was done (the user, 20 Nov: "remark of what you did mandatory").
  const [want, setWant] = useState<number | null>(null)
  const word = (p: number) => `${PROGRESS.find(([v]) => v === p)?.[1]} · ${p}%`
  const pick = async (p: number, note: string) => {
    setError(null)
    try {
      await act.mutateAsync({ fn: 'task_progress', args: { p_task_id: t.id, p_progress: p, p_note: note } })
      toast(word(p)); setWant(null)
    } catch (e) { setError((e as Error).message) }
  }
  if (want != null) return (
    <div className="space-y-3 rounded-xl border border-ink-200 p-3">
      <p className="text-sm font-semibold text-ink-900">{word(t.progress)} <span className="text-ink-400">→</span> {word(want)}</p>
      <NoteForm label={want < t.progress ? 'Why is it going back?' : 'What did you do?'}
        placeholder={want < t.progress ? 'For example: the hospital asked to redo the bill list' : 'For example: collected 6 of 12 bills from the hospital'}
        required minLength={3} button={<>Save</>} busy={act.isPending} error={error}
        onBack={() => { setWant(null); setError(null) }} onSubmit={note => void pick(want, note)} />
    </div>
  )
  // Status and Mark complete on one row, Mark complete in Excel's green (the user, 18 Nov).
  return (
    <div className="space-y-2">
      <span className="label" id="status-label">Status</span>
      <div className="flex items-stretch gap-2">
        <DropPick label="Status" className="flex-1" value={String(t.progress)}
          onChange={v => { if (act.isPending) return; if (v === 'done') onCompleted(); else if (Number(v) !== t.progress) { setError(null); setWant(Number(v)) } }}
          options={[...PROGRESS.map(([v, word]) => ({ key: String(v), word: `${word} · ${v}%`, mark: <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: progressColor(v) }} aria-hidden /> })),
            { key: 'done', word: 'Completed · 100%', mark: <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: progressColor(100) }} aria-hidden /> }]} />
        <button type="button" onClick={onCompleted}
          className="btn-press inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#217346] px-3.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#1a5c38]">
          <CheckCircle2 className="h-4 w-4" /> <span className="max-[380px]:hidden">Mark </span>complete
        </button>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-ink-100"><div className="h-full rounded-full transition-all duration-500" style={{ width: `${t.progress}%`, background: progressColor(t.progress), boxShadow: `0 0 4px color-mix(in srgb, ${progressColor(t.progress)} 40%, transparent)` }} /></div>
      {error && <Alert kind="error">{error}</Alert>}
    </div>
  )
}

/** One box to write in and the button that sends it — every action that carries words. */
function NoteForm({
  label, placeholder, help, button, required = false, minLength = 0, busy, error, onBack, onSubmit,
}: {
  label: string
  placeholder: string
  help?: string
  button: ReactNode
  required?: boolean
  minLength?: number
  busy: boolean
  error: string | null
  onBack?: () => void
  onSubmit: (note: string) => void
}) {
  const [note, setNote] = useState('')
  const short = required && note.trim().length < minLength
  const submit = (e: FormEvent) => { e.preventDefault(); if (!short) onSubmit(note.trim()) }
  return (
    <form onSubmit={submit} className="space-y-3">
      <label className="block">
        <span className="label">{label}</span>
        <textarea
          className="input min-h-[96px] resize-y"
          value={note}
          onChange={e => setNote(e.target.value)}
          placeholder={placeholder}
          maxLength={2000}
          rows={4}
          required={required}
          data-autofocus
        />
      </label>
      {help && <p className="text-xs leading-relaxed text-ink-500">{help}</p>}
      {error && <Alert kind="error">{error}</Alert>}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {onBack && <button type="button" className="btn-secondary" onClick={onBack}><ArrowLeft className="h-4 w-4" /> Back</button>}
        <button type="submit" className="btn-primary" disabled={busy || short}>
          {busy ? <Spinner className="h-4 w-4" /> : null}{button}
        </button>
      </div>
    </form>
  )
}

function EditForm({ task: t, now, myId, busy, error, onBack, onDelete, onSubmit }: {
  task: Task; now: string; myId: string | null; busy: boolean; error: string | null; onBack?: () => void; onDelete: () => void
  onSubmit: (f: Fields, time: string, files: File[], changed: boolean) => Promise<void>
}) {
  const [f, setF] = useState<Fields>({ title: t.title, details: t.details ?? '', due: t.due_on })
  const [time, setTime] = useState(t.due_at?.slice(0, 5) ?? '')
  const { data: taskFiles } = useTaskFiles(t.id)
  const [files, setFiles] = useState<File[]>([])
  const [saving, setSaving] = useState(false)
  const attach = useAttach({ files, onChange: setFiles, used: (taskFiles ?? []).reduce((s, x) => s + x.size, 0),
    saved: taskFiles?.length ? <FileList files={taskFiles} myId={myId} canRemove={t.status === 'open'} /> : undefined })
  const changed = f.title !== t.title || f.details !== (t.details ?? '') || f.due !== t.due_on || time !== (t.due_at?.slice(0, 5) ?? '')
  const problem = fieldsProblem(f, now, f.due === t.due_on)
  // noValidate: the box's own check would refuse an overdue task's date left as it is; fieldsProblem says what is wrong instead.
  return (
    <form noValidate onSubmit={async e => { e.preventDefault(); if (problem) return; setSaving(true); try { await onSubmit(f, time, files, changed) } finally { setSaving(false) } }} className="space-y-4">
      {/* Two sides on a computer, as Add a task (the user, 9 Dec): the task on the left, its files on the right. */}
      <div className="grid gap-4 lg:grid-cols-2 lg:gap-6">
        <div className="min-w-0 space-y-4">
          <TaskFields value={f} onChange={setF} now={now} dueSetBy={t.due_set_by} time={t.due_set_by ? undefined : { value: time, onChange: setTime }} />
        </div>
        <div className="min-w-0">{attach.body}</div>
      </div>
      <p className="text-xs text-ink-500">What you change is kept in the task’s history.</p>
      {(error || (problem && f.title.trim())) && <Alert kind="error">{error ?? problem}</Alert>}
      {/* One row (the user, 26 Nov: "why 2 rows?"): Delete on the left — a task the person added, still to do (mt_0024). */}
      <div className="flex items-center justify-end gap-2">
        <button type="button" onClick={onDelete} aria-label="Delete task" title="Delete task" className="btn-press mr-auto inline-flex items-center gap-1.5 rounded-lg px-2 py-2 text-sm font-medium text-cyrixRed-600 hover:bg-cyrixRed-50">
          <Trash2 className="h-4 w-4" /><span className="hidden sm:inline">Delete</span>
        </button>
        {onBack && <button type="button" className="btn-secondary" onClick={onBack}><ArrowLeft className="h-4 w-4" /> Back</button>}
        <button type="submit" className="btn-primary" disabled={busy || saving || !!problem}>
          {busy || saving ? <Spinner className="h-4 w-4" /> : <Pencil className="h-4 w-4" />} Save changes
        </button>
      </div>
    </form>
  )
}

/** The manager's new due date: from today to a year away. The person sees it, and it is the manager's from then on. */
function DueForm({ task: t, now, owner, busy, error, onBack, onSubmit }: {
  task: Task; now: string; owner: string; busy: boolean; error: string | null; onBack?: () => void; onSubmit: (day: string) => void
}) {
  const [due, setDue] = useState(t.due_on)
  const problem = due === t.due_on ? null : dueProblem(due, now)
  return (
    <form noValidate onSubmit={e => { e.preventDefault(); if (!problem && due !== t.due_on) onSubmit(due) }} className="space-y-4">
      <DueField value={due} onChange={setDue} now={now} autoFocus />
      <p className="text-xs leading-relaxed text-ink-500">{owner} sees the new date, marked new. From then on only you can change it.</p>
      {(error || problem) && <Alert kind="error">{error ?? problem}</Alert>}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {onBack && <button type="button" className="btn-secondary" onClick={onBack}><ArrowLeft className="h-4 w-4" /> Back</button>}
        <button type="submit" className="btn-primary" disabled={busy || !!problem || due === t.due_on}>
          {busy ? <Spinner className="h-4 w-4" /> : <CalendarClock className="h-4 w-4" />} Save due date
        </button>
      </div>
    </form>
  )
}

/** An approved task back to the person: why, and a new due date if they need more time. */
function ReopenForm({ task: t, now, owner, busy, error, onBack, onSubmit }: {
  task: Task; now: string; owner: string; busy: boolean; error: string | null; onBack?: () => void; onSubmit: (note: string, due: string) => void
}) {
  const [note, setNote] = useState('')
  const [due, setDue] = useState(t.due_on)
  const moved = due !== t.due_on
  const problem = moved ? dueProblem(due, now) : null
  const ready = note.trim() !== '' && !problem
  return (
    <form noValidate onSubmit={e => { e.preventDefault(); if (ready) onSubmit(note.trim(), due) }} className="space-y-4">
      {t.done_note && (
        <div className="rounded-xl border border-green-200 bg-green-50 p-3.5">
          <p className="label !mb-1">What {owner} did</p>
          <p className="whitespace-pre-wrap break-words text-sm text-ink-900">{t.done_note}</p>
        </div>
      )}
      <label className="block">
        <span className="label">Why is it being reopened?</span>
        <textarea
          className="input min-h-[96px] resize-y"
          value={note}
          onChange={e => setNote(e.target.value)}
          placeholder="For example: the alarm is back on the ICU 2 monitor"
          maxLength={2000}
          rows={4}
          required
          data-autofocus
        />
      </label>
      <DueField value={due} onChange={setDue} now={now} />
      <p className="text-xs leading-relaxed text-ink-500">
        {moved
          ? `${owner} sees the reason and the new due date. From then on only you can change that date.`
          : t.due_on < now
            ? `${owner} sees the reason, and the task is to do again. It was due ${dayInSentence(t.due_on, now)}, so it is overdue unless you give it a new date.`
            : `${owner} sees the reason, and the task is to do again.`}
      </p>
      {(error || problem) && <Alert kind="error">{error ?? problem}</Alert>}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {onBack && <button type="button" className="btn-secondary" onClick={onBack}><ArrowLeft className="h-4 w-4" /> Back</button>}
        <button type="submit" className="btn-primary" disabled={busy || !ready}>
          {busy ? <Spinner className="h-4 w-4" /> : <RotateCcw className="h-4 w-4" />} Reopen
        </button>
      </div>
    </form>
  )
}

/** Every step, oldest first, with who took it; and, while the reader may write one, a box to comment at the end. */
function History({ task: t, manage, canComment, myId, owner, manager }: {
  task: Task; manage: boolean; canComment: boolean; myId: string | null; owner: string; manager: string
}) {
  const { data, isLoading, error } = useHistory(t.id)
  const { data: taskFiles } = useTaskFiles(t.id)
  const act = useTaskAction()
  const [note, setNote] = useState('')
  const [failed, setFailed] = useState<string | null>(null)
  const [files, setFiles] = useState<File[]>([])
  const [uploading, setUploading] = useState(false)
  const used = (taskFiles ?? []).reduce((s, f) => s + f.size, 0)
  const attach = useAttach({ files, onChange: setFiles, used, compact: true })
  const byEvent = new Map<string, TaskFile[]>()
  for (const f of taskFiles ?? []) if (f.event_id) byEvent.set(f.event_id, [...(byEvent.get(f.event_id) ?? []), f])
  const listEnd = useRef<HTMLLIElement>(null)

  const send = async (e: FormEvent) => {
    e.preventDefault()
    if (!note.trim() && !files.length) return
    setFailed(null)
    let up: Array<{ path: string; name: string }> = []
    try {
      setUploading(true)
      try { up = await uploadFiles(files) } finally { setUploading(false) }
      await act.mutateAsync({ fn: 'task_comment', args: { p_task_id: t.id, p_note: note.trim(), p_files: up.length ? up : null } })
      setNote('')
      setFiles([])
      requestAnimationFrame(() => listEnd.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
    } catch (err) {
      await dropUploads(up.map(u => u.path))
      setFailed((err as Error).message)
    }
  }

  const to = manage ? owner : manager || 'your manager'
  return (
    <section className="space-y-3 border-t border-ink-100 pt-4" aria-label="History and comments">
      <h3 className="label !mb-0">History and comments</h3>
      {isLoading && <Spinner className="h-4 w-4 text-ink-400" />}
      {error && <Alert kind="error">{(error as Error).message}</Alert>}
      {data && (
        <ol className="space-y-3">
          {data.map(e => <EventLine key={e.id} e={e} mine={e.by_id === myId} files={byEvent.get(e.id)} myId={myId} open={t.status === 'open'} />)}
          <li ref={listEnd} aria-hidden />
        </ol>
      )}
      {canComment && files.length > 0 && attach.body}
      {canComment && (
        <form onSubmit={send} className="flex items-end gap-2">
          <label className="min-w-0 flex-1">
            <span className="sr-only">Comment to {to}</span>
            <textarea
              className="input min-h-[44px] resize-y"
              rows={1}
              value={note}
              onChange={e => setNote(e.target.value)}
              placeholder={`Write to ${to}`}
              maxLength={2000}
              onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void send(e) }}
            />
          </label>
          {attach.clip}
          <button type="submit" className="btn-secondary h-[44px] shrink-0" disabled={act.isPending || uploading || (!note.trim() && !files.length)} aria-label="Send the comment">
            {act.isPending || uploading ? <Spinner className="h-4 w-4" /> : <Send className="h-4 w-4" />}
            <span className="hidden sm:inline">Send</span>
          </button>
        </form>
      )}
      {canComment && !files.length && attach.body}
      {failed && <Alert kind="error">{failed}</Alert>}
    </section>
  )
}

/** The files that came with the task itself (added or assigned with it); an update's files show on its line. */
function TaskOwnFiles({ taskId, myId, open }: { taskId: string; myId: string | null; open: boolean }) {
  const { data } = useTaskFiles(taskId)
  const own = (data ?? []).filter(f => !f.event_id)
  if (!own.length) return null
  return (
    <div>
      <p className="label !mb-1">Attachments</p>
      <FileList files={own} myId={myId} canRemove={open} />
    </div>
  )
}

/** A change kept as {"changes":[{what, from, to}]} (mt_0018); older notes are plain words. */
function changesOf(note: string | null): Array<{ what: string; from: string; to: string }> | null {
  if (!note?.startsWith('{')) return null
  try { return (JSON.parse(note) as { changes?: Array<{ what: string; from: string; to: string }> }).changes ?? null } catch { return null }
}

function EventLine({ e, mine, files, myId, open }: { e: TaskEvent; mine: boolean; files?: TaskFile[]; myId: string | null; open: boolean }) {
  const [Icon, tone, verb0] = EVENT[e.kind] ?? OTHER_EVENT
  const back = e.kind === 'progress' && !!e.note?.startsWith('Back to ')
  const verb = back ? 'moved it back' : e.kind === 'comment' && !e.note && files?.length ? (files.length === 1 ? 'added a file' : `added ${files.length} files`) : verb0
  const who = mine ? 'You' : firstName(e.by_name) || 'Someone'
  // What was changed to what, one row each (the user, 18 Nov: "just show it what was changed to what").
  const changes = e.kind === 'edited' ? changesOf(e.note) : null
  if (changes) {
    return (
      <li className="flex gap-3">
        <IconChip icon={Icon} tone={tone} className="mt-0.5" />
        <div className="min-w-0 flex-1">
          <p className="text-sm leading-snug">
            <span className="font-semibold text-ink-900">{who}</span>{' '}
            <span className="text-ink-600">{verb}</span>
            <span className="whitespace-nowrap text-xs text-ink-400"> · {dateTime(e.at)}</span>
          </p>
          <ul className="mt-1.5 space-y-1.5">
            {changes.map((c, i) => c.what === 'Description' ? (
              <li key={i} className="rounded-lg border border-ink-100 p-2 text-sm">
                <p className="text-[11px] font-semibold uppercase tracking-label text-ink-500">{c.what}</p>
                {c.from && <p className="mt-1 whitespace-pre-wrap break-words text-ink-500 line-through decoration-ink-300">{c.from}</p>}
                <p className="mt-1 whitespace-pre-wrap break-words font-medium text-ink-900">{c.to || <span className="text-ink-400">Removed</span>}</p>
              </li>
            ) : (
              <li key={i} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-lg border border-ink-100 px-2 py-1.5 text-sm">
                <span className="text-[11px] font-semibold uppercase tracking-label text-ink-500">{c.what}</span>
                <span className="break-words text-ink-500 line-through decoration-ink-300">{c.from}</span>
                <span className="text-ink-400" aria-label="changed to">→</span>
                <span className="break-words font-semibold text-ink-900">{c.to}</span>
              </li>
            ))}
          </ul>
        </div>
      </li>
    )
  }
  // "Henry changed it to Non-critical · was Critical"; "Henry changed the due date to 9 Oct 2026 · was 30 Sep 2026".
  if ((e.kind === 'criticality' || e.kind === 'due') && e.note?.includes(' → ')) {
    const [from, to] = e.note.split(' → ')
    return (
      <li className="flex gap-3">
        <IconChip icon={Icon} tone={tone} className="mt-0.5" />
        <p className="min-w-0 flex-1 text-sm leading-snug">
          <span className="font-semibold text-ink-900">{who}</span>{' '}
          <span className="text-ink-600">{e.kind === 'due' ? 'changed the due date to' : 'changed it to'}</span>{' '}
          <span className="font-semibold text-ink-900">{to}</span>
          <span className="text-ink-500"> · was {from}</span>
          <span className="whitespace-nowrap text-xs text-ink-400"> · {dateTime(e.at)}</span>
        </p>
      </li>
    )
  }
  return (
    <li className="flex gap-3">
      <IconChip icon={Icon} tone={tone} className="mt-0.5" />
      <div className="min-w-0 flex-1">
        <p className="text-sm leading-snug">
          <span className="font-semibold text-ink-900">{who}</span>{' '}
          <span className="text-ink-600">{verb}</span>
          <span className="whitespace-nowrap text-xs text-ink-400"> · {dateTime(e.at)}</span>
        </p>
        {e.kind === 'progress' && e.note?.includes(NL) ? (
          <>
            <p className="mt-0.5 text-sm font-semibold text-ink-900">{e.note.slice(back ? 8 : 0, e.note.indexOf(NL))}</p>
            <p className="mt-1 whitespace-pre-wrap break-words rounded-lg bg-ink-50 px-3 py-2 text-sm text-ink-800">{e.note.slice(e.note.indexOf(NL) + 1)}</p>
          </>
        ) : e.note && (
          <p className={clsx(
            'mt-1 whitespace-pre-wrap break-words text-sm',
            e.kind === 'comment' || e.kind === 'reminder' || e.kind === 'sent_back' || e.kind === 'approved' || e.kind === 'reopened' || e.kind === 'assigned'
              ? 'rounded-lg bg-ink-50 px-3 py-2 text-ink-800'
              : 'text-ink-700',
          )}>
            {e.note}
          </p>
        )}
        {files && files.length > 0 && <div className="mt-1.5"><FileList files={files} myId={myId} canRemove={open} /></div>}
      </div>
    </li>
  )
}

/**
 * The mail a task was made from in Outlook (mt_0025; the user, 27 Nov): subject and sender for anyone who sees the
 * task, and Open mail for its maker — the link opens only in the mailbox it came from.
 */
function FromMail({ taskId }: { taskId: string }) {
  const [mail, setMail] = useState<{ subject: string | null; sender: string | null; link: string | null } | null>(null)
  useEffect(() => {
    let live = true
    setMail(null)
    supabase.rpc('task_mail', { p_task_id: taskId }).then(({ data }) => {
      if (live) setMail(((data ?? []) as Array<{ subject: string | null; sender: string | null; link: string | null }>)[0] ?? null)
    })
    return () => { live = false }
  }, [taskId])
  if (!mail) return null
  return (
    <div className="flex items-center gap-3 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2.5 dark:border-sky-900 dark:bg-sky-950/40">
      <Mail className="h-5 w-5 shrink-0 text-sky-600" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-ink-900">{mail.subject || '(no subject)'}</p>
        {mail.sender && <p className="truncate text-xs text-ink-500">From {mail.sender}</p>}
      </div>
      {mail.link && (
        <a href={mail.link} target="_blank" rel="noreferrer" className="btn-secondary shrink-0 !px-3 !py-1.5 text-xs">
          <ExternalLink className="h-3.5 w-3.5" aria-hidden /> Open mail
        </a>
      )}
    </div>
  )
}
