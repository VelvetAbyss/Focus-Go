import { describe, expect, it } from 'vitest'
import { getNextReminderDueAt } from './useTaskReminderEngine'
import type { TaskItem } from './tasks.types'

const task = (patch: Partial<TaskItem>) => patch as TaskItem

describe('getNextReminderDueAt', () => {
  it('returns the earliest unfired reminder minus the lead time', () => {
    const tasks = [
      task({ id: 'a', reminderAt: 5_000_000 }),
      task({ id: 'b', reminderAt: 2_000_000 }),
      task({ id: 'c', reminderAt: 1_000_000, reminderFiredAt: 900_000 }),
      task({ id: 'd' }),
    ]
    expect(getNextReminderDueAt(tasks, 600_000)).toBe(1_400_000)
  })

  it('returns null when nothing is pending', () => {
    expect(getNextReminderDueAt([task({ id: 'a', reminderAt: 1, reminderFiredAt: 2 })], 0)).toBeNull()
    expect(getNextReminderDueAt([], 0)).toBeNull()
  })
})

it('never schedules notifications for completed or dropped follow-ups', () => {
  expect(getNextReminderDueAt([task({ status: 'done', reminderAt: 1 }), task({ status: 'dropped', reminderAt: 2 })], 0)).toBeNull()
})

it('snoozes until the exact selected time and restores advance notice on a new schedule', () => {
  const snoozed = task({ reminderAt: 900_500, reminderSnoozedUntil: 900_500 })
  expect(getNextReminderDueAt([snoozed], 600_000)).toBe(900_500)
  expect(getNextReminderDueAt([{ ...snoozed, reminderAt: 1_200_500 }], 600_000)).toBe(600_500)
  expect(getNextReminderDueAt([task({ reminderAt: NaN }), task({ reminderAt: Infinity })], 600_000)).toBeNull()
})
