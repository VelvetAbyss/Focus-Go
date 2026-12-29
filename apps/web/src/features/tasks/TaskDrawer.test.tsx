// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TaskItem } from './tasks.types'

const updateMock = vi.fn()
const updateStatusMock = vi.fn()
const pushMock = vi.fn()
const listByTask = vi.fn()
const updateNote = vi.fn()
const linkedNote = { id: 'n', title: 'Linked note', contentMd: 'Original', updatedAt: 10 }

vi.mock('../../shared/i18n/useI18n', () => ({
  useI18n: () => ({
    language: 'en',
    t: (key: string) =>
      ({
        'tasks.drawer.startWithOneTask': 'Start with one task',
        'tasks.onboarding.title': 'Create your first task',
        'tasks.drawer.onboardingHint': 'Hint',
        'tasks.drawer.title': 'Task title',
        'tasks.drawer.summary': 'Task summary',
        'tasks.drawer.summaryPlaceholder': 'Summary',
        'tasks.today.title': 'Today',
        'tasks.today.switchHint': 'Add this task to today',
        'tasks.drawer.saveFailed': 'Save failed',
        'tasks.drawer.saveFailedHint': 'Try again.',
        'tasks.drawer.retryHint': 'Try again.',
        'tasks.drawer.invalidDateRange': 'Invalid date range',
        'tasks.drawer.endDateError': 'End date must be after start date',
        'tasks.drawer.updateFailed': 'Update failed',
        'tasks.status.saved': 'Saved',
        'tasks.action.start': 'Start',
        'tasks.action.done': 'Done',
        'tasks.status.reopen': 'Reopen',
        'tasks.drawer.created': 'Created',
        'tasks.drawer.updated': 'Updated',
        'tasks.drawer.pinned': 'Pinned',
        'tasks.drawer.none': 'None',
        'tasks.drawer.status': 'Status',
        'tasks.drawer.priority': 'Priority',
        'tasks.drawer.reminderTimestamp': 'Reminder timestamp',
        'tasks.drawer.details': 'Details',
        'tasks.drawer.coreProperties': 'Core properties',
        'tasks.drawer.dueDate': 'Due date',
        'tasks.drawer.setDate': 'Set date',
        'tasks.drawer.reminder': 'Reminder',
        'tasks.drawer.setReminder': 'Set reminder',
        'tasks.drawer.dateRange': 'Date range',
        'tasks.drawer.tags': 'Tags',
        'tasks.drawer.tagContext': 'Tag context',
        'tasks.drawer.newTag': 'New tag',
        'tasks.drawer.customTag': 'Custom tag',
        'tasks.drawer.add': 'Add',
        'tasks.drawer.noTags': 'No tags',
        'tasks.drawer.activity': 'Activity',
        'tasks.drawer.systemTimeline': 'System timeline',
        'tasks.drawer.noActivity': 'No activity',
        'tasks.drawer.resizeColumns': 'Resize columns',
        'tasks.drawer.subtasks': '子任务',
        'tasks.drawer.executionChecklist': '执行清单',
        'tasks.drawer.subtaskFilterAll': '全部',
        'tasks.drawer.subtaskFilterTodo': '未完成',
        'tasks.drawer.subtaskFilterDone': '已完成',
      }[key] ?? key),
  }),
}))

vi.mock('../../shared/ui/Dialog', () => ({
  default: ({
    open,
    children,
    panelClassName,
    contentClassName,
  }: {
    open: boolean
    children: React.ReactNode
    panelClassName?: string
    contentClassName?: string
  }) =>
    open ? (
      <div className={panelClassName} role="dialog">
        <div className={contentClassName}>{children}</div>
      </div>
    ) : null,
}))

vi.mock('../../data/repositories/tasksRepo', () => ({
  tasksRepo: {
    update: (...args: unknown[]) => updateMock(...args),
    updateFields: (id: string, changes: Partial<TaskItem>) => updateMock({ ...createdTask, id, ...changes }),
    remove: vi.fn(),
    updateStatus: (...args: unknown[]) => updateStatusMock(...args),
  },
}))

// The notes panel loads its links asynchronously; a real store could resolve after the file's
// environment is torn down and set state on a dead window (CI caught it).
vi.mock('../../data/repositories/taskNoteLinksRepo', () => ({
  taskNoteLinksRepo: { listByTask: (id: string) => listByTask(id), createForTask: vi.fn(), removeLink: vi.fn() },
}))

vi.mock('../../data/repositories/notesRepo', () => ({
  notesRepo: { update: (...args: unknown[]) => updateNote(...args) },
}))
vi.mock('../../shared/ui/AppNumber', () => ({
  AppNumber: ({ value }: { value: number }) => <span>{value}</span>,
}))

vi.mock('../../shared/ui/toast/toast', () => ({
  useToast: () => ({ push: pushMock }),
}))

vi.mock('./taskSync', () => ({
  emitTasksChanged: vi.fn(),
}))

