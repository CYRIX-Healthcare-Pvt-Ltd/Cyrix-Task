import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase, friendlyError } from '@/lib/supabase'
import type { Criticality } from '@/lib/tasks'

/** Projects (mt_0027, the user, 18 Dec): a tender's mobilization tracker, tasks by department with dates. Test logins first. */

export interface ProjectCard { id: string; name: string; lead: string; go_live: string | null; total: number; done: number; late: number }
export interface Owner { id: string; name: string; ecode: string; function: string | null; from: string | null; task_id: string | null; status: 'open' | 'done' | 'approved' | null; progress: number | null; done_at: string | null; done_note: string | null }
export interface PItem {
  id: string; dept: string; category: string; title: string; details: string | null; priority: Criticality
  start_on: string | null; due_on: string | null; owner_hint: string | null; sort: number; owners: Owner[]
}
export interface Project {
  id: string; name: string; go_live: string | null; lead_id: string; lead: string; can_edit: boolean; is_lead: boolean
  members: Array<{ id: string; name: string; ecode: string }>; items: PItem[]
}
export interface PPerson { id: string; full_name: string; ecode: string; designation: string | null; function_name: string | null }

export const PRIORITY_WORD: Record<Criticality, string> = { critical: 'High', moderate: 'Medium', non_critical: 'Low' }

/** Where one project task stands, from its owners' tasks. */
export type ItemState = 'done' | 'waiting' | 'late' | 'open' | 'no_owner' | 'no_date'
export function itemState(i: PItem, today: string): ItemState {
  if (!i.owners.length) return 'no_owner'
  if (!i.due_on) return 'no_date'
  if (i.owners.every(o => o.status === 'approved')) return 'done'
  if (i.owners.every(o => o.status === 'approved' || o.status === 'done')) return 'waiting'
  if (i.due_on < today) return 'late'
  return 'open'
}
export const STATE_WORD: Record<ItemState, string> = { done: 'Done', waiting: 'To approve', late: 'Late', open: 'Open', no_owner: 'No owner', no_date: 'No due date' }

const rpc = async <T,>(fn: string, args?: Record<string, unknown>): Promise<T> => {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new Error(friendlyError(error))
  return data as T
}

/** Open for all (mt_0030, 18 Dec): the tab shows for those who can make a project (have reportees) or are in one. */
export const useProjectMe = () => useQuery({ queryKey: ['project-me'], queryFn: () => rpc<{ make: boolean; in: boolean }>('task_project_me'), staleTime: 60_000 })
export const useProjects = (on: boolean) => useQuery({ queryKey: ['projects'], queryFn: () => rpc<ProjectCard[]>('task_project_list'), enabled: on })
export const useProject = (id: string | undefined) => useQuery({ queryKey: ['project', id], queryFn: () => rpc<Project>('task_project_get', { p_project: id }), enabled: !!id })
export const useProjectPeople = (q: string) => useQuery({ queryKey: ['project-people', q], queryFn: () => rpc<PPerson[]>('task_project_people', { p_q: q }), staleTime: 60_000 })
/** The project and department of my tasks, for the tag on each row. */
export const useProjectTags = () => useQuery({ queryKey: ['project-tags'], queryFn: () => rpc<Record<string, { project: string; dept: string }>>('task_project_tags'), staleTime: 60_000 })

export function useProjectCall() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ fn, args }: { fn: string; args: Record<string, unknown> }) => rpc<unknown>(fn, args),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['projects'] }); void qc.invalidateQueries({ queryKey: ['project'] }); void qc.invalidateQueries({ queryKey: ['tasks'] }); void qc.invalidateQueries({ queryKey: ['project-tags'] }); qc.invalidateQueries({ queryKey: ['project-me'] }) },
  })
}

/* ------------------------------------------------------------------ */
/* The tracker Excel: Dept | Category | Task | Owner | Priority | Planned Start | Planned End */
/* ------------------------------------------------------------------ */

