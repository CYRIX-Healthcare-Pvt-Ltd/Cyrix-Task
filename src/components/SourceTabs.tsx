import clsx from 'clsx'
import { ListChecks, UserPlus, UserRound, type LucideIcon } from 'lucide-react'

export type Source = 'assigned' | 'self' | 'any'

/* Each its own colour (the user, 1 Dec: "can we give this tabs logical colors?"): Assigned is teal, as the
   "Assigned" chip on a task; Self-added violet; All blue. */
const TABS: Array<{ key: Source; word: string; icon: LucideIcon; on: string; icon_off: string }> = [
  { key: 'assigned', word: 'Assigned', icon: UserPlus, on: 'bg-teal-100 text-teal-900 ring-1 ring-inset ring-teal-300', icon_off: 'text-teal-600' },
  { key: 'self', word: 'Self-added', icon: UserRound, on: 'bg-violet-100 text-violet-900 ring-1 ring-inset ring-violet-300', icon_off: 'text-violet-600' },
  // Blue for both together (the user, 1 Dec: "can we give all also any color?").
  { key: 'any', word: 'All', icon: ListChecks, on: 'bg-blue-100 text-blue-900 ring-1 ring-inset ring-blue-300', icon_off: 'text-blue-600' },
]

export default function SourceTabs({ value, onChange, className }: { value: Source; onChange: (v: Source) => void; className?: string }) {
  return (
    <div role="radiogroup" aria-label="Assigned or self-added" className={clsx('grid grid-cols-3 rounded-lg border border-ink-200 bg-surface p-0.5', className)}>
      {TABS.map(({ key, word, icon: Icon, on, icon_off }) => {
        const chosen = value === key
        return (
          <button key={key} type="button" role="radio" aria-checked={chosen} onClick={() => onChange(key)}
            className={clsx('btn-press inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium',
              chosen ? on : 'text-ink-600 hover:bg-ink-50')}>
            <Icon className={clsx('h-3.5 w-3.5 shrink-0', chosen ? 'opacity-90' : icon_off)} aria-hidden />
            {word}
          </button>
        )
      })}
    </div>
  )
}
