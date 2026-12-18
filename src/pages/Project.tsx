import { useMemo, useRef, useState, type FormEvent } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import clsx from 'clsx'
import { ArrowLeft, Check, Download, FileSpreadsheet, Pencil, Plus, Trash2, Undo2, Upload, X } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import Dialog from '@/components/Dialog'
import PeoplePick from '@/components/PeoplePick'
import { Alert, EmptyState, PageLoader, Spinner } from '@/components/ui'
import { ProjectForm } from '@/pages/Projects'
import { downloadTemplate, downloadTracker, itemState, PRIORITY_WORD, readTracker, STATE_WORD, useProject, useProjectCall, type ImportRow, type ItemState, type Owner, type PItem, type Project as P } from '@/lib/projects'
import { shortDay, today, type Criticality } from '@/lib/tasks'

const TAG: Record<ItemState, string> = {
  done: 'bg-green-100 text-green-900', waiting: 'bg-violet-100 text-violet-900', late: 'bg-cyrixRed-100 text-cyrixRed-900',
  open: 'bg-ink-100 text-ink-700', no_owner: 'bg-amber-100 text-amber-900', no_date: 'bg-amber-100 text-amber-900',
}
const NO_DEPT = 'Other'
const deptOf = (i: PItem) => i.dept || NO_DEPT
/** A box as tall as its words (the user, 18 Dec: "description should wrap"). */
const grow = (el: HTMLTextAreaElement | null) => { if (el) { el.style.height = 'auto'; el.style.height = `${el.scrollHeight + 2}px` } }
type PickP = { id: string; full_name: string; ecode: string; function_name?: string | null }
type Row = { title: string; priority: Criticality; details: string; start: string; due: string }

