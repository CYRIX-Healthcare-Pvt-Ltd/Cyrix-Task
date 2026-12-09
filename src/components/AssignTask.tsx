import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import clsx from 'clsx'
import { Check, ChevronDown, Search, UserPlus, Users } from 'lucide-react'
import Dialog from '@/components/Dialog'
import IconChip from '@/components/IconChip'
import Avatar from '@/components/Avatar'
import { CritPicker } from '@/components/Criticality'
import { Alert, Spinner } from '@/components/ui'
import { toast } from '@/components/Toast'
import { dropUploads, uploadFiles, useAttach } from '@/components/Attach'
import { WaIcon, taskMessage, waLink } from '@/lib/whatsapp'
import { ACCENT, TaskFields, fieldsProblem, pointAt, type Fields } from '@/components/TaskForm'
import { clockNow, dayInSentence, firstName, timeWords, today, useTaskAction, type Criticality, type Person } from '@/lib/tasks'

/**
 * A task the manager gives to one, several or all of the people who report to them (mt_0007; the user,
 * 24 Oct): its name, description, due date, how critical it is and remarks. Each person gets their own task,
 * "Assigned by" the manager; its due date and the rest stay as the manager set them, and once the person
 * marks it complete it waits for the manager's approval. Built for a hundred people: a search, and Select all.
 * Everyone below the manager can be given a task (mt_0013; the user, 29 Oct): their own reportees first, and a
 * team button on anyone with people under them opens that list beneath; the search finds anyone in the line.
 */
