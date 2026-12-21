// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import { reminderQueueStore } from './reminderQueueStore'
import { describe, expect, it, vi } from 'vitest'
import type { TaskItem } from './tasks.types'

const updateMock = vi.fn(async (task: TaskItem) => task)
const takeMock = vi.fn()
const listMock = vi.fn()

vi.mock('../../shared/prefs/usePreferences', () => ({
  usePreferences: () => ({ taskReminderEnabled: true, taskReminderLeadMinutes: 10 }),
}))

vi.mock('../../data/repositories/tasksRepo', () => ({
  tasksRepo: {
    applyReminder: (task: TaskItem, action: { at: number }) => updateMock({ ...task, reminderFiredAt: action.at }),
    listReminders: () => listMock(),
  },
}))
vi.mock('../../shared/push/webPush', () => ({
  takePushFiredReminders: () => takeMock(),
}))

import { markPushedRemindersFired, useTaskReminderEngine } from './useTaskReminderEngine'

const task = (patch: Partial<TaskItem>) => ({ id: 't', title: 'T', ...patch }) as TaskItem

describe('markPushedRemindersFired', () => {
  it('marks reminders a push already showed, and only those', async () => {
    takeMock.mockResolvedValue([
      { taskId: 'shown', reminderAt: 1_000, firedAt: 1_005 },
      { taskId: 'moved', reminderAt: 1_000, firedAt: 1_005 },
      { taskId: 'gone', reminderAt: 1_000, firedAt: 1_005 },
    ])
    const tasks = [
      task({ id: 'shown', reminderAt: 1_000 }),
      // Rescheduled since the push: the new reminder still has to fire.
      task({ id: 'moved', reminderAt: 9_000 }),
      task({ id: 'untouched', reminderAt: 1_000 }),
    ]

    const result = await markPushedRemindersFired(tasks)

    expect(updateMock).toHaveBeenCalledTimes(1)
    expect(result.find((item) => item.id === 'shown')?.reminderFiredAt).toBe(1_005)
    expect(result.find((item) => item.id === 'moved')?.reminderFiredAt).toBeUndefined()
    expect(result.find((item) => item.id === 'untouched')?.reminderFiredAt).toBeUndefined()
  })

  it('leaves the list alone when nothing was pushed', async () => {
    takeMock.mockResolvedValue([])
    const tasks = [task({ id: 'a', reminderAt: 1 })]
    expect(await markPushedRemindersFired(tasks)).toBe(tasks)
  })
})

it('still displays a claimed reminder when focus changes during the write', async () => {
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  const due = task({ reminderAt: Date.now() })
  let finish!: () => void
  const saving = new Promise<void>(resolve => { finish = resolve })
  updateMock.mockClear().mockImplementationOnce(async saved => {
    await saving
    listMock.mockResolvedValue([saved])
    return saved
  })
  takeMock.mockResolvedValue([])
  listMock.mockResolvedValue([due])
  const hook = renderHook(useTaskReminderEngine)
  try {
    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1))
    act(() => {
      focus.mockReturnValue(false)
      window.dispatchEvent(new Event('blur'))
    })
    act(() => {
      focus.mockReturnValue(true)
      window.dispatchEvent(new Event('focus'))
    })
    finish()
    await waitFor(() => expect(reminderQueueStore.getSnapshot().queue).toHaveLength(1))
    expect(updateMock).toHaveBeenCalledTimes(1)
  } finally {
    hook.unmount()
    focus.mockRestore()
    reminderQueueStore.clear()
  }
})
