import { useState } from 'react'
import { Forward } from 'lucide-react'
import Dialog from '@/components/Dialog'
import PeoplePick from '@/components/PeoplePick'
import { Alert, Spinner } from '@/components/ui'
import { useProjectCall, useProjectTags } from '@/lib/projects'
import type { Task } from '@/lib/tasks'
import { toast } from '@/components/Toast'

type Pick = { id: string; full_name: string; ecode: string; function_name?: string | null }

/**
 * Pass to (mt_0029; the user, 18 Dec): a project task's owner hands it to anybody, since a project has no hierarchy.
 * The new owner gets it; this person keeps it under Passed on; the project lead still approves. Asked first.
 */
export default function PassTo({ task: t, onDone }: { task: Task; onDone: () => void }) {
  const { data: tags } = useProjectTags()
  const [open, setOpen] = useState(false)
  const [who, setWho] = useState<Pick[]>([])
  const [note, setNote] = useState('')
  const [ask, setAsk] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const call = useProjectCall()
  const tag = tags?.[t.id]
  if (!tag) return null

  return (
    <>
      <button type="button" className="btn-secondary w-full" onClick={() => setOpen(true)}><Forward className="h-4 w-4" />Pass to</button>
      {open && (
        <Dialog title="Pass to" onClose={() => setOpen(false)}>
          <div className="space-y-4">
            <p className="text-sm text-ink-600">{t.title} · {tag.project}</p>
            <div><span className="label">Who takes it</span><PeoplePick single value={who} onChange={setWho} /></div>
            <label className="block"><span className="label">Note</span>
              <textarea className="input min-h-[64px]" rows={2} value={note} onChange={e => setNote(e.target.value)} maxLength={2000} placeholder="Sreemon handles IT purchase" /></label>
            {err && <Alert kind="error">{err}</Alert>}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>Cancel</button>
              <button type="button" className="btn-primary" onClick={() => { if (!who.length) return setErr('Choose who takes it'); setErr(null); setAsk(true) }}>
                <Forward className="h-4 w-4" />Pass</button>
            </div>
          </div>
          {ask && who[0] && (
            <Dialog title={`Pass “${t.title}” to ${who[0].full_name}?`} onClose={() => setAsk(false)}>
              <p className="text-sm text-ink-700">It leaves your tasks; you follow it under Passed on. {t.assigned_by_name ?? 'The project lead'} approves it.</p>
              <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button type="button" className="btn-secondary" onClick={() => setAsk(false)}>Cancel</button>
                <button type="button" className="btn-primary" disabled={call.isPending}
                  onClick={() => call.mutate({ fn: 'task_pass', args: { p_task_id: t.id, p_to: who[0].id, p_note: note } }, {
                    onSuccess: () => { toast(`Passed to ${who[0].full_name}`); setAsk(false); setOpen(false); onDone() },
                    onError: x => { setAsk(false); setErr(x.message) },
                  })}>{call.isPending && <Spinner className="h-4 w-4" />}Pass</button>
              </div>
            </Dialog>
          )}
        </Dialog>
      )}
    </>
  )
}

/** What I passed on, with where it stands now: under My Task's list. */
export interface Passed { id: string; title: string; due_on: string; passed_at: string; project: string; dept: string; to: string; holder: string; status: 'open' | 'done' | 'approved'; progress: number; done_at: string | null }
