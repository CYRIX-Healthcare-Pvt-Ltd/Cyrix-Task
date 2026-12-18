import { Outlet } from 'react-router-dom'
import MeetRing from '@/components/MeetRing'
import { BarChart3, FolderKanban, ListChecks, Users } from 'lucide-react'
import { useProjectMe } from '@/lib/projects'
import { useAuth } from '@/contexts/AuthContext'
import { monthGrid, monthOf, today, useMe, useTasks } from '@/lib/tasks'
import type { Tone } from '@/lib/tones'
import AppFrame, { type NavItem } from '@/components/AppFrame'
import Toaster from '@/components/Toast'

/** This month's calendar, which is also what each page opens on — so the badges and the page share one read. */
export function thisMonthRange() {
  const grid = monthGrid(monthOf(today()))
  return { from: grid[0], to: grid[grid.length - 1] }
}

/**
 * The frame every My Task screen sits in: the shared Cyrix frame (AppFrame,
 * the same top bar, folding panel and phone tabs as every module); only the
 * pages and their counts are My Task's own.
 */
export default function Shell() {
  const { employee, signOut } = useAuth()
  const { data: projectMe } = useProjectMe()
  const { data: me } = useMe()
  const range = thisMonthRange()
  const { data: mine } = useTasks(range)
  const manages = (me?.team ?? 0) > 0
  const { data: team } = useTasks(range, { team: true }, manages)

  // A badge is always somebody waiting on you: a reminder, a comment or a task sent back to you; a task waiting for your approval.
  const forMe = (mine ?? []).filter(t => (t.unseen_kinds ?? []).some(k => k !== 'approved')).length
  const toApprove = (team ?? []).filter(t => t.status === 'done').length

  const items: NavItem[] = [
    // The user, 5 Oct: "first tab dashboard then my task".
    { to: '/', label: 'Dashboard', short: 'Dashboard', icon: BarChart3, tone: 'violet', end: true },
    { to: '/my-task', label: 'My Task', short: 'My Task', icon: ListChecks, tone: 'sky', badge: forMe },
    ...(manages ? [{ to: '/team', label: 'My Team Task', short: 'Team Task', icon: Users, tone: 'teal' as Tone, badge: toApprove }] : []),
    // Projects (mt_0027): test logins first (the user, 18 Dec).
    ...(projectMe?.make || projectMe?.in ? [{ to: '/projects', label: 'Projects', short: 'Projects', icon: FolderKanban, tone: 'indigo' as Tone }] : []),
  ]

  const handleSignOut = async () => {
    await signOut()
    // The portal owns the session: the way back is its door.
    window.location.assign('/')
  }

  return (
    <>
      <AppFrame
        app="My Task"
        items={items}
        user={{ name: employee?.full_name, code: employee?.ecode, avatar: employee?.avatar }}
        onSignOut={handleSignOut}
      >
        <MeetRing ecode={employee?.ecode} name={employee?.full_name} />
        <Outlet />
      </AppFrame>
      <Toaster />
    </>
  )
}