vi.mock('../premium/PremiumProvider', () => ({
  usePremiumGate: () => ({
    isPremium: false,
    canUse: () => ({ allowed: true }),
    openUpgradeModal: vi.fn(),
    guard: vi.fn(async (_key: unknown, action: () => void) => { action(); return true }),
  }),
}))

import TaskDrawer from './TaskDrawer'

const createdTask: TaskItem = {
  id: 'task-1',
  title: 'First task',
  description: '',
  pinned: false,
  isToday: false,
  status: 'todo',
  priority: null,
  dueDate: undefined,
  tags: [],
  subtasks: [],
  taskNoteBlocks: [],
  activityLogs: [],
  createdAt: 1,
  updatedAt: 1,
}

describe('TaskDrawer onboarding mode', () => {
  beforeEach(() => {
    updateMock.mockReset()
    listByTask.mockReset().mockResolvedValue([])
    updateNote.mockReset()
    pushMock.mockReset()
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('uses theme-aware surfaces in detail mode', async () => {
    document.documentElement.dataset.theme = 'dark'

    render(
      <TaskDrawer
        open
        task={createdTask}
        onClose={vi.fn()}
        onUpdated={vi.fn()}
        onDeleted={vi.fn()}
      />,
    )

    await waitFor(() => {
      const panel = document.body.querySelector('[role="dialog"]')
      const topbar = document.body.querySelector('.task-detail-topbar')

      expect(panel).not.toBeNull()
      expect(topbar).not.toBeNull()
      expect((panel as HTMLElement).className).not.toContain('bg-white')
      expect((topbar as HTMLElement).className).not.toContain('bg-white')
    })
  })

  it('autosaves the latest linked note body once after rapid edits', async () => {
    listByTask.mockResolvedValue([{ note: linkedNote, link: { id: 'task-1:n' } }])
    updateNote.mockImplementation(async (_id, patch) => ({ ...linkedNote, ...patch }))
    render(<TaskDrawer open task={createdTask} onClose={vi.fn()} onUpdated={vi.fn()} onDeleted={vi.fn()} />)
    fireEvent.click(await screen.findByText(linkedNote.title))
    const editor = screen.getByDisplayValue('Original')
    vi.useFakeTimers()
    for (const value of ['first', 'second', 'final note body']) {
      fireEvent.change(editor, { target: { value } })
    }
    await act(async () => { await vi.advanceTimersByTimeAsync(249) })
    expect(updateNote).not.toHaveBeenCalled()
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    expect(updateNote).toHaveBeenCalledTimes(1)
    expect(updateNote).toHaveBeenCalledWith('n', expect.objectContaining({ contentMd: 'final note body' }))
    expect(updateMock).not.toHaveBeenCalled()
  })

  it('keeps a standalone drawer open when new note input supersedes a pending close', async () => {
    listByTask.mockResolvedValue([{ note: linkedNote, link: { id: 'task-1:n' } }])
    let finish!: (saved: TaskItem) => void
    updateMock.mockReturnValueOnce(new Promise<TaskItem>(resolve => { finish = resolve }))
    updateNote.mockRejectedValueOnce(new Error('Write failed'))
      .mockResolvedValueOnce({ ...linkedNote, contentMd: 'Keep editing' })
    const onClose = vi.fn()
    const { container } = render(<TaskDrawer open task={createdTask} onClose={onClose} onUpdated={vi.fn()} onDeleted={vi.fn()} />)
    fireEvent.click(await screen.findByText(linkedNote.title))
    const editor = screen.getByDisplayValue('Original')
    const close = screen.getByRole('button', { name: 'common.close' })
    fireEvent.change(container.querySelector('.task-detail-title-input')!, { target: { value: 'Next' } })
    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1))
    await act(async () => { fireEvent.click(close) })
    fireEvent.change(editor, { target: { value: 'Keep editing' } })
    await act(async () => finish({ ...createdTask, title: 'Next' }))
    expect(onClose).not.toHaveBeenCalled()
    expect(await screen.findByText('notes.saveFailed')).toBeVisible()
    expect(editor).toHaveValue('Keep editing')
    fireEvent.click(screen.getByText('error.retry'))
    await waitFor(() => expect(screen.queryByText('notes.saveFailed')).not.toBeInTheDocument())
    fireEvent.click(close)
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(updateNote).toHaveBeenCalledTimes(2)
  })

  it('reads the linked note again when reopening the same task', async () => {
    const props = { onClose: vi.fn(), onUpdated: vi.fn(), onDeleted: vi.fn() }
    const link = { id: 'task-1:n' }
    listByTask.mockResolvedValue([{ link, note: linkedNote }])
    const { rerender } = render(<TaskDrawer open task={createdTask} {...props} />)
    fireEvent.click(await screen.findByText(linkedNote.title))
    expect(screen.getByDisplayValue('Original')).toBeVisible()
    rerender(<TaskDrawer open={false} task={null} {...props} />)
    listByTask.mockResolvedValue([{ link, note: { ...linkedNote, contentMd: 'persisted note' } }])
    rerender(<TaskDrawer open task={createdTask} {...props} />)
    fireEvent.click(await screen.findByText(linkedNote.title))
    expect(screen.getByDisplayValue('persisted note')).toBeVisible()
    expect(screen.queryByDisplayValue('Original')).toBeNull()
    expect(updateNote).not.toHaveBeenCalled()
  })

  it('defaults subtask filter to todo when opening a task', async () => {
    render(
      <TaskDrawer
        open
        task={{
          ...createdTask,
          subtasks: [
            { id: 'sub-1', title: 'Todo item', done: false },
            { id: 'sub-2', title: 'Done item', done: true },
          ],
        }}
        onClose={vi.fn()}
        onUpdated={vi.fn()}
        onDeleted={vi.fn()}
      />,
    )

    expect(screen.getByRole('button', { name: '未完成' })).toHaveClass('bg-[var(--text-primary)]')
    expect(screen.getByDisplayValue('Todo item')).toBeInTheDocument()
    expect(screen.queryByDisplayValue('Done item')).not.toBeInTheDocument()
  })

  it('keeps task detail columns constrained when subtask filters change', async () => {
    render(
      <TaskDrawer
        open
        task={{
          ...createdTask,
          subtasks: [
            { id: 'sub-1', title: 'Todo item', done: false },
            { id: 'sub-2', title: 'Done item with a long title that should stay inside the right pane', done: true },
          ],
        }}
        onClose={vi.fn()}
        onUpdated={vi.fn()}
        onDeleted={vi.fn()}
      />,
    )

    const layout = document.body.querySelector('.task-detail-layout') as HTMLElement
    expect(layout.style.gridTemplateColumns).toContain('minmax(0')

    fireEvent.click(screen.getByRole('button', { name: '已完成' }))
    expect(layout.style.gridTemplateColumns).toContain('minmax(0')
    expect(document.body.querySelector('.task-detail-pane--right')).toHaveClass('min-w-0')
    expect(document.body.querySelector('.task-detail-aside')).toHaveClass('min-w-0')
  })
  it('skips one occurrence of a repeating task: dropped with a reason, undoable', async () => {
    const weekly: TaskItem = { ...createdTask, id: 'weekly-1', title: '交周报', dueDate: '2026-10-09', recurrence: { frequency: 'weekly', interval: 1 } }
    updateStatusMock.mockReset()
    updateStatusMock.mockImplementation(async (_id: string, status: TaskItem['status']) => ({ ...weekly, status }))
    updateMock.mockImplementation(async (task: TaskItem) => task)
    const onUpdated = vi.fn()

    render(<TaskDrawer open task={weekly} onClose={vi.fn()} onUpdated={onUpdated} onDeleted={vi.fn()} />)

    fireEvent.keyDown(await screen.findByRole('button', { name: 'tasks.status.more' }), { key: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'tasks.recurrence.skip' }))

    await waitFor(() => expect(updateStatusMock).toHaveBeenCalledWith('weekly-1', 'dropped'))
    await waitFor(() =>
      expect(updateMock).toHaveBeenCalledWith(expect.objectContaining({ id: 'weekly-1', status: 'dropped', dropReason: 'tasks.recurrence.skipReason' })),
    )
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith(expect.objectContaining({ message: 'tasks.recurrence.skippedToast' })))

    // Undo puts it back as it was; reopening also takes back the untouched next occurrence.
    await act(async () => {
      pushMock.mock.calls.at(-1)?.[0].onAction()
    })
    expect(updateStatusMock).toHaveBeenLastCalledWith('weekly-1', 'todo')
  })

  it('offers no skip for a one-off task', async () => {
    render(<TaskDrawer open task={createdTask} onClose={vi.fn()} onUpdated={vi.fn()} onDeleted={vi.fn()} />)
    fireEvent.keyDown(await screen.findByRole('button', { name: 'tasks.status.more' }), { key: 'Enter' })
    await screen.findAllByRole('menuitem')
    expect(screen.queryByRole('menuitem', { name: 'tasks.recurrence.skip' })).not.toBeInTheDocument()
    await act(async () => {})
  })
  it('logs a chase on a waiting task and moves the chase date and its reminder on', async () => {
    const waiting: TaskItem = { ...createdTask, id: 'wait-1', title: "Lowe's 报价", status: 'waiting', waitingOn: "Lowe's", waitingSince: 1 }
    updateMock.mockReset()
    updateMock.mockImplementation(async (task: TaskItem) => task)
    render(<TaskDrawer open task={waiting} onClose={vi.fn()} onUpdated={vi.fn()} onDeleted={vi.fn()} />)

    fireEvent.click(await screen.findByRole('button', { name: /tasks.chase.action/ }))

    await waitFor(() => expect(updateMock).toHaveBeenCalled())
    const saved = updateMock.mock.calls.at(-1)?.[0] as TaskItem
    expect(saved.chasedAt).toHaveLength(1)
    expect(saved.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(saved.reminderAt).toBe(new Date(`${saved.dueDate}T09:00:00`).getTime())
    expect(saved.progressHistory?.[0].text).toBe('tasks.chase.logEntry')
    expect(pushMock).toHaveBeenCalledWith(expect.objectContaining({ message: 'tasks.chase.toast' }))
    await act(async () => {})
  })
})
