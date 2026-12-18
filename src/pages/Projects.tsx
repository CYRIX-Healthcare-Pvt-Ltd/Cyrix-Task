import { useState, type FormEvent, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronRight, FolderKanban, Plus } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import Dialog from '@/components/Dialog'
import { Alert, EmptyState, PageLoader, Spinner } from '@/components/ui'
import { useProjectMe, useProjectCall, useProjects } from '@/lib/projects'
import { shortDay } from '@/lib/tasks'
import PeoplePick from '@/components/PeoplePick'

/** Projects (mt_0027): every project I lead, made or was added to. Anyone can make one. */
export default function Projects() {
  const { employee } = useAuth()
  const { data: me } = useProjectMe()
  const open = !!(me?.make || me?.in)
  const { data, isLoading } = useProjects(open)
  const [adding, setAdding] = useState(false)
  const go = useNavigate()

  if (!me) return <PageLoader />
  if (!open) return <EmptyState icon={FolderKanban} title="No projects yet" />
  if (isLoading) return <PageLoader />

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight text-ink-900">Projects</h1>
        {me?.make && <button type="button" className="btn-primary" onClick={() => setAdding(true)}><Plus className="h-4 w-4" />New project</button>}
      </div>
      {!data?.length ? <EmptyState icon={FolderKanban} title="No projects yet" /> : (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {data.map(p => {
            const pct = p.total ? Math.round((p.done / p.total) * 100) : 0
            return (
              <li key={p.id}>
                <button type="button" onClick={() => go(`/projects/${p.id}`)} className="card btn-press flex w-full items-center gap-3 p-4 text-left hover:border-ink-300">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-ink-900">{p.name}</span>
                    <span className="block truncate text-xs text-ink-500">{p.lead}{p.go_live ? ` · go-live ${shortDay(p.go_live)}` : ''}</span>
                    <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-ink-100"><span className="block h-full rounded-full bg-green-600" style={{ width: `${pct}%` }} /></span>
                    <span className="mt-1 flex gap-2 text-xs text-ink-600">
                      <span>{p.done} of {p.total} done</span>
                      {p.late > 0 && <span className="font-semibold text-cyrixRed-700">{p.late} late</span>}
                    </span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-ink-400" />
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {adding && <ProjectForm onClose={() => setAdding(false)} onSaved={id => go(`/projects/${id}`)} me={employee ? { id: employee.id, full_name: employee.full_name, ecode: employee.ecode } : null} />}
    </div>
  )
}

type Pick = { id: string; full_name: string; ecode: string }

/** New project, or its name, lead, go-live and who else sees all of it. */
export function ProjectForm({ onClose, onSaved, me, start, remove }: {
  onClose: () => void
  onSaved?: (id: string) => void
  me: Pick | null
  /** Delete project, inside Change only (the user, 18 Dec). */
  remove?: ReactNode
  start?: { id: string; name: string; go_live: string | null; lead: Pick; members: Pick[] }
}) {
  const [name, setName] = useState(start?.name ?? '')
  const [goLive, setGoLive] = useState(start?.go_live ?? '')
  const [lead, setLead] = useState<Pick[]>(start ? [start.lead] : me ? [me] : [])
  const [members, setMembers] = useState<Pick[]>(start?.members ?? [])
  const call = useProjectCall()
  const [err, setErr] = useState<string | null>(null)

  const save = (e: FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return setErr('Give the project a name')
    if (!lead.length) return setErr('Choose the project lead')
    setErr(null)
    call.mutate({ fn: 'task_project_save', args: { p_id: start?.id ?? null, p_name: name, p_lead: lead[0].id, p_go_live: goLive || null, p_members: members.map(m => m.id) } }, {
      onSuccess: id => { onClose(); onSaved?.(id as string) },
      onError: x => setErr(x.message),
    })
  }

  return (
    <Dialog title={start ? 'Change project' : 'New project'} onClose={onClose}>
      <form onSubmit={save} className="space-y-4">
        <label className="block"><span className="label">Name</span>
          <input data-autofocus className="input" value={name} onChange={e => setName(e.target.value)} maxLength={120} placeholder="Chhattisgarh mobilization" /></label>
        <div className="grid grid-cols-2 gap-3">
          <div><span className="label">Lead</span><PeoplePick value={lead} onChange={v => setLead(v.slice(-1))} single /></div>
          <label className="block"><span className="label">Go-live</span><input type="date" className="input" value={goLive} onChange={e => setGoLive(e.target.value)} /></label>
        </div>
        <div><span className="label">Sees the whole project</span><PeoplePick value={members} onChange={setMembers} /></div>
        {err && <Alert kind="error">{err}</Alert>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {remove}
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={call.isPending}>{call.isPending && <Spinner className="h-4 w-4" />}{start ? 'Save' : 'Make project'}</button>
        </div>
      </form>
    </Dialog>
  )
}