export default function AssignTask({ people, preselect, onClose }: {
  people: Person[]
  /** The person chosen on the board, already ticked. */
  preselect?: string | null
  onClose: () => void
}) {
  const now = today()
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(preselect ? [preselect] : []))
  const [q, setQ] = useState('')
  const [f, setF] = useState<Fields>({ title: '', details: '', due: now })
  const [sched, setSched] = useState(now)
  const [time, setTime] = useState('')
  // Assign to closes into one line once people are chosen; a press on it opens the list, a press outside closes it
  // (the user, 20 Nov: "so this will be always open?").
  const [listOpen, setListOpen] = useState(false)
  const listBox = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!listOpen) return
    const out = (e: PointerEvent) => { if (!listBox.current?.contains(e.target as Node)) setListOpen(false) }
    document.addEventListener('pointerdown', out)
    return () => document.removeEventListener('pointerdown', out)
  }, [listOpen])
  const [crit, setCrit] = useState<Criticality | null>(null)
  const [remarks, setRemarks] = useState('')
  const [error, setError] = useState<string | null>(null)
  // Given: what was said, then Tell on WhatsApp or OK (the user, 1 Dec).
  const [given, setGiven] = useState<{ said: string; text: string } | null>(null)
  const [tried, setTried] = useState(false)
  const act = useTaskAction()
  const [files, setFiles] = useState<File[]>([])
  const attach = useAttach({ files, onChange: setFiles })
  const [uploading, setUploading] = useState(false)

  const [opened, setOpened] = useState<Set<string>>(() => new Set())
  const under = useMemo(() => {
    const m = new Map<string, Person[]>()
    for (const p of people) if (p.manager_id) m.set(p.manager_id, [...(m.get(p.manager_id) ?? []), p])
    return m
  }, [people])
  // Each person with how deep they sit: my own reportees, then the teams opened under them; a search finds anyone.
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    if (needle) return people.filter(p => `${p.full_name} ${p.ecode} ${p.designation ?? ''}`.toLowerCase().includes(needle)).map(p => ({ p, depth: 0 }))
    const ids = new Set(people.map(p => p.id))
    const out: Array<{ p: Person; depth: number }> = []
    const walk = (list: Person[], depth: number) => {
      for (const p of list) { out.push({ p, depth }); if (opened.has(p.id)) walk(under.get(p.id) ?? [], depth + 1) }
    }
    walk(people.filter(p => !p.manager_id || !ids.has(p.manager_id)), 0)
    return out
  }, [people, q, opened, under])
  const flipOpen = (id: string) => setOpened(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const allShown = shown.length > 0 && shown.every(({ p }) => chosen.has(p.id))
  const flip = (id: string) => setChosen(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const flipShown = () => setChosen(s => { const n = new Set(s); for (const { p } of shown) { if (allShown) n.delete(p.id); else n.add(p.id) } return n })

  const problem = chosen.size === 0 ? 'Choose who the task is for.' : (!sched ? 'Choose the scheduled date.' : sched < now ? 'The scheduled date cannot be before today.' : null) ?? fieldsProblem(f, now) ?? (f.details.trim() ? null : 'Add a task description.') ?? (f.due < sched ? 'The due date cannot be before the scheduled date.' : null) ?? (crit ? null : 'Choose how critical the task is.') ?? (time && f.due === now && time <= clockNow() ? 'That due time has passed.' : null) ?? (time && f.due === sched && time <= '09:00' ? 'The task reaches them at 9 AM, so the due time must be after 9 AM.' : null)
  // The window takes on the criticality's colour, as Add a task does (the user, 9 Dec).
  const accent = crit ? ACCENT[crit] : null
  const one = chosen.size === 1 ? people.find(p => chosen.has(p.id)) : null

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (problem || !crit) { setError(null); setTried(true); pointAt(e.currentTarget as HTMLElement, problem); return }
    setError(null)
    let up: Array<{ path: string; name: string }> = []
    try {
      setUploading(true)
      try { up = await uploadFiles(files) } finally { setUploading(false) }
      const n = await act.mutateAsync({ fn: 'task_assign', args: {
        p_people: [...chosen], p_title: f.title, p_details: f.details, p_due_on: f.due, p_criticality: crit, p_remarks: remarks, p_release_on: sched, p_due_at: time || null,
        p_files: up.length ? up : null,
      } }) as number
      const who = n === 1 && one ? firstName(one.full_name) : `${n} people`
      setGiven({
        said: `Assigned to ${who}${sched > now ? `, from ${dayInSentence(sched, now)} 9 AM` : ''}, due ${dayInSentence(f.due, now)}${time ? ` by ${timeWords(time)}` : ''}`,
        text: taskMessage('new', { title: f.title, due_on: f.due, due_at: time || null, criticality: crit }),
      })
    } catch (err) {
      await dropUploads(up.map(u => u.path))
      setError((err as Error).message)
    }
  }

  if (given) {
    return (
      <Dialog title="Task assigned" icon={<IconChip icon={UserPlus} tone="teal" />} onClose={onClose}>
        <p className="text-sm font-medium text-ink-800">{given.said}</p>
        <div className="mt-4 grid grid-cols-[minmax(0,1fr)_auto] gap-2">
          <a href={waLink(given.text)} target="_blank" rel="noopener noreferrer" onClick={() => toast('Opening WhatsApp')}
            className="btn-press inline-flex items-center justify-center gap-2 rounded-xl bg-[#128C7E] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#0B6B60]">
            <WaIcon className="wa-ring h-5 w-5" />Tell on WhatsApp
          </a>
          <button type="button" className="btn-secondary px-5" onClick={onClose}>OK</button>
        </div>
      </Dialog>
    )
  }

  return (
    <Dialog title="Assign a task" onClose={onClose} twoSide accent={accent}
      icon={accent
        ? <span key={crit} aria-hidden className="crit-icon grid h-7 w-7 shrink-0 place-items-center rounded-lg" style={{ color: accent, background: `color-mix(in srgb, ${accent} 16%, transparent)` }}><UserPlus className="h-4 w-4" /></span>
        : <IconChip icon={UserPlus} tone="teal" />}>
      <form onSubmit={submit} className="space-y-4">
        {/* Two sides on a computer (the user, 9 Dec): who and what on the left; how critical, remarks and files on the right. */}
        <div className="grid gap-4 lg:grid-cols-2 lg:gap-6">
        <div className="min-w-0 space-y-4">
        <div ref={listBox} data-field="people">
          <div className="flex items-baseline justify-between gap-2">
            <span className="label !mb-0">Assign to</span>
            <span className="text-xs font-medium text-ink-500">{chosen.size} of {people.length} chosen</span>
          </div>
          <button type="button" onClick={() => setListOpen(o => !o)} aria-expanded={listOpen}
            className={clsx('btn-press mt-1.5 flex w-full items-center gap-2 rounded-xl border bg-surface px-3 py-2.5 text-left text-sm transition-colors',
              listOpen ? 'border-ink-400 ring-2 ring-ink-200' : 'border-ink-200 hover:bg-ink-50')}>
            <Users className="h-4 w-4 shrink-0 text-teal-600" aria-hidden />
            <span className={clsx('min-w-0 flex-1 truncate', chosen.size ? 'font-semibold text-ink-900' : 'text-ink-400')}>
              {chosen.size === 0 ? 'Choose people' : people.filter(p => chosen.has(p.id)).map(p => p.full_name).join(', ')}
            </span>
            <ChevronDown className={clsx('h-4 w-4 shrink-0 text-ink-500 transition-transform duration-200', listOpen && 'rotate-180')} aria-hidden />
          </button>
          {listOpen && <div className="mt-1.5 overflow-hidden rounded-xl border border-ink-200">
            <div className="flex items-center gap-2 border-b border-ink-100 bg-ink-50 px-3 py-2">
              <Search className="h-4 w-4 shrink-0 text-ink-400" aria-hidden />
              <input className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-ink-400" placeholder="Name or E-code" value={q} onChange={e => setQ(e.target.value)} aria-label="Find a person" />
              <button type="button" onClick={flipShown} disabled={!shown.length} className="btn-press shrink-0 rounded-md px-2 py-1 text-xs font-semibold text-teal-700 hover:bg-teal-50">
                {allShown ? 'Clear' : `Select ${q.trim() || opened.size ? 'these' : 'all'} ${shown.length}`}
              </button>
            </div>
            <ul className="max-h-56 divide-y divide-ink-100 overflow-y-auto">
              {shown.map(({ p, depth }) => {
                const on = chosen.has(p.id)
                const team = under.get(p.id)?.length ?? 0
                return (
                  <li key={p.id} className="flex items-stretch">
                    <button type="button" onClick={() => flip(p.id)} aria-pressed={on} style={{ paddingLeft: 12 + depth * 20 }}
                      className={clsx('flex min-w-0 flex-1 items-center gap-3 py-2 pr-3 text-left transition-colors', on ? 'bg-teal-50' : 'hover:bg-ink-50')}>
                      <span className={clsx('grid h-5 w-5 shrink-0 place-items-center rounded-md border-2', on ? 'border-teal-600 bg-teal-600 text-white' : 'border-ink-300')}>
                        {on && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
                      </span>
                      <Avatar name={p.full_name} src={p.avatar} className="!h-7 !w-7 !text-[10px]" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-ink-900">{p.full_name}</span>
                        <span className="block truncate text-xs text-ink-500">{p.ecode}{p.designation ? ` · ${p.designation}` : ''}{q.trim() && p.manager_name ? ` · under ${firstName(p.manager_name)}` : ''}</span>
                      </span>
                    </button>
                    {team > 0 && !q.trim() && (
                      <button type="button" onClick={() => flipOpen(p.id)} aria-expanded={opened.has(p.id)} aria-label={`${firstName(p.full_name)}’s team, ${team}`}
                        className={clsx('btn-press flex shrink-0 items-center gap-1 px-3 text-xs font-semibold', opened.has(p.id) ? 'bg-teal-50 text-teal-700' : 'text-ink-500 hover:bg-ink-50')}>
                        <Users className="h-4 w-4" aria-hidden />{team}
                        <ChevronDown className={clsx('h-3.5 w-3.5 transition-transform', opened.has(p.id) && 'rotate-180')} aria-hidden />
                      </button>
                    )}
                  </li>
                )
              })}
              {!shown.length && <li className="px-3 py-4 text-center text-sm text-ink-500">Nobody by that name</li>}
            </ul>
          </div>}
        </div>

        <TaskFields value={f} onChange={setF} now={now} scheduled={{ value: sched, onChange: setSched }} time={{ value: time, onChange: setTime, accent }} />
        </div>
        <div className="min-w-0 space-y-4">
        <div>
          <span className="label" id="assign-crit">How critical</span>
          <CritPicker value={crit} onChange={setCrit} labelledBy="assign-crit" />
        </div>
        <label className="block">
          <span className="label">Remarks</span>
          <textarea className="input min-h-[72px] resize-y" value={remarks} onChange={e => setRemarks(e.target.value)} maxLength={2000} rows={2} placeholder="Anything they should keep in mind" />
        </label>
        {attach.body}
        </div>
        </div>

        {(error || (tried && problem)) && <Alert kind="error">{error ?? problem}</Alert>}
        <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary transition-colors duration-300" disabled={act.isPending || uploading}
            style={accent && !problem ? { background: accent, color: crit === 'moderate' ? 'rgb(40 24 0)' : '#fff', borderColor: accent } : undefined}>
            {act.isPending || uploading ? <Spinner className="h-4 w-4" /> : <UserPlus className="h-4 w-4" />}
            {chosen.size <= 1 ? (one ? `Assign to ${firstName(one.full_name)}` : 'Assign') : `Assign to ${chosen.size} people`}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
