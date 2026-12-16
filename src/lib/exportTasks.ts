import type { Cell, Workbook, Worksheet } from 'exceljs'
import { byPerson, figures, tatWords, type Figures } from '@/lib/stats'
import { dateTime } from '@/lib/when'
import {
  closedWord, daysLate, isScheduled, lookOf, progressWord, releaseWords, tatHours, timeWords,
  type Criticality, type Task,
} from '@/lib/tasks'

/*
  My Task and My Team Task as Excel (the user, 14 Dec: "need option to download excel, hope it will be in good format,
  same for my team task also"). The tasks the board is showing, in the table's own columns and words, with the rest a
  task holds: added on, approved on and by, what was done, the manager's remarks, reminders and send-backs. My Team
  Task opens on a By person sheet, the dashboard's figures a row a person. The company's colours, as every Cyrix
  Excel since 6 Nov: a black title over a red rule, light grey headings, a thin grey grid.
*/

const BLACK = 'FF111111', RED = 'FFE30613', HEAD = 'FFF3F4F6', GRID = 'FFD1D5DB', ZEBRA = 'FFFAFAFA', GREY = 'FF475569'
const fill = (argb: string) => ({ type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb } })
const thin = { style: 'thin' as const, color: { argb: GRID } }
const grid = { top: thin, left: thin, bottom: thin, right: thin }
const font = (o: { bold?: boolean; italic?: boolean; color?: string; size?: number } = {}) =>
  ({ name: 'Calibri', size: o.size ?? 10, bold: o.bold, italic: o.italic, ...(o.color ? { color: { argb: o.color } } : {}) })

const CRIT_WORD: Record<Criticality, string> = { critical: 'Critical', moderate: 'Moderate', non_critical: 'Non-critical' }
/** The criticality's colour, as the board's left edge and pill. */
const CRIT_COLOUR: Record<Criticality, string> = { critical: 'FFDC2626', moderate: 'FFD97706', non_critical: 'FF64748B' }

type Tone = { text: string; back: string }
const TONE = {
  green: { text: 'FF15803D', back: 'FFDCFCE7' },
  amber: { text: 'FF92400E', back: 'FFFEF3C7' },
  red: { text: 'FFB91C1C', back: 'FFFEE2E2' },
  sky: { text: 'FF0369A1', back: 'FFE0F2FE' },
  slate: { text: 'FF374151', back: 'FFF3F4F6' },
  violet: { text: 'FF6D28D9', back: 'FFEDE9FE' },
} satisfies Record<string, Tone>

/** Where the task stands, in the table's words and colours. */
export function statusOf(t: Task, now: string): { word: string; tone: Tone } {
  if (isScheduled(t)) return { word: `Scheduled · ${releaseWords(t.release_on ?? t.due_on)}`, tone: TONE.violet }
  const look = lookOf(t, now)
  if (look === 'approved') return { word: closedWord(t), tone: TONE.green }
  if (look === 'waiting') return { word: 'Waiting for approval', tone: TONE.amber }
  const p = t.progress ?? 0
  return {
    word: `${look === 'overdue' ? 'Overdue · ' : ''}${progressWord(p)}${p > 0 ? ` · ${p}%` : ''}`,
    tone: look === 'overdue' ? TONE.red : p > 0 ? TONE.sky : TONE.slate,
  }
}

/** A day as Excel's own date, so it sorts and filters as one. */
const excelDay = (day: string) => { const [y, m, d] = day.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)) }
/** A moment on India's clock: Excel keeps no time zone, and the file is read here. */
const excelMoment = (iso: string | null | undefined) => (iso ? new Date(Date.parse(iso) + 330 * 60_000) : null)

const DAY = 'd mmm yyyy'
const MOMENT = 'd mmm yyyy, h:mm AM/PM'

type Value = string | number | Date | null
interface Col {
  head: string
  width: number
  value: (t: Task) => Value
  wrap?: boolean
  centre?: boolean
  numFmt?: string
  /** The cell's own colour or weight, from the task. */
  paint?: (cell: Cell, t: Task) => void
}

