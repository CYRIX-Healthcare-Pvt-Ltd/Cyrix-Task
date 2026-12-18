import { useQuery } from '@tanstack/react-query'
import clsx from 'clsx'
import { Forward } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { shortDay } from '@/lib/tasks'
import type { Passed } from '@/components/PassTo'

/** Tasks I passed on, view only: who has them now and where they stand (mt_0029; the user, 18 Dec). */
export default function PassedOn() {
  const { data } = useQuery({
    queryKey: ['tasks', 'passed'],
    queryFn: async () => { const { data, error } = await supabase.rpc('task_passed_list'); if (error) throw error; return data as Passed[] },
  })
  if (!data?.length) return null
  const word = (p: Passed) => p.status === 'approved' ? 'Approved' : p.status === 'done' ? 'Completed' : p.progress ? `${p.progress}%` : 'Not started'
  return (
    <section className="mt-6">
      <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-ink-700"><Forward className="h-4 w-4 text-ink-500" />Passed on · {data.length}</h2>
      <ul className="space-y-2">
        {data.map(p => (
          <li key={p.id} className="rounded-xl border border-ink-200/70 bg-surface p-3.5">
            <div className="flex items-start gap-2">
              <p className="min-w-0 flex-1 text-sm font-semibold text-ink-700">{p.title}</p>
              <span className={clsx('shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium',
                p.status === 'approved' ? 'bg-green-100 text-green-900' : p.status === 'done' ? 'bg-violet-100 text-violet-900' : 'bg-ink-100 text-ink-700')}>{word(p)}</span>
            </div>
            <p className="mt-0.5 text-xs text-ink-500">
              {p.holder === p.to ? `With ${p.holder}` : `Passed to ${p.to} · now with ${p.holder}`} · due {shortDay(p.due_on)}
            </p>
            <span className="mt-1.5 inline-flex rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-medium text-indigo-900">{p.project}{p.dept ? ` · ${p.dept}` : ''}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