const day = (v: unknown): string | null => {
  if (v == null || v === '') return null
  if (v instanceof Date) return isNaN(+v) ? null : new Date(Date.UTC(v.getFullYear(), v.getMonth(), v.getDate())).toISOString().slice(0, 10)
  if (typeof v === 'number') return new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 864e5).toISOString().slice(0, 10)
  const s = String(v).trim()
  const m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(s)
  if (m) { const y = +m[3] < 100 ? 2000 + +m[3] : +m[3]; return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` }
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null
}
const text = (v: unknown): string => {
  if (v == null) return ''
  if (typeof v === 'object' && v && 'richText' in v) return (v as { richText: Array<{ text: string }> }).richText.map(r => r.text).join('').trim()
  if (typeof v === 'object' && v && 'result' in v) return String((v as { result: unknown }).result ?? '').trim()
  return String(v).trim()
}

export interface ImportRow { dept: string; category: string; title: string; owner: string; priority: string; start_on: string | null; due_on: string | null; details: string; ecodes: string }

/** Reads the first sheet by its headings; rows without a task are skipped. */
export async function readTracker(file: File): Promise<ImportRow[]> {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(await file.arrayBuffer())
  const ws = wb.worksheets[0]
  if (!ws) throw new Error('That file has no sheet')
  let headAt = 0
  const col: Record<string, number> = {}
  ws.eachRow((row, r) => {
    if (headAt) return
    const names = (row.values as unknown[]).map(v => text(v).toLowerCase())
    if (names.some(n => n === 'task')) {
      headAt = r
      names.forEach((n, c) => {
        if (n.startsWith('dept') || n === 'department') col.dept = c
        else if (n.startsWith('category')) col.category = c
        else if (n === 'task') col.title = c
        else if (n.includes('ecode') || n.includes('e-code') || n.includes('emp code')) col.ecodes = c
        else if (n.startsWith('owner')) col.owner = c
        else if (n.startsWith('priority')) col.priority = c
        else if (n.includes('start')) col.start = c
        else if (n.includes('end') || n.includes('due')) col.end = c
        else if (n.startsWith('desc') || n.startsWith('detail')) col.details = c
      })
    }
  })
  if (!headAt) throw new Error('No “Task” column in the first sheet')
  const out: ImportRow[] = []
  let dept = '', category = ''
  ws.eachRow((row, r) => {
    if (r <= headAt) return
    const v = row.values as unknown[]
    const at = (k: string) => (col[k] ? v[col[k]] : null)
    // A merged department or category cell is written once: it carries down.
    dept = text(at('dept')) || dept
    category = text(at('category')) || category
    const title = text(at('title'))
    if (!title) return
    out.push({ dept, category, title, owner: text(at('owner')), priority: text(at('priority')), start_on: day(at('start')), due_on: day(at('end')), details: text(at('details')), ecodes: text(at('ecodes')) })
  })
  return out
}

/** The project back as the tracker, with owners, status and done date; company colours. */
export async function downloadTracker(p: Project, today: string) {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Tracker')
  const cols = [['Dept', 14], ['Category', 24], ['Task', 46], ['Owner', 30], ['ECODE', 14], ['Priority', 10], ['Planned Start', 14], ['Planned End', 14], ['Status', 14], ['Completed', 14]] as const
  ws.columns = cols.map(([header, width]) => ({ header, width }))
  const head = ws.getRow(1)
  head.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  head.eachCell(c => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF111111' } }; c.border = { bottom: { style: 'thin', color: { argb: 'FFD71920' } } } })
  const dt = (s: string | null) => (s ? new Date(`${s}T00:00:00Z`) : null)
  for (const i of p.items) {
    const st = itemState(i, today)
    const done = i.owners.map(o => o.done_at).filter(Boolean).sort().at(-1) ?? null
    const r = ws.addRow([i.dept, i.category, i.title, i.owners.map(o => o.name).join(', ') || i.owner_hint || '', i.owners.map(o => o.ecode).join(', '), PRIORITY_WORD[i.priority], dt(i.start_on), dt(i.due_on), STATE_WORD[st], done ? new Date(done) : null])
    ;[7, 8, 10].forEach(c => { r.getCell(c).numFmt = 'dd-mmm-yy' })
    if (st === 'late') r.getCell(9).font = { bold: true, color: { argb: 'FFD71920' } }
    r.eachCell(c => { c.alignment = { vertical: 'top', wrapText: true } })
    if (r.number % 2 === 0) r.eachCell({ includeEmpty: true }, c => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F2F2' } } })
  }
  ws.views = [{ state: 'frozen', ySplit: 1 }]
  ws.autoFilter = { from: 'A1', to: 'J1' }
  const buf = await wb.xlsx.writeBuffer()
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
  a.download = `${p.name} tracker.xlsx`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

/** The blank tracker to fill and upload: the headings the upload reads, Priority as a dropdown, one example row. */
export async function downloadTemplate() {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Tracker')
  const cols = [['Category', 24], ['Task', 46], ['Owner', 24], ['ECODE', 12], ['Priority', 10], ['Planned Start', 14], ['Planned End', 14], ['Description', 40]] as const
  ws.columns = cols.map(([header, width]) => ({ header, width }))
  const head = ws.getRow(1)
  head.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  head.eachCell(c => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF111111' } }; c.border = { bottom: { style: 'thin', color: { argb: 'FFD71920' } } } })
  const ex = ws.addRow(['Initial set up', 'GST registration', 'Rajesh', 'E1234', 'High', new Date(Date.UTC(2026, 11, 22)), new Date(Date.UTC(2026, 11, 31)), 'Certificate received'])
  ex.eachCell(c => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F2F2' } } })
  for (let r = 2; r <= 500; r++) {
    ws.getCell(r, 5).dataValidation = { type: 'list', allowBlank: true, formulae: ['"High,Medium,Low"'] }
    ws.getCell(r, 6).numFmt = 'dd-mmm-yy'; ws.getCell(r, 7).numFmt = 'dd-mmm-yy'
  }
  ws.views = [{ state: 'frozen', ySplit: 1 }]
  const buf = await wb.xlsx.writeBuffer()
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
  a.download = 'Project tracker template.xlsx'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}
