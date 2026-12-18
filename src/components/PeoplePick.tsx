import { useState } from 'react'
import { X } from 'lucide-react'
import { useProjectPeople } from '@/lib/projects'

type Pick = { id: string; full_name: string; ecode: string; function_name?: string | null }

/** Chosen people as chips, and a search under them over everybody (projects cross departments). */
export default function PeoplePick({ value, onChange, single = false, start = '' }: { value: Pick[]; onChange: (v: Pick[]) => void; single?: boolean; start?: string }) {
  const [q, setQ] = useState(start)
  const [open, setOpen] = useState(false)
  const { data } = useProjectPeople(q.trim())
  const chosen = new Set(value.map(v => v.id))
  const shown = (data ?? []).filter(p => !chosen.has(p.id)).slice(0, 8)

  return (
    <div className="relative">
      {value.length > 0 && (
        <div className="mb-1.5 flex flex-wrap gap-1.5">
          {value.map(p => (
            <span key={p.id} className="inline-flex items-center gap-1 rounded-full bg-sky-100 py-0.5 pl-2.5 pr-1 text-xs font-medium text-sky-900">
              {p.full_name}{p.function_name ? <span className="font-normal text-sky-700"> · {p.function_name}</span> : null}
              <button type="button" aria-label={`Remove ${p.full_name}`} onClick={() => onChange(value.filter(v => v.id !== p.id))} className="grid h-5 w-5 place-items-center rounded-full hover:bg-sky-200"><X className="h-3 w-3" /></button>
            </span>
          ))}
        </div>
      )}
      {(!single || !value.length) && (
        <input className="input" value={q} placeholder="Name or E-code" onChange={e => { setQ(e.target.value); setOpen(true) }} aria-label="Search people"
          onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)} />
      )}
      {open && (!single || !value.length) && q.trim() !== '' && !shown.length && <p className="mt-1 text-xs text-ink-500">Nobody by that name</p>}
      {open && shown.length > 0 && (!single || !value.length) && (
        <ul className="absolute z-30 mt-1 max-h-60 w-full overflow-y-auto rounded-xl border border-ink-200 bg-surface shadow-lg">
          {shown.map(p => (
            <li key={p.id}>
              <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => { onChange(single ? [p] : [...value, p]); setQ('') }}
                className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-ink-50">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-ink-900">{p.full_name}</span>
                  <span className="block truncate text-xs text-ink-500">{p.ecode}</span>
                </span>
                {p.function_name && <span className="shrink-0 rounded-full bg-ink-100 px-2 py-0.5 text-[11px] font-medium text-ink-700">{p.function_name}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
