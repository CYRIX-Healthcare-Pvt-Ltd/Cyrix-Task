import { describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import { buildTaskWorkbook } from '@/lib/exportTasks'
import type { Task } from '@/lib/tasks'

/** A task as the list returns it, with only what a case needs said. */
const task = (o: Partial<Task>): Task => ({
  id: crypto.randomUUID(), employee_id: 'e1', employee_name: 'Nivek - Test', employee_ecode: 'E6666',
  title: 'A task', details: null, due_on: '2026-12-10', due_at: null, release_on: '2026-12-10', due_set_by: null,
  criticality: 'moderate', criticality_set_by: null, status: 'open', done_note: null, done_at: null, approved_at: null,
  approved_by_name: null, created_at: '2026-12-08T04:30:00Z', updated_at: '2026-12-08T04:30:00Z', reminders: 0,
  last_reminded_at: null, comments: 0, sent_back: 0, reopened: 0, unseen: 0, unseen_kinds: null, assigned_by_name: null,
  remarks: null, progress: 0, ...o,
})

const now = '2026-12-14'
const tasks: Task[] = [
  task({ title: 'Call the vendor', details: 'Ask for the revised quote', criticality: 'critical', due_on: '2026-12-09', progress: 50 }),
  task({ title: 'Monthly report', details: 'Send the November MIS to the team, with the summary sheet and the charts on top', assigned_by_name: 'Henry - Test',
    status: 'done', done_at: '2026-12-11T09:00:00Z', done_note: 'Sent on mail', remarks: 'Use the new format', due_on: '2026-12-12', reminders: 2 }),
  task({ employee_id: 'e2', employee_name: 'Amal - Test', employee_ecode: 'E7777', title: 'Stock check', criticality: 'non_critical',
    assigned_by_name: 'Henry - Test', status: 'approved', done_at: '2026-12-05T06:00:00Z', approved_at: '2026-12-05T10:00:00Z',
    approved_by_name: 'Henry - Test', due_on: '2026-12-04' }),
]

describe('the tasks as Excel', () => {
  it('opens My Team Task on By person, then the tasks in the table\'s columns', async () => {
    const wb = new ExcelJS.Workbook()
    buildTaskWorkbook(wb, { title: 'My Team Task', whose: 'Team of Henry - Test', shown: 'Total tasks · All time', tasks, team: true, now, at: new Date('2026-12-14T10:00:00Z') })
    expect(wb.worksheets.map(w => w.name)).toEqual(['By person', 'Tasks'])

    const ws = wb.getWorksheet('Tasks')!
    expect(ws.getCell(1, 1).value).toBe('My Team Task — Team of Henry - Test')
    expect(String(ws.getCell(2, 1).value)).toMatch(/^Total tasks · All time · 3 tasks · 1 pending \(1 overdue\) · 1 waiting for approval · 1 completed · Downloaded /)
    expect((ws.getRow(3).values as unknown[]).slice(1, 6)).toEqual(['Name', 'E-code', 'Task', 'Description', 'Criticality'])
    // Overdue in red, its date a real date, its overdue days a number.
    expect(ws.getCell(4, 6).value).toBe('Overdue · In progress · 50%')
    expect(ws.getCell(4, 6).fill).toMatchObject({ fgColor: { argb: 'FFFEE2E2' } })
    expect(ws.getCell(4, 10).value).toBeInstanceOf(Date)
    expect(ws.getCell(4, 14).value).toBe(5)
    expect(ws.getCell(5, 6).value).toBe('Waiting for approval')
    expect(ws.getCell(6, 6).value).toBe('Approved')
    expect(ws.autoFilter).toBeTruthy()

    const people = wb.getWorksheet('By person')!
    expect((people.getRow(3).values as unknown[]).slice(1)).toEqual(['Name', 'E-code', 'Total', 'Pending', 'Overdue', 'Waiting for approval', 'Completed', 'On time', 'Average TAT'])
    const total = people.getRow(people.rowCount)
    expect(total.getCell(1).value).toBe('Total')
    expect(total.getCell(3).value).toBe(3)

    if (process.env.TASKS_XLSX_OUT) await wb.xlsx.writeFile(process.env.TASKS_XLSX_OUT)
  })

  it('keeps My Task to one sheet, without the person columns', () => {
    const wb = new ExcelJS.Workbook()
    buildTaskWorkbook(wb, { title: 'My Task', whose: 'Nivek - Test (E6666)', shown: 'Total tasks · All time', tasks: tasks.slice(0, 2), team: false, now })
    expect(wb.worksheets.map(w => w.name)).toEqual(['Tasks'])
    expect(wb.getWorksheet('Tasks')!.getCell(3, 1).value).toBe('Task')
  })
})
