import { describe, it, expect } from 'vitest'
import type { TaskItem } from '../../../data/models/types'
import { planProjectShift, type RescheduleMode } from './projectReschedule'
const task = (id: string, fields: Partial<TaskItem> = {}): TaskItem => ({
  id,
  projectId: 'p',
  createdAt: 1,
  updatedAt: 1,
  title: id,
  description: '',
  status: 'todo',
  priority: null,
  isToday: false,
  pinned: false,
  tags: [],
  subtasks: [],
  taskNoteBlocks: [],
  activityLogs: [],
  ...fields,
})
const first = task('sample', {
  startDate: '2026-12-30',
  endDate: '2027-01-01',
  dueDate: '2027-01-06',
  reminderAt: new Date(2027, 0, 6, 14, 30).getTime(),
})
const ship = task('ship', {
  startDate: '2027-01-03',
  endDate: '2027-01-04',
  dependencyTaskIds: [first.id],
  blockedByTaskIds: [first.id],
})
const check = task('check', { startDate: '2027-01-04', dueDate: '2027-01-07', dependencyTaskIds: [ship.id] })
const spare = task('spare', { startDate: '2027-01-05', dueDate: '2027-01-10', dependencyTaskIds: [first.id] })
const rows = [first, ship, check, spare]
function run(tasks = rows, mode: RescheduleMode = 'minimum', excluded: string[] = [], days = 3) {
  return planProjectShift(tasks, tasks[0], days, mode, new Set(excluded))
}
describe('project delay preview', () => {
  it('uses natural days, moves the complete span and its independent due date and reminder', () => {
    const result = run()
    expect(result.target).toBe('2027-01-04')
    expect(result.edits[0].patch).toMatchObject({
      startDate: '2027-01-02',
      endDate: result.target,
      dueDate: '2027-01-09',
      reminderAt: new Date(2027, 0, 9, 14, 30).getTime(),
    })
    expect(first.endDate).toBe('2027-01-01')
  })
  it('deduplicates dependencies and propagates only the missing day to indirect tasks', () => {
    const { edits } = run()
    expect(edits.map((e) => e.task.id)).toEqual(['sample', 'ship', 'check'])
    expect(run().lines.find((row) => row.task.id === ship.id)?.slackUsed).toBe(2)
    expect(edits[1].patch).toMatchObject({ startDate: '2027-01-04', endDate: '2027-01-05' })
    expect(edits[2].patch.startDate).toBe('2027-01-05')
    expect(run(rows, 'together').edits.map((e) => e.task.id)).toEqual(['sample', 'ship', 'spare', 'check'])
    expect(run(rows, 'together').edits[1].patch.startDate).toBe('2027-01-06')
  })
  it('recalculates downstream dates and shows unresolved conflicts after deselecting a parent', () => {
    const result = run(rows, 'minimum', ['ship'])
    expect(result.edits).toHaveLength(1)
    expect(result.warnings.get('sample')?.dependencies).toEqual(['ship'])
    expect(result.lines.find((item) => item.task.id === 'check')?.skipped).toBe('buffer')
  })
  it('does not add delays at a join and respects a second delayed predecessor', () => {
    const fast = task('fast', {
      startDate: '2027-01-02',
      endDate: '2027-01-04',
      dependencyTaskIds: ['sample'],
    })
    const merged = { ...check, dependencyTaskIds: ['fast', 'ship'] }
    expect(run([first, ship, merged, fast]).edits.at(-1)?.patch.startDate).toBe('2027-01-06')
  })
  it('skips waiting, recurring and undated tasks, and never moves closed or external tasks', () => {
    const group = [
      first,
      task('later', { ...ship, id: 'later', status: 'waiting' }),
      { ...ship, id: 'repeat', recurrence: { frequency: 'daily' as const, interval: 1 } },
      { ...ship, id: 'finished', status: 'done' as const },
      task('unplanned', { dependencyTaskIds: ['sample'] }),
      { ...ship, id: 'other', projectId: 'q' },
    ]
    const result = run(group, 'together')
    expect(result.edits).toHaveLength(1)
    expect(result.lines.map((line) => line.skipped)).toEqual([undefined, 'waiting', 'recurrence', 'undated'])
    expect(result.warnings.get('sample')?.dependencies).toContain('ship')
  })
  it('does not silently repair past conflicts or infer an unknown start', () => {
    const result = run([
      first,
      { ...ship, startDate: '2026-12-31' },
      task('dueOnly', { dueDate: '2027-01-09', dependencyTaskIds: ['sample'] }),
    ])
    expect(result.lines.map((item) => item.skipped)).toEqual([undefined, 'existing', 'unknown'])
  })
  it('prevents cycles and invalid offsets from producing a writable plan', () => {
    const plan = run([{ ...first, dependencyTaskIds: ['check'] }, ship, check])
    expect(plan.cycle).toBe(true)
    expect(plan.edits).toHaveLength(0)
    for (const days of [NaN, -1, 0, 1.5, 366]) expect(run(rows, 'together', [], days).edits).toHaveLength(0)
  })
})

describe('gap animation uses final proposed dates', () => {
  it('keeps slack and movement separate at a join with a later stationary parent', () => {
    const stationary = task('other', { projectId: 'external', dueDate: '2027-01-03' })
    const join = { ...ship, dependencyTaskIds: ['sample', 'other'] }
    expect(run([first, stationary, join]).lines[1]).toMatchObject({ offset: 1, slackUsed: 0, slackLeft: 0 })
  })
  it('distinguishes a remaining gap from a manually preserved conflict', () => {
    const result = run(rows, 'minimum', ['ship'])
    expect(result.lines.find((l) => l.task === spare)).toMatchObject({
      slackUsed: 3,
      slackLeft: 1,
      shortfall: 0,
    })
    expect(result.lines.find((l) => l.task === ship)).toMatchObject({ slackUsed: 2, shortfall: 1 })
    expect(result.lines.find((l) => l.task === check)?.slackUsed).toBeUndefined()
    expect(run(rows, 'together').lines[1]).toMatchObject({ slackUsed: 0, slackLeft: 2 })
  })
  it('does not invent a gap when a parent is unknown or waiting', () => {
    const join = { ...ship, dependencyTaskIds: ['sample', 'missing'] }
    for (const items of [
      [first, join],
      [first, join, task('missing', { status: 'waiting', dueDate: '2027-01-02' })],
    ]) {
      expect(run(items).lines[1].slackUsed).toBeUndefined()
    }
  })
})