function columns(team: boolean, now: string): Col[] {
  const bold = (c: Cell) => { c.font = font({ bold: true }) }
  return [
    ...(team ? [
      { head: 'Name', width: 24, wrap: true, value: (t: Task) => t.employee_name, paint: bold },
      { head: 'E-code', width: 9, centre: true, value: (t: Task) => t.employee_ecode },
    ] : []),
    { head: 'Task', width: 30, wrap: true, value: t => t.title, paint: bold },
    { head: 'Description', width: 42, wrap: true, value: t => t.details ?? '' },
    { head: 'Criticality', width: 12, centre: true, value: t => CRIT_WORD[t.criticality],
      paint: (c, t) => { c.font = font({ bold: true, color: CRIT_COLOUR[t.criticality] }) } },
    { head: 'Status', width: 26, centre: true, value: t => statusOf(t, now).word,
      paint: (c, t) => { const { tone } = statusOf(t, now); c.font = font({ bold: true, color: tone.text }); c.fill = fill(tone.back) } },
    { head: 'Progress', width: 10, centre: true, numFmt: '0%',
      value: t => (isScheduled(t) ? null : t.status === 'open' ? (t.progress ?? 0) / 100 : 1) },
    { head: 'Assigned by', width: 20, wrap: true, value: t => t.assigned_by_name ?? 'Self',
      paint: (c, t) => { if (!t.assigned_by_name) c.font = font({ color: GREY }) } },
    { head: 'Added on', width: 20, numFmt: MOMENT, value: t => excelMoment(t.created_at) },
    { head: 'Task date', width: 12, centre: true, numFmt: DAY, value: t => excelDay(t.due_on),
      paint: (c, t) => { if (lookOf(t, now) === 'overdue') c.font = font({ bold: true, color: TONE.red.text }) } },
    { head: 'Due time', width: 10, centre: true, value: t => (t.due_at ? timeWords(t.due_at) : '') },
    { head: 'Completed on', width: 20, numFmt: MOMENT, value: t => excelMoment(t.done_at) },
    { head: 'Completion TAT', width: 12, centre: true, value: t => { const h = tatHours(t); return h === null ? '' : tatWords(h) } },
    { head: 'Overdue (days)', width: 10, centre: true, value: t => daysLate(t, now) || null,
      paint: (c, t) => { if (daysLate(t, now) > 0) c.font = font({ bold: true, color: TONE.red.text }) } },
    // A task the person added closes with no approver: no Approved on for it.
    { head: 'Approved on', width: 20, numFmt: MOMENT, value: t => (t.approved_by_name ? excelMoment(t.approved_at) : null) },
    { head: 'Approved by', width: 20, wrap: true, value: t => t.approved_by_name ?? '' },
    { head: 'What was done', width: 42, wrap: true, value: t => t.done_note ?? '' },
    { head: 'Manager’s remarks', width: 34, wrap: true, value: t => t.remarks ?? '' },
    { head: 'Reminders', width: 10, centre: true, value: t => t.reminders || null },
    { head: 'Sent back', width: 10, centre: true, value: t => t.sent_back || null },
  ]
}

/** The black title over the red rule, and the line under it saying what the sheet is of. */
function titled(ws: Worksheet, width: number, title: string, line: string) {
  ws.addRow([title]); ws.mergeCells(1, 1, 1, width)
  ws.addRow([line]); ws.mergeCells(2, 1, 2, width)
  for (let c = 1; c <= width; c++) {
    const t = ws.getCell(1, c)
    t.font = font({ size: 14, bold: true, color: 'FFFFFFFF' }); t.fill = fill(BLACK)
    t.border = { bottom: { style: 'medium', color: { argb: RED } } }
    t.alignment = { vertical: 'middle', indent: 1 }
  }
  const s = ws.getCell(2, 1)
  s.font = font({ italic: true, color: GREY }); s.alignment = { vertical: 'middle', wrapText: true, indent: 1 }
  ws.getRow(1).height = 26
  ws.getRow(2).height = 30
}

/** The headings: light grey, bold, centred, with the red rule under them. */
function headed(ws: Worksheet, heads: string[]) {
  const row = ws.addRow(heads)
  row.eachCell(c => {
    c.font = font({ bold: true }); c.fill = fill(HEAD)
    c.border = { ...grid, bottom: { style: 'medium', color: { argb: RED } } }
    c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true }
  })
  row.height = 30
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** "12 tasks · 3 pending (1 overdue) · 2 waiting for approval · 7 completed". */
function countsLine(tasks: Task[], now: string): string {
  const f = figures(tasks.filter(t => !isScheduled(t)), now)
  const later = tasks.filter(t => isScheduled(t)).length
  return [
    plural(tasks.length, 'task'),
    f.pending > 0 && `${f.pending} pending${f.overdue ? ` (${f.overdue} overdue)` : ''}`,
    f.waiting > 0 && `${f.waiting} waiting for approval`,
    f.approved > 0 && `${f.approved} completed`,
    later > 0 && `${later} scheduled`,
  ].filter(Boolean).join(' · ')
}

export interface TaskExport {
  /** "My Task" or "My Team Task". */
  title: string
  /** Whose tasks: "Henry - Test (E9999)", or "Team of Henry - Test". */
  whose: string
  /** What the board was showing: the tab, the days, assigned or self-added, how critical, the search. */
  shown: string
  /** The tasks as the board lists them, in its order. */
  tasks: Task[]
  team: boolean
  now: string
  /** When the file was made; the line under the title says so. */
  at?: Date
}

