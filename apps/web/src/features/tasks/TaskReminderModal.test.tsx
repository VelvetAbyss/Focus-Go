// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../shared/i18n/useI18n', async () => {
  const { mockUseI18n } = await import('../../shared/i18n/testMock')
  return { useI18n: mockUseI18n }
})

import TaskReminderModal from './TaskReminderModal'
import { reminderQueueStore } from './reminderQueueStore'
import type { TaskItem } from './tasks.types'

const task = (id: string, title: string): TaskItem => ({
  id,
  createdAt: 1,
  updatedAt: 1,
  title,
  description: '',
  pinned: false,
  isToday: false,
  status: 'todo',
  priority: 'medium',
  tags: [],
  subtasks: [],
  taskNoteBlocks: [],
  activityLogs: [],
})

describe('TaskReminderModal', () => {
  afterEach(() => {
    act(() => reminderQueueStore.clear())
    cleanup()
  })

  it('shows a reminder as soon as it is queued and closes it on dismiss', () => {
    render(
      <MemoryRouter>
        <TaskReminderModal />
      </MemoryRouter>,
    )
    expect(screen.queryByText('Ship the release')).not.toBeInTheDocument()

    act(() => reminderQueueStore.enqueue(task('t-1', 'Ship the release')))
    expect(screen.getByText('Ship the release')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByText('Ship the release')).not.toBeInTheDocument()
  })

  it('keeps display order, refreshes titles and retires outdated reminders without dismissing a later one', () => {
    const first = { ...task('a/b', 'First'), reminderAt: 100, reminderFiredAt: 97 }
    const second = { ...task('b', 'Second'), reminderAt: 200, reminderFiredAt: 196 }
    render(<MemoryRouter><TaskReminderModal /></MemoryRouter>)
    act(() => {
      reminderQueueStore.enqueue(first)
      reminderQueueStore.enqueue(second)
      reminderQueueStore.reconcile([second, { ...first, title: 'Updated' }])
    })
    expect(screen.getByText('Updated')).toBeInTheDocument()
    expect(screen.getByRole('link')).toHaveAttribute('href', '/tasks?task=a%2Fb')
    fireEvent.click(screen.getByRole('button', { name: 'Snooze' }))
    expect(screen.getByText('In 5 min')).toBeInTheDocument()
    act(() => reminderQueueStore.reconcile([{ ...first, reminderAt: 300 }, second]))
    expect(screen.getByText('Second')).toBeInTheDocument()
    expect(screen.queryByText('In 5 min')).not.toBeInTheDocument()
    act(() => {
      reminderQueueStore.enqueue({ ...second, title: 'Later', reminderAt: 500, reminderFiredAt: 497 })
      reminderQueueStore.dismiss(second.id, second.reminderFiredAt)
    })
    expect(screen.getByText('Later')).toBeInTheDocument()
    act(() => reminderQueueStore.reconcile([]))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('advances to the next queued reminder after dismissing the first', () => {
    render(
      <MemoryRouter>
        <TaskReminderModal />
      </MemoryRouter>,
    )
    act(() => {
      reminderQueueStore.enqueue(task('t-1', 'First reminder'))
      reminderQueueStore.enqueue(task('t-2', 'Second reminder'))
    })
    expect(screen.getByText('First reminder')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.getByText('Second reminder')).toBeInTheDocument()
  })
})
