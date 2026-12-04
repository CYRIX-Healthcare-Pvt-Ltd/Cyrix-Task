// cyrix-nav-kit v1 — keep identical across apps. Only Shell.tsx differs per app.
import { useEffect, useState, type ComponentType, type ReactNode } from 'react'
import { NavLink } from 'react-router-dom'
import clsx from 'clsx'
import { Grid2x2, LogOut, PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import CyraMark from '@/components/CyraMark'
import ThemeToggle from '@/components/ThemeToggle'
import Avatar from '@/components/Avatar'
import { TONE_SOFT, TONE_TEXT, type Tone } from '@/lib/tones'

/**
 * The frame every Cyrix module sits in (Adrian, 4 Dec 2026: "all the sub
 * applications [should] have the same nav panel design … collapsing feature,
 * icons to follow same pattern, theme switch syncing, top left logo … like
 * the landing Cyra dashboard").
 *
 *   Top bar     the portal's own: Cyra. by Cyrix at the left (back to the
 *               portal), then who is signed in, the theme switch, sign out.
 *   Left panel  on a computer: one row per page, icon on a soft patch of its
 *               tone, label, red count. Folds to a 64 px icon strip; the
 *               choice is kept under one key for every module, so folding it
 *               in My Task keeps it folded in Travel.
 *   Bottom tabs on a phone: the same pages, then All apps.
 *
 * A module supplies only its pages (NavItem[]) and its name. Nothing here
 * reads the database.
 */
export type NavItem = {
  to: string
  label: string
  /** Phone tab label, when the full one is too long for a fifth of a screen. */
  short?: string
  icon: ComponentType<{ className?: string }>
  tone: Tone
  end?: boolean
  /** Somebody is waiting on you: shown red. */
  badge?: number
}

/** Shared by every module on app.cyrix.in (one origin, one localStorage). */
const FOLD_KEY = 'cyrix.nav'

function readFolded(): boolean {
  try { return localStorage.getItem(FOLD_KEY) === 'folded' } catch { return false }
}

function useFolded(): [boolean, () => void] {
  const [folded, setFolded] = useState(readFolded)
  // Another module open in another tab folds or opens it: follow, as the theme does.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => { if (e.key === FOLD_KEY) setFolded(readFolded()) }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])
  const toggle = () => setFolded(f => {
    try { localStorage.setItem(FOLD_KEY, f ? 'open' : 'folded') } catch { /* private window: not kept */ }
    return !f
  })
  return [folded, toggle]
}

export default function AppFrame({
  app, items, user, onSignOut, children,
}: {
  /** The module's name, shown at the head of the panel. */
  app: string
  items: NavItem[]
  user?: { name?: string | null; code?: string | null; avatar?: string | null }
  onSignOut: () => void
  children: ReactNode
}) {
  const [folded, toggleFold] = useFolded()
  const Fold = folded ? PanelLeftOpen : PanelLeftClose

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-ink-200 bg-surface print:hidden">
        <div className="flex h-14 items-center gap-3 px-4 sm:h-16 sm:px-6">
          <a href="/" className="btn-press flex shrink-0 items-center rounded-lg py-1 pr-1" aria-label="All Cyrix apps" title="All Cyrix apps">
            <CyraMark />
          </a>
          <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-3">
            <div className="flex items-center gap-3 rounded-lg py-1 pl-2 pr-1">
              <span className="hidden text-right lg:block">
                <span className="block text-sm font-medium leading-tight text-ink-900">{user?.name}</span>
                <span className="block text-xs leading-tight text-ink-500">{user?.code}</span>
              </span>
              <Avatar name={user?.name ?? undefined} src={user?.avatar ?? undefined} size="header" />
            </div>
            <ThemeToggle />
            <button onClick={onSignOut} className="btn-icon" aria-label="Sign out" title="Sign out">
              <LogOut className="h-4.5 w-4.5 text-cyrixRed-600" />
            </button>
          </div>
        </div>
      </header>

      <div className="flex">
        <aside
          className={clsx(
            'sticky top-14 hidden h-[calc(100vh-3.5rem)] shrink-0 flex-col border-r border-ink-200 bg-surface py-3 transition-[width] duration-200 sm:top-16 sm:h-[calc(100vh-4rem)] lg:flex print:!hidden',
            folded ? 'w-16 px-2' : 'w-60 px-3',
          )}
          aria-label={`${app} pages`}
        >
          <div className={clsx('mb-2 flex items-center', folded ? 'justify-center' : 'justify-between pl-2')}>
            {!folded && <span className="truncate text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-400">{app}</span>}
            <button onClick={toggleFold} className="btn-icon" aria-expanded={!folded}
              aria-label={folded ? 'Open the menu' : 'Fold the menu'} title={folded ? 'Open the menu' : 'Fold the menu'}>
              <Fold className="h-4.5 w-4.5 text-ink-400" />
            </button>
          </div>

          <nav className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
            {items.map(item => (
              <PanelLink key={item.to} item={item} folded={folded} />
            ))}
          </nav>

          <div className="mt-2 border-t border-ink-100 pt-2">
            <a href="/" title={folded ? 'All apps' : undefined}
              className={clsx('nav-link w-full', folded && 'justify-center px-0')}>
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-ink-100 text-ink-500">
                <Grid2x2 className="h-4 w-4" />
              </span>
              {!folded && <span className="truncate">All apps</span>}
            </a>
          </div>
        </aside>

        <main className="mx-auto min-w-0 max-w-7xl flex-1 px-4 py-6 pb-28 lg:pb-6">
          {children}
        </main>
      </div>

      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-ink-200 bg-surface pb-[env(safe-area-inset-bottom,0px)] lg:hidden print:hidden">
        <div className="grid" style={{ gridTemplateColumns: `repeat(${items.length + 1}, minmax(0, 1fr))` }}>
          {items.map(item => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => clsx(
                'relative flex min-w-0 flex-col items-center gap-1 px-1 py-2.5 text-[11px] font-medium transition-colors',
                isActive ? 'text-[color:var(--page-strong)]' : 'text-ink-400',
              )}
            >
              <span className="relative">
                <item.icon className={clsx('h-5 w-5', TONE_TEXT[item.tone])} />
                {!!item.badge && item.badge > 0 && (
                  <span className="absolute -right-2 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-cyrixRed-600 px-1 text-[10px] font-bold text-white">
                    {item.badge > 99 ? '99+' : item.badge}
                  </span>
                )}
              </span>
              <span className="w-full truncate text-center">{item.short ?? item.label}</span>
            </NavLink>
          ))}
          <a href="/" className="relative flex min-w-0 flex-col items-center gap-1 px-1 py-2.5 text-[11px] font-medium text-ink-400 transition-colors">
            <span className="relative"><Grid2x2 className="h-5 w-5" /></span>
            <span className="w-full truncate text-center">All apps</span>
          </a>
        </div>
      </nav>
    </div>
  )
}

/** One page in the panel: icon on its tone's soft patch, then the label and count; folded, the icon alone with a dot. */
function PanelLink({ item, folded }: { item: NavItem; folded: boolean }) {
  const count = item.badge && item.badge > 0 ? item.badge : 0
  return (
    <NavLink
      to={item.to}
      end={item.end}
      title={folded ? `${item.label}${count ? ` · ${count} waiting` : ''}` : undefined}
      aria-label={folded ? item.label : undefined}
      className={clsx('nav-link w-full', folded && 'justify-center px-0')}
    >
      <span className={clsx('relative flex h-7 w-7 shrink-0 items-center justify-center rounded-lg', TONE_SOFT[item.tone])}>
        <item.icon className="h-4 w-4" />
        {folded && count > 0 && (
          <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-cyrixRed-600 px-1 text-[10px] font-bold text-white">
            {count > 99 ? '99+' : count}
          </span>
        )}
      </span>
      {!folded && (
        <>
          <span className="min-w-0 flex-1 truncate">{item.label}</span>
          {count > 0 && (
            <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-cyrixRed-600 px-1.5 text-[11px] font-bold text-white">
              {count > 99 ? '99+' : count}
            </span>
          )}
        </>
      )}
    </NavLink>
  )
}