function tasksSheet(wb: Workbook, o: TaskExport) {
  const cols = columns(o.team, o.now)
  const ws = wb.addWorksheet('Tasks', { views: [{ state: 'frozen', ySplit: 3, xSplit: o.team ? 3 : 1 }] })
  titled(ws, cols.length, `${o.title} — ${o.whose}`, `${o.shown} · ${countsLine(o.tasks, o.now)} · Downloaded ${dateTime(o.at ?? new Date())}`)
  headed(ws, cols.map(c => c.head))
  ws.columns = cols.map(c => ({ width: c.width }))

  o.tasks.forEach((t, i) => {
    const row = ws.addRow(cols.map(c => c.value(t)))
    let lines = 1
    cols.forEach((col, k) => {
      const cell = row.getCell(k + 1)
      cell.font = font()
      cell.border = grid
      cell.alignment = { vertical: 'top', wrapText: !!col.wrap, horizontal: col.centre ? 'center' : 'left' }
      if (col.numFmt) cell.numFmt = col.numFmt
      if (i % 2 === 1) cell.fill = fill(ZEBRA)
      col.paint?.(cell, t)
      // A wrapped cell's lines, for the row's height: Excel does not grow a row to its text on opening.
      if (col.wrap && typeof cell.value === 'string') {
        lines = Math.max(lines, cell.value.split('\n').reduce((n, part) => n + Math.max(1, Math.ceil(part.length / (col.width - 2))), 0))
      }
    })
    // The criticality down the first cell's edge, as the board's rows have it.
    const first = row.getCell(1)
    first.border = { ...grid, left: { style: 'thick', color: { argb: CRIT_COLOUR[t.criticality] } } }
    row.height = Math.max(18, Math.min(lines, 8) * 13 + 5)
  })
  if (o.tasks.length > 0) ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3, column: cols.length } }
}

/** On time as a share of completed: green from 90%, amber from 70%, red below, as the dashboard. */
const onTimeBack = (v: number) => (v >= 0.9 ? TONE.green.back : v >= 0.7 ? TONE.amber.back : TONE.red.back)

/** A row a person, the dashboard's own figures, then the team's total. No filter: it is a summary. */
function peopleSheet(wb: Workbook, o: TaskExport) {
  const counted = o.tasks.filter(t => !isScheduled(t))
  const people = byPerson(counted, o.now)
  if (people.length < 2) return
  const heads = ['Name', 'E-code', 'Total', 'Pending', 'Overdue', 'Waiting for approval', 'Completed', 'On time', 'Average TAT']
  const widths = [28, 9, 9, 9, 9, 12, 11, 9, 12]
  const ws = wb.addWorksheet('By person', { views: [{ state: 'frozen', ySplit: 3, xSplit: 1 }] })
  titled(ws, heads.length, `${o.title} — ${o.whose}`, `By person · ${o.shown} · ${countsLine(o.tasks, o.now)}`)
  headed(ws, heads)
  ws.columns = widths.map(width => ({ width }))
  const line = (name: string, ecode: string, f: Figures): Value[] => [
    name, ecode, f.total, f.pending, f.overdue, f.waiting, f.approved,
    f.completed ? f.onTime / f.completed : null, f.avgHours === null ? '' : tatWords(f.avgHours),
  ]
  const write = (values: Value[], i: number, total: boolean) => {
    const row = ws.addRow(values)
    for (let k = 1; k <= heads.length; k++) {
      const cell = row.getCell(k)
      cell.font = font({ bold: total || k === 1 })
      cell.border = total ? { ...grid, top: { style: 'medium', color: { argb: BLACK } } } : grid
      cell.alignment = { vertical: 'middle', horizontal: k <= 1 ? 'left' : 'center' }
      if (total) cell.fill = fill(HEAD); else if (i % 2 === 1) cell.fill = fill(ZEBRA)
    }
    const overdue = row.getCell(5)
    if (typeof overdue.value === 'number' && overdue.value > 0) overdue.font = font({ bold: true, color: TONE.red.text })
    const onTime = row.getCell(8)
    onTime.numFmt = '0%'
    if (typeof onTime.value === 'number') onTime.fill = fill(onTimeBack(onTime.value))
    row.height = 18
  }
  people.forEach((p, i) => write(line(p.name, p.ecode, p.f), i, false))
  write(line('Total', '', figures(counted, o.now)), 0, true)
}

/** The workbook: By person first on My Team Task, when there is more than one person; then the tasks. */
export function buildTaskWorkbook(wb: Workbook, o: TaskExport) {
  if (o.team) peopleSheet(wb, o)
  tasksSheet(wb, o)
}

/** Makes the file and hands it to the browser to save. */
export async function downloadTasks(o: TaskExport & { file: string }): Promise<void> {
  const { default: ExcelJS } = await import('exceljs')
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Cyrix My Task'
  buildTaskWorkbook(wb, o)
  const buf = await wb.xlsx.writeBuffer()
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
  link.download = `${o.file}.xlsx`.replace(/[\\/:*?"<>|]+/g, ' ')
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
}