export default function Project() {
  const { id } = useParams()
  const { data: p, isLoading, error } = useProject(id)
  const [params, setParams] = useSearchParams()
  const dept = params.get('dept')
  const show = params.get('show') as ItemState | null
  const view = params.get('view') === 'tasks' ? 'tasks' : 'summary'
  const go = useNavigate()
  const now = today()
  const [editing, setEditing] = useState<PItem | 'new' | null>(null)
  const [changing, setChanging] = useState(false)
  const [rows, setRows] = useState<{ file: string; list: ImportRow[] } | null>(null)
  const [upErr, setUpErr] = useState<string | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const { employee } = useAuth()

  const depts = useMemo(() => {
    const m = new Map<string, PItem[]>()
    for (const i of p?.items ?? []) m.set(deptOf(i), [...(m.get(deptOf(i)) ?? []), i])
    return [...m.entries()]
  }, [p])

  if (isLoading) return <PageLoader />
  if (error || !p) return <EmptyState title={(error as Error)?.message ?? 'This project is gone'} />

  const states = p.items.map(i => itemState(i, now))
  const count = (s: ItemState) => states.filter(x => x === s).length
  const done = count('done')
  const open = (q: Record<string, string>) => setParams(q)

  const pickFile = async (f: File | undefined) => {
    if (!f) return
    setUpErr(null)
    try {
      const list = await readTracker(f)
      if (!list.length) return setUpErr('No tasks found under the “Task” heading')
      setRows({ file: f.name, list })
    } catch (e) { setUpErr((e as Error).message) }
    if (file.current) file.current.value = ''
  }

  const list = dept != null ? p.items.filter(i => deptOf(i) === dept) : show ? p.items.filter((_, n) => states[n] === show) : null

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-2">
        <button type="button" className="btn-icon mt-0.5" aria-label="Back" onClick={() => (list ? setParams({}) : go('/projects'))}><ArrowLeft className="h-5 w-5" /></button>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-xl font-semibold tracking-tight text-ink-900">{list ? (dept ?? STATE_WORD[show!]) : p.name}</h1>
          <p className="truncate text-xs text-ink-500">{list ? `${p.name} · ${list.length} tasks` : `${p.lead}${p.go_live ? ` · go-live ${shortDay(p.go_live)}` : ''}`}</p>
        </div>
        {p.can_edit && !list && <button type="button" className="btn-icon" aria-label="Change project" onClick={() => setChanging(true)}><Pencil className="h-4 w-4" /></button>}
      </div>

      {!list && (
        <>
          <div className="card p-4">
            <div className="h-2 overflow-hidden rounded-full bg-ink-100"><div className="h-full rounded-full bg-green-600" style={{ width: `${p.items.length ? (done / p.items.length) * 100 : 0}%` }} /></div>
            <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
              <span className="py-0.5 font-medium text-ink-700">{done} of {p.items.length} done</span>
              {(['late', 'waiting', 'no_owner', 'no_date'] as ItemState[]).map(s => count(s) > 0 && (
                <button key={s} type="button" onClick={() => open({ show: s })} className={clsx('btn-press rounded-full px-2 py-0.5 font-medium', TAG[s])}>{count(s)} {STATE_WORD[s].toLowerCase()}</button>
              ))}
            </div>
          </div>
          <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
            {p.items.length > 0 && (
              <div className="inline-flex shrink-0 self-start rounded-xl bg-ink-100 p-1">
                {([['summary', 'Summary'], ['tasks', 'Tasks']] as const).map(([k, l]) => (
                  <button key={k} type="button" aria-pressed={view === k} onClick={() => setParams(k === 'tasks' ? { view: k } : {}, { replace: true })}
                    className={clsx('rounded-lg px-4 py-1.5 text-sm font-medium', view === k ? 'bg-surface text-ink-900 shadow-sm' : 'text-ink-600')}>{l}</button>
                ))}
              </div>
            )}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:flex-1">
            <button type="button" className="btn-secondary !px-2" onClick={() => file.current?.click()}><Upload className="h-4 w-4" />Upload</button>
            <button type="button" className="btn-secondary !px-2" disabled={!p.items.length} onClick={() => void downloadTracker(p, now)}><Download className="h-4 w-4" />Download</button>
            <button type="button" className="btn-secondary !px-2" onClick={() => void downloadTemplate()}><FileSpreadsheet className="h-4 w-4" />Template</button>
            <button type="button" className="btn-primary !px-2" onClick={() => setEditing('new')}><Plus className="h-4 w-4" />Task</button>
          </div>
          </div>
          <input ref={file} type="file" accept=".xlsx" hidden onChange={e => void pickFile(e.target.files?.[0])} />
          {upErr && <Alert kind="error">{upErr}</Alert>}
          {!p.items.length ? <EmptyState title="No tasks yet" /> : view === 'tasks' ? <TaskTable items={p.items} now={now} onOpen={setEditing} /> : (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {depts.map(([d, items]) => {
                const st = items.map(i => itemState(i, now))
                const late = st.filter(s => s === 'late').length
                const noOwner = st.filter(s => s === 'no_owner').length
                const noDate = st.filter(s => s === 'no_date').length
                return (
                  <button key={d} type="button" onClick={() => open({ dept: d })} className="card btn-press p-3 text-left hover:border-ink-300">
                    <span className="block truncate font-semibold text-ink-900">{d}</span>
                    <span className="block text-xs text-ink-500">{st.filter(s => s === 'done').length} of {items.length} done</span>
                    <span className="mt-1.5 flex flex-wrap gap-1">
                      {late > 0 && <span className={clsx('rounded-full px-1.5 py-0.5 text-[11px] font-medium', TAG.late)}>{late} late</span>}
                      {noOwner > 0 && <span className={clsx('rounded-full px-1.5 py-0.5 text-[11px] font-medium', TAG.no_owner)}>{noOwner} no owner</span>}
                      {noDate > 0 && <span className={clsx('rounded-full px-1.5 py-0.5 text-[11px] font-medium', TAG.no_date)}>{noDate} no due date</span>}
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </>
      )}

      {list && <ItemList items={list} now={now} onOpen={setEditing} byCategory={dept != null} />}
      {list && dept != null && <button type="button" className="btn-secondary w-full" onClick={() => setEditing('new')}><Plus className="h-4 w-4" />Task in {dept}</button>}

      {editing && <ItemForm p={p} item={editing === 'new' ? null : editing} dept={dept ?? ''} onClose={() => setEditing(null)} />}
      {changing && employee && (
        <ProjectForm onClose={() => setChanging(false)} me={null}
          start={{ id: p.id, name: p.name, go_live: p.go_live, lead: { id: p.lead_id, full_name: p.lead, ecode: '' }, members: p.members.map(m => ({ id: m.id, full_name: m.name, ecode: m.ecode })) }}
          remove={p.can_edit ? <DeleteProject p={p} onGone={() => go('/projects')} /> : undefined} />
      )}
      {rows && <ImportConfirm p={p} rows={rows} onClose={() => setRows(null)} />}
    </div>
  )
}

/** Every task in one view: a tracker table on a computer, the department-grouped list on a phone. */
function TaskTable({ items, now, onOpen }: { items: PItem[]; now: string; onOpen: (i: PItem) => void }) {
  const byDept = [...items].sort((a, b) => deptOf(a).localeCompare(deptOf(b)) || a.sort - b.sort)
  // The headings stay under the top bar while the list scrolls (the user, 18 Dec).
  const th = 'sticky top-16 z-10 border-b border-ink-200 bg-surface px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-ink-500 first:rounded-tl-xl last:rounded-tr-xl'
  return (
    <>
      <div className="lg:hidden"><ItemList items={byDept} now={now} onOpen={onOpen} byCategory={false} /></div>
      <div className="card hidden lg:block">
        <table className="w-full text-sm">
          <thead><tr>
            {['Dept', 'Category', 'Task', 'Owner', 'Priority', 'Start', 'Due', 'Status'].map(h => <th key={h} className={th}>{h}</th>)}
          </tr></thead>
          <tbody className="divide-y divide-ink-100">
            {byDept.map(i => {
              const st = itemState(i, now)
              return (
                <tr key={i.id} onClick={() => onOpen(i)} className="cursor-pointer align-top hover:bg-ink-50">
                  <td className="px-3 py-2 text-ink-700">{deptOf(i)}</td>
                  <td className="px-3 py-2 text-ink-700">{i.category}</td>
                  <td className="px-3 py-2 font-medium text-ink-900">{i.title}</td>
                  <td className="px-3 py-2 text-ink-700">{i.owners.map(o => o.from ? `${o.name} (from ${o.from})` : o.name).join(', ') || <span className="text-ink-400">{i.owner_hint ? `Excel: ${i.owner_hint}` : '—'}</span>}</td>
                  <td className="px-3 py-2 text-ink-700">{PRIORITY_WORD[i.priority]}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-ink-700">{i.start_on ? shortDay(i.start_on) : '—'}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-ink-700">{i.due_on ? shortDay(i.due_on) : '—'}</td>
                  <td className="px-3 py-2"><span className={clsx('whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium', TAG[st])}>{STATE_WORD[st]}</span></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </>
  )
}

function ItemList({ items, now, onOpen, byCategory }: { items: PItem[]; now: string; onOpen: (i: PItem) => void; byCategory: boolean }) {
  const groups = new Map<string, PItem[]>()
  for (const i of items) { const k = byCategory ? i.category : i.dept; groups.set(k, [...(groups.get(k) ?? []), i]) }
  return (
    <div className="space-y-4">
      {[...groups.entries()].map(([g, list]) => (
        <section key={g}>
          {g && <h2 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-500">{g}</h2>}
          <ul className="space-y-2">
            {list.map(i => {
              const st = itemState(i, now)
              return (
                <li key={i.id}>
                  <button type="button" onClick={() => onOpen(i)} className="card btn-press block w-full p-3 text-left hover:border-ink-300">
                    <span className="flex items-start gap-2">
                      <span className="min-w-0 flex-1 text-sm font-semibold text-ink-900">{i.title}</span>
                      <span className={clsx('shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium', TAG[st])}>{st === 'late' && i.due_on ? `Late ${Math.round((Date.parse(now) - Date.parse(i.due_on)) / 864e5)} d` : STATE_WORD[st]}</span>
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-ink-500">
                      {[i.owners.map(o => o.from ? `${o.name} (from ${o.from})` : o.name).join(', ') || (i.owner_hint ? `Excel: ${i.owner_hint}` : ''), PRIORITY_WORD[i.priority], i.due_on ? `due ${shortDay(i.due_on)}` : ''].filter(Boolean).join(' · ')}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}

function ItemForm({ p, item, dept, onClose }: { p: P; item: PItem | null; dept: string; onClose: () => void }) {
  const [f, setF] = useState({ dept: item?.dept ?? dept, category: item?.category ?? '' })
  // One row per task: name, priority, description (the user, 18 Dec: "5 tasks for one person, priority in the same row").
  const [rows, setRows] = useState<Row[]>([{ title: item?.title ?? '', priority: item?.priority ?? 'moderate', details: item?.details ?? '', start: item?.start_on ?? '', due: item?.due_on ?? '' }])
  const [owners, setOwners] = useState<Array<{ id: string; full_name: string; ecode: string; function_name?: string | null }>>(item?.owners.map(o => ({ id: o.id, full_name: o.name, ecode: o.ecode, function_name: o.function })) ?? [])
  const [err, setErr] = useState<string | null>(null)
  const [del, setDel] = useState(false)
  const [busy, setBusy] = useState(false)
  const call = useProjectCall()
  const set = (k: keyof typeof f, v: string) => setF(x => ({ ...x, [k]: v }))
  const setRow = (n: number, k: keyof Row, v: string) => setRows(r => r.map((x, i) => (i === n ? { ...x, [k]: v } : x)))
  const catList = [...new Set(p.items.map(i => i.category).filter(Boolean))]

  const save = async (e: FormEvent) => {
    e.preventDefault()
    const list = rows.filter(r => r.title.trim())
    if (!list.length) return setErr('Give the task a name')
    const bad = list.find(r => r.start && r.due && r.due < r.start)
    if (bad) return setErr(`${bad.title}: the due date cannot be before the start`)
    setErr(null); setBusy(true)
    try {
      for (const r of list) {
        await call.mutateAsync({ fn: 'task_project_item_save', args: {
          p_id: item?.id ?? null, p_project: p.id, p_dept: f.dept, p_category: f.category, p_title: r.title, p_details: r.details,
          p_priority: r.priority, p_start: r.start || null, p_due: r.due || null, p_owners: owners.map(o => o.id),
        } })
      }
      onClose()
    } catch (x) { setErr((x as Error).message) } finally { setBusy(false) }
  }
  const named = rows.filter(r => r.title.trim()).length

  return (
    <Dialog title={item ? 'Project task' : 'New project tasks'} onClose={onClose} twoSide>
      <form onSubmit={e => void save(e)} className="space-y-4">
        <div>
          <span className="label">Owners</span>
          {/* The Excel's owner name waits in the search, not in the label (the user, 18 Dec). */}
          <PeoplePick value={owners} onChange={setOwners} start={!item?.owners.length && item?.owner_hint ? item.owner_hint.split(/[\s,/&]+/).find(w => w.length > 1) ?? '' : ''} />
        </div>
        <label className="block"><span className="label">Category</span>
          <input className="input" list="pcats" value={f.category} onChange={e => set('category', e.target.value)} maxLength={80} placeholder="Initial set up" />
          <datalist id="pcats">{catList.map(d => <option key={d} value={d} />)}</datalist></label>
        <div>
          <div className="hidden gap-2 lg:grid lg:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_6.5rem_9rem_9rem_2rem]">
            <span className="label">Task</span><span className="label">Description</span><span className="label">Priority</span><span className="label">Start</span><span className="label">Due</span><span />
          </div>
          <span className="label lg:hidden">Tasks</span>
          <ul className="space-y-2">
            {rows.map((r, n) => (
              <li key={n} className="grid grid-cols-3 items-start gap-2 rounded-xl border border-ink-200 p-2 lg:border-0 lg:p-0 lg:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_6.5rem_9rem_9rem_2rem]">
                <input data-autofocus={!item && n === 0 ? true : undefined} className="input col-span-3 lg:col-span-1" aria-label="Task" value={r.title} onChange={e => setRow(n, 'title', e.target.value)} maxLength={200} placeholder="GST registration" />
                <textarea ref={grow} rows={1} className="input col-span-3 resize-none overflow-hidden lg:col-span-1" aria-label="Description" value={r.details} onChange={e => { setRow(n, 'details', e.target.value); grow(e.currentTarget) }} maxLength={4000} placeholder="What done looks like" />
                <select className="input" aria-label="Priority" value={r.priority} onChange={e => setRow(n, 'priority', e.target.value)}>
                  {(['critical', 'moderate', 'non_critical'] as Criticality[]).map(c => <option key={c} value={c}>{PRIORITY_WORD[c]}</option>)}
                </select>
                <input type="date" className="input" aria-label="Start" value={r.start} onChange={e => setRow(n, 'start', e.target.value)} />
                <input type="date" className="input" aria-label="Due" value={r.due} min={r.start || undefined} onChange={e => setRow(n, 'due', e.target.value)} />
                {rows.length > 1
                  ? <button type="button" className="btn-icon col-span-3 justify-self-end lg:col-span-1" aria-label="Remove this task" onClick={() => setRows(x => x.filter((_, i) => i !== n))}><X className="h-4 w-4" /></button>
                  : <span className="hidden lg:block" />}
              </li>
            ))}
          </ul>
          {!item && <button type="button" className="btn-secondary mt-2 w-full" onClick={() => setRows(x => [...x, { title: '', priority: x.at(-1)?.priority ?? 'moderate', details: '', start: x.at(-1)?.start ?? '', due: x.at(-1)?.due ?? '' }])}><Plus className="h-4 w-4" />Add task</button>}
        </div>
        {item && item.owners.length > 0 && <OwnerStates owners={item.owners} isLead={p.is_lead} />}
        {err && <Alert kind="error">{err}</Alert>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
          {item && <button type="button" className="btn-secondary !text-cyrixRed-700 sm:mr-auto" onClick={() => setDel(true)}><Trash2 className="h-4 w-4" />Delete</button>}
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={busy}>{busy && <Spinner className="h-4 w-4" />}{!item && named > 1 ? `Save ${named} tasks` : 'Save'}</button>
        </div>
      </form>
      {del && item && (
        <Dialog title="Delete this task?" onClose={() => setDel(false)}>
          <p className="text-sm text-ink-700">“{item.title}” goes from the project{item.owners.length ? ', and from the owners’ My Task while not completed' : ''}.</p>
          <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" className="btn-secondary" onClick={() => setDel(false)}>Cancel</button>
            <button type="button" className="btn-danger" disabled={call.isPending} onClick={() => call.mutate({ fn: 'task_project_item_delete', args: { p_id: item.id } }, { onSuccess: onClose, onError: x => { setDel(false); setErr(x.message) } })}>Delete</button>
          </div>
        </Dialog>
      )}
    </Dialog>
  )
}

/** Each owner's progress; the lead approves or sends back a completed one, asked first. */
function OwnerStates({ owners, isLead }: { owners: Owner[]; isLead: boolean }) {
  const [ask, setAsk] = useState<{ o: Owner; act: 'approve' | 'back' } | null>(null)
  const [note, setNote] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const call = useProjectCall()
  const word = (o: Owner) => o.status === 'approved' ? 'Approved' : o.status === 'done' ? 'Completed' : o.status === 'open' ? `${o.progress ?? 0}%` : 'Not yet given'
  return (
    <div>
      <span className="label">Owners’ progress</span>
      <ul className="divide-y divide-ink-100 rounded-xl border border-ink-200">
        {owners.map(o => (
          <li key={o.id} className="px-3 py-2">
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-sm text-ink-900">{o.name}{o.from && <span className="text-xs text-ink-500"> · from {o.from}</span>}</span>
              <span className="text-xs font-medium text-ink-600">{word(o)}</span>
            </div>
            {o.status === 'done' && o.done_note && <p className="mt-0.5 text-xs text-ink-500">{o.done_note}</p>}
            {isLead && o.status === 'done' && o.task_id && (
              <div className="mt-1.5 grid grid-cols-2 gap-2">
                <button type="button" className="btn-secondary !py-1.5 text-xs" onClick={() => { setNote(''); setErr(null); setAsk({ o, act: 'back' }) }}><Undo2 className="h-3.5 w-3.5" />Send back</button>
                <button type="button" className="btn-primary !py-1.5 text-xs" onClick={() => { setNote(''); setErr(null); setAsk({ o, act: 'approve' }) }}><Check className="h-3.5 w-3.5" />Approve</button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {ask && (
        <Dialog title={ask.act === 'approve' ? `Approve ${ask.o.name}’s task?` : `Send back to ${ask.o.name}?`} onClose={() => setAsk(null)}>
          <label className="block"><span className="label">{ask.act === 'approve' ? 'Comment' : 'Why'}</span>
            <textarea data-autofocus className="input min-h-[64px]" rows={2} value={note} onChange={e => setNote(e.target.value)} maxLength={2000} /></label>
          {err && <div className="mt-2"><Alert kind="error">{err}</Alert></div>}
          <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" className="btn-secondary" onClick={() => setAsk(null)}>Cancel</button>
            <button type="button" className="btn-primary" disabled={call.isPending}
              onClick={() => {
                if (ask.act === 'back' && !note.trim()) return setErr('Say why it is going back')
                call.mutate({ fn: ask.act === 'approve' ? 'task_approve' : 'task_send_back', args: { p_task_id: ask.o.task_id, p_note: note } },
                  { onSuccess: () => setAsk(null), onError: x => setErr(x.message) })
              }}>{ask.act === 'approve' ? 'Approve' : 'Send back'}</button>
          </div>
        </Dialog>
      )}
    </div>
  )
}

function ImportConfirm({ p, rows, onClose }: { p: P; rows: { file: string; list: ImportRow[] }; onClose: () => void }) {
  const call = useProjectCall()
  const [err, setErr] = useState<string | null>(null)
  // A name with no ECODE is asked: the person picked by ECODE, name and function (the user, 18 Dec: "example rajesh").
  const names = [...new Set(rows.list.filter(r => !r.ecodes.trim() && r.owner.trim()).map(r => r.owner.trim()))]
  const [pick, setPick] = useState<Record<string, PickP | null>>({})
  const send = () => {
    const list = rows.list.map(r => ({ ...r, ecodes: r.ecodes.trim() || pick[r.owner.trim()]?.ecode || '' }))
    call.mutate({ fn: 'task_project_import', args: { p_project: p.id, p_rows: list } }, { onSuccess: onClose, onError: x => setErr(x.message) })
  }
  return (
    <Dialog title={rows.list.length === 1 ? 'Add 1 task?' : `Add ${rows.list.length} tasks?`} onClose={onClose}>
      <p className="text-sm text-ink-700">{rows.file} · to {p.name}</p>
      {names.length > 0 && (
        <div className="mt-3 space-y-2">
          <span className="label">Who is each owner?</span>
          {names.map(n => <NameMatch key={n} name={n} value={pick[n] ?? null} onChange={v => setPick(x => ({ ...x, [n]: v }))} />)}
        </div>
      )}
      {err && <div className="mt-2"><Alert kind="error">{err}</Alert></div>}
      <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
        <button type="button" className="btn-primary" disabled={call.isPending} onClick={send}>
          {call.isPending && <Spinner className="h-4 w-4" />}Add tasks</button>
      </div>
    </Dialog>
  )
}

/** One owner name from the file: a search already holding it, any name or ECODE can be typed instead. */
function NameMatch({ name, value, onChange }: { name: string; value: PickP | null; onChange: (p: PickP | null) => void }) {
  const first = name.split(/[\s,/&]+/).find(w => w.length > 1) ?? name
  return (
    <div className="grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)] items-start gap-2">
      <span className="truncate pt-2.5 text-sm font-medium text-ink-900" title={name}>{name}</span>
      <PeoplePick single start={first} value={value ? [value] : []} onChange={v => onChange(v[0] ?? null)} />
    </div>
  )
}

function DeleteProject({ p, onGone }: { p: P; onGone: () => void }) {
  const [ask, setAsk] = useState(false)
  const call = useProjectCall()
  return (
    <>
      <button type="button" className="btn-secondary !text-cyrixRed-700 sm:mr-auto" onClick={() => setAsk(true)}><Trash2 className="h-4 w-4" />Delete project</button>
      {ask && (
        <Dialog title={`Delete ${p.name}?`} onClose={() => setAsk(false)}>
          <p className="text-sm text-ink-700">{p.items.length} tasks go, and the owners’ tasks not yet completed. This cannot be undone.</p>
          <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" className="btn-secondary" onClick={() => setAsk(false)}>Cancel</button>
            <button type="button" className="btn-danger" disabled={call.isPending} onClick={() => call.mutate({ fn: 'task_project_delete', args: { p_project: p.id } }, { onSuccess: onGone })}>Delete</button>
          </div>
        </Dialog>
      )}
    </>
  )
}
