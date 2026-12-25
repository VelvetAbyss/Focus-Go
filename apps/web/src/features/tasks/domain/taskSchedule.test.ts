import { describe, it, expect } from 'vitest'
import type { TaskItem } from '../tasks.types'
import { splitLines } from './pasteLines'
import { scheduleConflicts, shiftKey, schedulePatch, shiftedTasks, copyInput } from './taskSchedule'
import { followUpDraft, followUpEdits } from './followUpDraft'

const task = (id: string, fields: Partial<TaskItem> = {}): TaskItem => ({
  id,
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

describe('paste review', () => {
  it('removes common indentation, skips completed checklist lines and preserves sibling order', () => {
    const raw = '  - [ ] Heat\r\n    • Check temp\r\n  - [x] Shipped\n  2. Next'
    expect(splitLines(raw, true)).toEqual([
      { raw: 'Heat', children: ['Check temp'] },
      { raw: 'Next', children: [] },
    ])
    expect(splitLines(raw, false).map((row) => row.raw)).toEqual(['Heat', 'Check temp', 'Next'])
  })
})

describe('calendar operations', () => {
  const row = task('a', {
    dueDate: '2026-03-09',
    startDate: '2026-03-05',
    endDate: '2026-03-09',
    reminderAt: new Date(2026, 2, 7, 15, 35).getTime(),
    reminderFiredAt: 1,
    reminderSnoozedUntil: 8,
  })
  it('preserves wall time across DST and resets reminder delivery state on a real move', () => {
    expect(schedulePatch(row, '2026-03-06', '2026-03-08', 'move')).toEqual({
      startDate: '2026-03-07',
      endDate: '2026-03-11',
      dueDate: '2026-03-11',
      reminderAt: new Date(2026, 2, 9, 15, 35).getTime(),
      reminderFiredAt: undefined,
      reminderSnoozedUntil: undefined,
    })
  })
  it('resizes from the original edge, independent of the day where the picker opened', () => {
    const patch = schedulePatch(row, '2026-03-07', '2026-03-10', 'end')
    expect(patch).toMatchObject({
      startDate: row.startDate,
      endDate: '2026-03-10',
      dueDate: '2026-03-10',
      reminderAt: new Date(2026, 2, 8, 15, 35).getTime(),
    })
    expect(schedulePatch(row, '2026-03-07', '2026-03-09', 'end')).toEqual({})
    expect(schedulePatch(row, '2026-03-07', '2026-03-12', 'start')).toEqual({})
  })
  it('keeps the span, skips closed and undated tasks and supports backward shifts', () => {
    expect(shiftKey('2026-12-28', -1, true)).toBe('2026-12-25')
    const changes = shiftedTasks(
      [row, task('closed', { status: 'done', dueDate: '2026-01-02' }), task('never')],
      -1,
      true,
    )
    expect(changes).toHaveLength(1)
    expect(changes[0].patch).toMatchObject({ dueDate: '2026-03-06', startDate: '2026-03-02' })
    expect(shiftedTasks([row], NaN, true)).toEqual([])
  })
  it('checks new reminder times and date boundaries against unselected tasks', () => {
    const edits = shiftedTasks([row], 2, false)
    const second = task('b', {
      reminderAt: new Date(2026, 2, 9, 15, 35).getTime(),
      startDate: '2026-03-10',
      dependencyTaskIds: ['a'],
    })
    expect(scheduleConflicts(edits, [row, second]).get('a')).toEqual({ reminders: ['b'], dependencies: ['b'] })
    expect(scheduleConflicts(edits, [row, { ...second, status: 'done' }]).get('a')).toEqual({
      reminders: [],
      dependencies: [],
    })
  })
  it('duplicates as an independent todo with a fresh checklist', () => {
    const copy = copyInput(
      task('old', { status: 'done', subtasks: [{ id: 'old-1', title: 'one', done: true }] }),
      { dueDate: '2026-12-28' },
    )
    expect(copy).not.toHaveProperty('id')
    expect(copy.subtasks[0]).toMatchObject({ done: false, title: 'one' })
    expect(copy.subtasks[0].id).not.toBe('old-1')
    expect(copy.status).toBe('todo')
  })
})

describe('follow-up selection', () => {
  it('drafts only the requested items and advances only waiting tasks for the same person', () => {
    const first = task('Danny Sample', { status: 'waiting', waitingOn: 'Danny' })
    const wrong = task('other', { status: 'waiting', waitingOn: 'Alex' })
    expect(followUpDraft('Danny', [first, task('ETA')], true)).toContain('1. Sample\n2. ETA')
    const updates = followUpEdits(
      [wrong, first, task('closed', { status: 'done', waitingOn: 'Danny' })],
      'Danny',
      'Called',
      new Date(2026, 11, 25, 15).getTime(),
      570,
    )
    expect(updates).toHaveLength(1)
    expect(updates[0].patch).toMatchObject({
      dueDate: '2026-12-30',
      reminderAt: new Date(2026, 11, 30, 9, 30).getTime(),
    })
    expect(first.chasedAt).toBeUndefined()
  })
})
