// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TaskItem } from '../../tasks/tasks.types'
import type { TaskNoteLink } from '../../../data/models/types'

const simpleIcs = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:test-1
DTSTART;VALUE=DATE:20260212
SUMMARY:劳动节
END:VEVENT
END:VCALENDAR`

let tasksDb: TaskItem[] = []
const emitTasksChangedMock = vi.fn()

const toDateKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

const createTask = (patch: Partial<TaskItem> = {}): TaskItem => {
  const now = Date.now()
  return {
    id: patch.id ?? `task-${now}-${Math.random().toString(16).slice(2)}`,
    createdAt: patch.createdAt ?? now,
    updatedAt: patch.updatedAt ?? now,
    title: patch.title ?? 'Untitled',
    description: patch.description ?? '',
    pinned: patch.pinned ?? false,
    isToday: patch.isToday ?? false,
    status: patch.status ?? 'todo',
    priority: patch.priority ?? null,
    dueDate: patch.dueDate,
    startDate: patch.startDate,
    endDate: patch.endDate,
    reminderAt: patch.reminderAt,
    reminderFiredAt: patch.reminderFiredAt,
    tags: patch.tags ?? [],
    subtasks: patch.subtasks ?? [],
    taskNoteBlocks: patch.taskNoteBlocks ?? [],
    activityLogs: patch.activityLogs ?? [],
  }
}

vi.mock('../../../data/repositories/tasksRepo', () => ({
  tasksRepo: {
    list: vi.fn(async () => tasksDb),
    add: vi.fn(async (payload: Partial<TaskItem>) => {
      const now = Date.now()
      const created = {
        id: `task-${now}`,
        createdAt: now,
        updatedAt: now,
        title: payload.title ?? '',
        description: payload.description ?? '',
        pinned: payload.pinned ?? false,
        isToday: payload.isToday ?? false,
        status: payload.status ?? 'todo',
        priority: payload.priority ?? null,
        dueDate: payload.dueDate,
        startDate: payload.startDate,
        endDate: payload.endDate,
        reminderAt: payload.reminderAt,
        reminderFiredAt: payload.reminderFiredAt,
        tags: payload.tags ?? [],
        subtasks: payload.subtasks ?? [],
        taskNoteBlocks: payload.taskNoteBlocks ?? [],
        activityLogs: [],
      } as TaskItem
      tasksDb = [created, ...tasksDb]
      return created
    }),
    remove: vi.fn(async (id: string) => {
      tasksDb = tasksDb.filter((task) => task.id !== id)
      return []
    }),
    restore: vi.fn(async (task: TaskItem) => {
      tasksDb = [task, ...tasksDb]
      return task
    }),
    update: vi.fn(async (task: TaskItem) => {
      tasksDb = tasksDb.map((item) => (item.id === task.id ? task : item))
      return task
    }),
  },
}))

vi.mock('../../../data/repositories/peopleRepo', () => ({
  peopleRepo: {
    list: vi.fn(async () => []),
  },
}))

vi.mock('../../tasks/taskSync', () => ({
  emitTasksChanged: (...args: unknown[]) => emitTasksChangedMock(...args),
  subscribeTasksChanged: () => () => undefined,
}))

vi.mock('../../../data/sync/service', () => ({
  useSyncDataRefresh: vi.fn(),
}))

vi.mock('../../../shared/prefs/useMotionPreference', () => ({
  useMotionPreference: () => ({ reduceMotion: false }),
}))

vi.mock('../../../shared/i18n/useI18n', async () => {
  const { mockUseI18n } = await import('../../../shared/i18n/testMock')
  return { useI18n: mockUseI18n }
})

vi.mock('../../../data/repositories/syncedPreferencesRepo', () => ({
  SYNCED_PREFERENCES_UPDATED_EVENT: 'synced-preferences-updated',
  syncedPreferencesRepo: {
    persistFromLocal: vi.fn(),
  },
}))

vi.mock('../../premium/PremiumProvider', () => ({
  usePremiumGate: () => ({
    isPremium: false,
    canUse: () => ({ allowed: true }),
    openUpgradeModal: vi.fn(),
    guard: vi.fn(async (_key: unknown, action: () => void) => { action(); return true }),
  }),
}))

vi.mock('../../../shared/ui/toast/toast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../shared/ui/toast/toast')>()
  return {
    ...actual,
    useToast: () => ({ push: vi.fn() }),
  }
})

import { tasksRepo } from '../../../data/repositories/tasksRepo'
import { buildLunarEvents } from '../calendar.lunar'
import { MemoryRouter } from 'react-router-dom'
import CalendarPage from './CalendarPage'

const renderCalendar = () => render(<MemoryRouter><CalendarPage /></MemoryRouter>)

describe('CalendarPage', () => {
  beforeEach(() => {
    tasksDb = []
    emitTasksChangedMock.mockReset()
    window.localStorage.clear()
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
        takeRecords() {
          return []
        }
        root = null
        rootMargin = ''
        thresholds = []
      }
    )
    if (!Element.prototype.scrollIntoView) {
      Element.prototype.scrollIntoView = vi.fn()
    }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, text: async () => simpleIcs }))
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('right panel renders compact calendar event and task sections', () => {
    const view = renderCalendar()
    const scoped = within(view.container)

    expect(scoped.getByRole('heading', { name: 'Calendar Event' })).toBeInTheDocument()
    expect(scoped.getByRole('heading', { name: 'Tasks' })).toBeInTheDocument()
    expect(scoped.getByRole('textbox', { name: 'New task title' })).toBeInTheDocument()
    expect(scoped.getByRole('button', { name: 'Add' })).toBeInTheDocument()
  })

  it('applies cjk class for chinese calendar event row', () => {
    const now = new Date()
    const dateKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    window.localStorage.setItem(
      'focusgo.calendar.subscriptions.v1',
      JSON.stringify([
        {
          id: 'custom-cjk',
          name: '农历',
          sourceType: 'custom',
          provider: 'ics',
          color: '#0ea5e9',
          enabled: true,
          syncPermission: 'read',
          order: 0,
          url: 'https://example.com/lunar.ics',
        },
      ])
    )
    window.localStorage.setItem(
      'focusgo.calendar.icsEvents.v1',
      JSON.stringify({
        'custom-cjk': [
          {
            id: 'cjk-event',
            subscriptionId: 'custom-cjk',
            title: '春节',
            dateKey,
            kind: 'lunar',
          },
        ],
      })
    )

    const view = renderCalendar()
    const eventList = view.container.querySelector('[aria-label="Calendar events list"]')
    expect(eventList).not.toBeNull()
    expect(within(eventList as HTMLElement).getByText('春节')).toHaveClass('is-cjk')
  })

  it('applies cjk class for mixed text row', async () => {
    const user = userEvent.setup()
    const view = renderCalendar()
    const scoped = within(view.container)
    const mixedTitle = 'Fix 春节 banner'

    await user.type(scoped.getByRole('textbox', { name: 'New task title' }), mixedTitle)
    await user.click(scoped.getByRole('button', { name: 'Add' }))

    const tasksList = view.container.querySelector('[aria-label="Tasks list"]')
    expect(tasksList).not.toBeNull()
    expect(within(tasksList as HTMLElement).getByText(mixedTitle)).toHaveClass('is-cjk')
  })

  it('creates task for selected date and renders immediately', async () => {
    const user = userEvent.setup()
    const view = renderCalendar()
    const scoped = within(view.container)

    const now = new Date()
    const expectedDateKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    await user.type(scoped.getByRole('textbox', { name: 'New task title' }), 'Calendar created task')
    await user.click(scoped.getByRole('button', { name: 'Add' }))

    expect(tasksRepo.add).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Calendar created task',
        status: 'todo',
        priority: null,
        dueDate: expectedDateKey,
        tags: ['red'],
      })
    )
    expect(emitTasksChangedMock).toHaveBeenCalledWith('calendar:selected-day-create')
    const tasksList = view.container.querySelector('[aria-label="Tasks list"]')
    expect(tasksList).not.toBeNull()
    expect(within(tasksList as HTMLElement).getByText('Calendar created task')).toBeInTheDocument()
    expect(scoped.getByRole('textbox', { name: 'New task title' })).toHaveValue('')
  })

  it('keeps a day note on its day without creating a task', async () => {
    const user = userEvent.setup()
    const view = renderCalendar()
    const scoped = within(view.container)
    const todayKey = toDateKey(new Date())

    await user.type(scoped.getByRole('textbox', { name: 'New note' }), 'Mom birthday{Enter}')

    expect(tasksRepo.add).not.toHaveBeenCalled()
    expect(emitTasksChangedMock).not.toHaveBeenCalled()
    expect(scoped.getByRole('button', { name: 'Edit note: Mom birthday' })).toBeInTheDocument()
    expect(scoped.getByRole('textbox', { name: 'New note' })).toHaveValue('')
    const tasksList = view.container.querySelector('[aria-label="Tasks list"]') as HTMLElement
    expect(within(tasksList).queryByText('Mom birthday')).toBeNull()
    const todayCell = view.container.querySelector('.calendar-month-grid__cell.is-today') as HTMLElement
    expect(todayCell).toHaveClass('has-day-notes')
    expect(todayCell).toHaveAttribute('data-note-tone', 'today')
    // The note reads in the cell itself, as the first line, not as a task chip.
    const noteLine = within(todayCell).getByText('Mom birthday')
    expect(noteLine.closest('.calendar-chip')).toHaveClass('calendar-chip--note')
    expect(noteLine.closest('.calendar-chip')).not.toHaveClass('calendar-chip--task')
    expect(JSON.parse(window.localStorage.getItem('focusgo.calendar.dayNotes.v1') ?? '{}').notes).toEqual([
      expect.objectContaining({ date: todayKey, text: 'Mom birthday' }),
    ])
  })

  it("peeks at a day's notes when its folded cell is hovered", async () => {
    const todayKey = toDateKey(new Date())
    window.localStorage.setItem(
      'focusgo.calendar.dayNotes.v1',
      JSON.stringify({ notes: [{ id: 'n1', date: todayKey, text: 'Bring umbrella', createdAt: 1, updatedAt: 1 }], showOnDashboard: true }),
    )
    const view = renderCalendar()
    const todayCell = view.container.querySelector('.calendar-month-grid__cell.is-today') as HTMLElement

    // jsdom gives the viewport and anchor zero area. The preview waits for
    // placement, and Floating UI dismisses it if its anchor is fully clipped.
    const width = vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1280)
    const height = vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(720)
    const cell = vi.spyOn(todayCell, 'getBoundingClientRect').mockReturnValue(new DOMRect(300, 200, 90, 80))
    try {
      expect(screen.queryByRole('tooltip')).toBeNull()
      fireEvent.mouseEnter(todayCell)
      expect(await screen.findByRole('tooltip')).toHaveTextContent('Bring umbrella')
      fireEvent.mouseLeave(todayCell)
      expect(screen.queryByRole('tooltip')).toBeNull()
    } finally {
      cell.mockRestore()
      width.mockRestore()
      height.mockRestore()
    }
  })

  it('renders added selected-day task in month grid cell', async () => {
    const user = userEvent.setup()
    const view = renderCalendar()
    const scoped = within(view.container)
    const taskTitle = 'Grid task'

    await user.type(scoped.getByRole('textbox', { name: 'New task title' }), taskTitle)
    await user.click(scoped.getByRole('button', { name: 'Add' }))

    const selectedCell = view.container.querySelector('.calendar-month-grid__cell.is-selected')
    expect(selectedCell).not.toBeNull()
    expect(within(selectedCell as HTMLElement).getByText(taskTitle)).toHaveClass('calendar-chip--task')
    // Uncolored tasks get the neutral ink bar, not vermilion (vermilion means "overdue").
    expect(within(selectedCell as HTMLElement).getByText(taskTitle)).toHaveAttribute(
      'style',
      expect.stringContaining('#a8a298')
    )
  })

  it('today cell keeps its today mark while selected state remains', () => {
    const view = renderCalendar()
    const selectedCell = view.container.querySelector('.calendar-month-grid__cell.is-selected')
    expect(selectedCell).not.toBeNull()
    expect(selectedCell).toHaveClass('is-today')
  })

  it('task with date range appears on each covered day', async () => {
    const today = toDateKey(new Date())
    const [year, month] = today.split('-')
    const startDate = `${year}-${month}-10`
    const endDate = `${year}-${month}-12`
    tasksDb = [
      createTask({
        id: 'range-task',
        title: 'Range task',
        startDate,
        endDate,
      }),
    ]

    const view = renderCalendar()

    await waitFor(() => {
      const cells = Array.from(view.container.querySelectorAll('.calendar-month-grid__cell'))
      const withRangeTask = cells.filter((cell) => within(cell as HTMLElement).queryByText('Range task'))
      expect(withRangeTask.length).toBe(3)
    })
  })

  it('right panel tasks render as cards with metadata', async () => {
    const today = toDateKey(new Date())
    const reminderAt = new Date(`${today}T10:30:00`).getTime()
    tasksDb = [
      createTask({
        id: 'card-task',
        title: 'Card task',
        dueDate: today,
        priority: 'high',
        tags: ['work', 'urgent', 'q1'],
        reminderAt,
      }),
    ]

    const view = renderCalendar()
    const tasksList = view.container.querySelector('[aria-label="Tasks list"]')
    expect(tasksList).not.toBeNull()
    await waitFor(() => {
      expect(within(tasksList as HTMLElement).getByText('Card task')).toBeInTheDocument()
    })
    const card = (tasksList as HTMLElement).querySelector('.calendar-task-card')
    expect(card).not.toBeNull()
    expect(within(card as HTMLElement).getByText('High')).toBeInTheDocument()
    expect(
      within(card as HTMLElement).getByText((content) => content.includes('work, urgent +1')),
    ).toBeInTheDocument()
  })

  it('updates task tag color and syncs month grid task chip color', async () => {
    const user = userEvent.setup()
    const today = toDateKey(new Date())
    tasksDb = [
      createTask({
        id: 'tag-color-task',
        title: 'Tag color task',
        dueDate: today,
        tags: ['work'],
      }),
    ]

    const view = renderCalendar()
    const tasksList = view.container.querySelector('[aria-label="Tasks list"]')
    expect(tasksList).not.toBeNull()
    await within(tasksList as HTMLElement).findByText('Tag color task')
    await user.click(within(tasksList as HTMLElement).getByRole('button', { name: 'Set task color for Tag color task' }))
    await user.click(screen.getByRole('button', { name: /set .*color to #22c55e/i }))

    const selectedCell = view.container.querySelector('.calendar-month-grid__cell.is-selected')
    expect(selectedCell).not.toBeNull()
    const chip = within(selectedCell as HTMLElement).getByText('Tag color task')
    expect(chip).toHaveAttribute('style', expect.stringContaining('#22c55e'))
  })

  // Skipped: the calendar Edit button now opens TaskDrawer instead of the
  // legacy inline `.calendar-task-card__editor` surface. This test queries
  // the removed inline editor; needs a full rewrite against TaskDrawer.
  it.skip('editing task card updates task and re-renders', async () => {
    const user = userEvent.setup()
    const today = toDateKey(new Date())
    const nextTitle = 'Edited task title'
    tasksDb = [
      createTask({
        id: 'editable-task',
        title: 'Editable task',
        dueDate: today,
      }),
    ]

    const view = renderCalendar()
    const tasksList = view.container.querySelector('[aria-label="Tasks list"]')
    expect(tasksList).not.toBeNull()
    await within(tasksList as HTMLElement).findByText('Editable task')
    await user.click(within(tasksList as HTMLElement).getByRole('button', { name: 'Edit' }))
    const titleInput = await screen.findByLabelText('Title')
    const editor = document.querySelector('.calendar-task-card__editor')
    expect(editor).not.toBeNull()
    expect(within(editor as HTMLElement).getByText('Date Range')).toBeInTheDocument()
    expect(within(editor as HTMLElement).getByText('Reminder')).toBeInTheDocument()
    expect(within(editor as HTMLElement).queryByRole('button', { name: /clear reminder/i })).not.toBeInTheDocument()
    expect(within(editor as HTMLElement).queryByRole('button', { name: 'Save' })).not.toBeInTheDocument()
    await user.clear(titleInput)
    await user.type(titleInput, nextTitle)

    await waitFor(() => {
      expect(tasksRepo.update).toHaveBeenCalled()
      expect(tasksRepo.update).toHaveBeenLastCalledWith(
        expect.objectContaining({
          id: 'editable-task',
          title: nextTitle,
        })
      )
    })
  })

  it('renders an uncolored selected-day task with the neutral default bar', async () => {
    const today = toDateKey(new Date())
    tasksDb = [
      createTask({
        id: 'legacy-no-red-tag',
        title: 'Legacy task',
        dueDate: today,
        tags: [],
      }),
    ]

    const view = renderCalendar()

    await waitFor(() => {
      const selectedCell = view.container.querySelector('.calendar-month-grid__cell.is-selected')
      expect(selectedCell).not.toBeNull()
      const chip = within(selectedCell as HTMLElement).getByText('Legacy task')
      expect(chip).toHaveAttribute('style', expect.stringContaining('#a8a298'))
    })
  })

  it('renders completed task as done in month grid and selected-day panel', async () => {
    const today = toDateKey(new Date())
    tasksDb = [
      createTask({
        id: 'completed-calendar-task',
        title: 'Completed calendar task',
        dueDate: today,
        status: 'done',
      }),
    ]

    const view = renderCalendar()

    await waitFor(() => {
      const selectedCell = view.container.querySelector('.calendar-month-grid__cell.is-selected')
      expect(selectedCell).not.toBeNull()
      const chip = within(selectedCell as HTMLElement).getByText('Completed calendar task')
      expect(chip).toHaveClass('calendar-chip--task-done')
      expect(chip).not.toHaveAttribute('style', expect.stringContaining('#a8a298'))
    })

    const tasksList = view.container.querySelector('[aria-label="Tasks list"]')
    expect(tasksList).not.toBeNull()
    const taskTitle = within(tasksList as HTMLElement).getByText('Completed calendar task')
    expect(taskTitle).toHaveClass('is-done')
    expect(taskTitle.closest('.calendar-task-card')).toHaveClass('is-done')
  })

  it('double-clicking a date creates a task (not calendar event)', async () => {
    const user = userEvent.setup()
    const view = renderCalendar()
    const today = toDateKey(new Date())

    const selectedCell = view.container.querySelector('.calendar-month-grid__cell.is-selected')
    expect(selectedCell).not.toBeNull()
    await user.dblClick(selectedCell as HTMLElement)

    expect(screen.getByRole('heading', { name: 'Create task' })).toBeInTheDocument()
    await user.type(screen.getByLabelText('Title'), 'Double click task')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(tasksRepo.add).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Double click task',
        status: 'todo',
        priority: null,
        dueDate: today,
        tags: ['red'],
      })
    )
    expect(emitTasksChangedMock).toHaveBeenCalledWith('calendar:grid-doubleclick-create')

    const tasksList = view.container.querySelector('[aria-label="Tasks list"]')
    expect(tasksList).not.toBeNull()
    expect(within(tasksList as HTMLElement).getByText('Double click task')).toBeInTheDocument()

    const eventsList = view.container.querySelector('[aria-label="Calendar events list"]')
    expect(eventsList).not.toBeNull()
    expect(within(eventsList as HTMLElement).queryByText('Double click task')).not.toBeInTheDocument()
  })

  it('does not submit composition Enter and keeps a failed title available for retry', async () => {
    const user = userEvent.setup()
    const { container } = renderCalendar()
    await user.dblClick(container.querySelector('.calendar-month-grid__cell.is-selected')!)
    const input = screen.getByLabelText('Title')
    fireEvent.change(input, { target: { value: 'zhong' } })
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 })
    expect(tasksRepo.add).not.toHaveBeenCalled()
    vi.mocked(tasksRepo.add).mockRejectedValueOnce(new Error('write failed'))
    fireEvent.change(input, { target: { value: '中文' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save this task')
    expect(input).toHaveValue('中文')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(screen.queryByLabelText('Title')).not.toBeInTheDocument()
    expect(tasksDb.map(task => task.title)).toEqual(['中文'])
  })

  it('keeps a new date dialog open when an earlier write completes, even for identical titles', async () => {
    const user = userEvent.setup()
    const { container } = renderCalendar()
    const cells = container.querySelectorAll('.calendar-month-grid__cell:not(.is-outside)')
    let finish!: (task: TaskItem) => void
    vi.mocked(tasksRepo.add).mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    await user.dblClick(cells[4])
    await user.type(screen.getByLabelText('Title'), 'Train{Enter}{Enter}')
    await user.keyboard('{Escape}')
    await user.dblClick(cells[6])
    const next = screen.getByLabelText('Title')
    await user.type(next, 'Train')
    finish(createTask({ title: 'Train' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Create' })).toBeEnabled())
    expect(next).toHaveValue('Train')
    expect(cells[6]).toHaveAttribute('aria-selected', 'true')
    expect(cells[6].querySelector('.calendar-grid-day')).toHaveAttribute('aria-pressed', 'true')
    expect(tasksRepo.add).toHaveBeenCalledTimes(1)
  })

  it('keeps the next panel draft through a slow save and allows retrying it after failure', async () => {
    const user = userEvent.setup()
    const { container } = renderCalendar()
    const input = within(container).getByRole('textbox', { name: 'New task title' })
    let finish!: (task: TaskItem) => void
    vi.mocked(tasksRepo.add).mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    await user.type(input, 'First{Enter}')
    await user.click(container.querySelector('.calendar-month-grid__cell:not(.is-selected):not(.is-outside)')!)
    await user.type(input, 'Second')
    finish(createTask({ title: 'First' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add' })).toBeEnabled())
    expect(input).toHaveValue('Second')
    vi.mocked(tasksRepo.add).mockRejectedValueOnce(new Error('write failed'))
    await user.click(screen.getByRole('button', { name: 'Add' }))
    expect(input).toHaveValue('Second')
    await user.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(input).toHaveValue('')
    expect(tasksDb.map(task => task.title)).toEqual(['Second'])
  })

  it('can retry a late failure on its original date while another draft is open', async () => {
    const user = userEvent.setup()
    const { container } = renderCalendar()
    const input = within(container).getByRole('textbox', { name: 'New task title' })
    let fail!: (reason: Error) => void
    vi.mocked(tasksRepo.add).mockReturnValueOnce(new Promise((_, reject) => { fail = reject }))
    await user.type(input, 'Train ticket{Enter}')
    await user.click(container.querySelector('.calendar-month-grid__cell:not(.is-selected):not(.is-outside)')!)
    await user.type(input, 'Another day')
    fail(new Error('write failed'))
    await user.click(await screen.findByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByText(/Couldn.t save:.*Train ticket/)).not.toBeInTheDocument())
    expect(input).toHaveValue('Another day')
    expect(tasksDb).toMatchObject([{ title: 'Train ticket', dueDate: toDateKey(new Date()) }])
  })

  it('month title renders once in main area', () => {
    const view = renderCalendar()
    const monthTitle = view.container.querySelectorAll('.calendar-main-title')
    expect(monthTitle.length).toBe(1)
    expect(view.container.querySelectorAll('.calendar-v2__left-header h2').length).toBe(0)
    expect(monthTitle[0]?.textContent).not.toContain('年')
    expect(monthTitle[0]?.textContent).not.toContain('月')
  })

  it('right panel does not render removed elements', () => {
    const view = renderCalendar()
    const scoped = within(view.container)

    expect(scoped.queryByPlaceholderText('Search events')).not.toBeInTheDocument()
    expect(scoped.queryByRole('heading', { name: 'Selected day' })).not.toBeInTheDocument()
    expect(scoped.queryByText('No tasks for this day')).not.toBeInTheDocument()
    expect(view.container.querySelector('.calendar-side-panel__events-heading')).toHaveTextContent('No events')
    expect(view.container.querySelector('[aria-label="Calendar events list"]')).not.toBeVisible()
  })

  it('does not create task when title is empty', async () => {
    const user = userEvent.setup()
    const view = renderCalendar()
    const scoped = within(view.container)

    await user.click(scoped.getByRole('button', { name: 'Add' }))

    expect(tasksRepo.add).not.toHaveBeenCalled()
  })

  it('shakes task input on empty submit', async () => {
    const view = renderCalendar()
    const scoped = within(view.container)
    const input = scoped.getByRole('textbox', { name: 'New task title' })
    const form = input.closest('form')
    expect(form).not.toBeNull()

    fireEvent.submit(form as HTMLFormElement)
    await waitFor(() => {
      expect(input).toHaveClass('is-shaking')
    })
    expect(tasksRepo.add).not.toHaveBeenCalled()
  })

  it('deletes selected-day task and syncs month chip immediately', async () => {
    const user = userEvent.setup()
    const today = toDateKey(new Date())
    tasksDb = [
      createTask({ id: 'delete-target', title: 'Delete me', dueDate: today, createdAt: 1000 }),
      createTask({ id: 'keep-target', title: 'Keep me', dueDate: today, createdAt: 999 }),
    ]

    const view = renderCalendar()
    const tasksList = view.container.querySelector('[aria-label="Tasks list"]')
    expect(tasksList).not.toBeNull()

    const taskTitle = await within(tasksList as HTMLElement).findByText('Delete me')
    const row = taskTitle.closest('.calendar-task-card')
    expect(row).not.toBeNull()
    await user.click(within(row as HTMLElement).getByRole('button', { name: 'Delete task' }))

    await waitFor(() => {
      expect(tasksRepo.remove).toHaveBeenCalledWith('delete-target')
    })
    expect(emitTasksChangedMock).toHaveBeenCalledWith('calendar:selected-day:delete')
    expect(within(tasksList as HTMLElement).queryByText('Delete me')).not.toBeInTheDocument()
    expect(within(tasksList as HTMLElement).getByText('Keep me')).toBeInTheDocument()

    const selectedCell = view.container.querySelector('.calendar-month-grid__cell.is-selected')
    expect(selectedCell).not.toBeNull()
    expect(within(selectedCell as HTMLElement).queryByText('Delete me')).not.toBeInTheDocument()
  })

  it('shows inline error when deleting task fails', async () => {
    const user = userEvent.setup()
    const today = toDateKey(new Date())
    tasksDb = [createTask({ id: 'delete-fail', title: 'Delete fails', dueDate: today })]
    vi.mocked(tasksRepo.remove).mockRejectedValueOnce(new Error('boom'))

    const view = renderCalendar()
    const scoped = within(view.container)
    const tasksList = view.container.querySelector('[aria-label="Tasks list"]')
    expect(tasksList).not.toBeNull()

    const taskTitle = await within(tasksList as HTMLElement).findByText('Delete fails')
    const row = taskTitle.closest('.calendar-task-card')
    expect(row).not.toBeNull()
    await user.click(within(row as HTMLElement).getByRole('button', { name: 'Delete task' }))

    await waitFor(() => {
      expect(scoped.getByText('Failed to delete task. Please try again.')).toBeInTheDocument()
    })
    expect(within(tasksList as HTMLElement).getByText('Delete fails')).toBeInTheDocument()
    expect(emitTasksChangedMock).not.toHaveBeenCalledWith('calendar:selected-day:delete')
  })

  it('keeps delete loading state scoped per task row', async () => {
    const user = userEvent.setup()
    const today = toDateKey(new Date())
    tasksDb = [
      createTask({ id: 'pending-delete', title: 'Pending delete', dueDate: today, createdAt: 1100 }),
      createTask({ id: 'other-task', title: 'Other task', dueDate: today, createdAt: 1000 }),
    ]

    let resolveRemove!: (links: TaskNoteLink[]) => void
    const pendingRemove = new Promise<TaskNoteLink[]>((resolve) => {
      resolveRemove = resolve
    })
    vi.mocked(tasksRepo.remove).mockReturnValueOnce(pendingRemove)

    const view = renderCalendar()
    const tasksList = view.container.querySelector('[aria-label="Tasks list"]')
    expect(tasksList).not.toBeNull()

    const pendingTitle = await within(tasksList as HTMLElement).findByText('Pending delete')
    const otherTitle = await within(tasksList as HTMLElement).findByText('Other task')
    const pendingRow = pendingTitle.closest('.calendar-task-card')
    const otherRow = otherTitle.closest('.calendar-task-card')
    expect(pendingRow).not.toBeNull()
    expect(otherRow).not.toBeNull()

    const pendingButton = within(pendingRow as HTMLElement).getByRole('button', { name: 'Delete task' })
    const otherButton = within(otherRow as HTMLElement).getByRole('button', { name: 'Delete task' })
    await user.click(pendingButton)

    expect(pendingButton).toBeDisabled()
    expect(otherButton).not.toBeDisabled()
    expect((pendingRow as HTMLElement).querySelector('.calendar-side-row__delete-icon.is-loading')).toBeInTheDocument()

    resolveRemove([])
    await waitFor(() => {
      expect(within(tasksList as HTMLElement).queryByText('Pending delete')).not.toBeInTheDocument()
    })
  })

  it('renders unified calendar list without legacy group labels and without custom subtitle', () => {
    const view = renderCalendar()
    const scoped = within(view.container)

    expect(scoped.queryByText('Custom Calendar')).not.toBeInTheDocument()
    expect(scoped.queryByText('System calendars')).not.toBeInTheDocument()
    expect(scoped.queryByText('Account calendars')).not.toBeInTheDocument()
    expect(scoped.queryByText('Custom subscriptions')).not.toBeInTheDocument()
    expect(scoped.queryByText(/Manage deleted/i)).not.toBeInTheDocument()
  })

  it('shows 农历 from the device instead of syncing the old GitHub lunar feed', async () => {
    const now = new Date()
    const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    window.localStorage.setItem(
      'focusgo.calendar.subscriptions.v1',
      JSON.stringify([
        {
          id: 'custom-lunar',
          name: '农历',
          sourceType: 'custom',
          provider: 'ics',
          color: '#6b7280',
          enabled: true,
          syncPermission: 'read',
          order: 0,
          url: 'https://raw.githubusercontent.com/infinet/lunar-calendar/master/chinese_lunar_prev_year_next_year.ics',
        },
      ])
    )
    // GitHub unreachable, and the API fallback refuses a non-preset feed when signed out.
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    vi.stubGlobal('fetch', fetchMock)

    const view = renderCalendar()
    await new Promise((resolve) => setTimeout(resolve, 50))

    expect(fetchMock).not.toHaveBeenCalled()
    expect(view.container.querySelector('.calendar-sync-error')).toBeNull()
    const todayLabel = buildLunarEvents([todayKey], 'custom-lunar')[0].title
    const lunarChips = [...view.container.querySelectorAll('.calendar-chip[data-subscription-id="custom-lunar"]')]
    expect(lunarChips.map((chip) => chip.textContent)).toContain(todayLabel)
    const stored = JSON.parse(window.localStorage.getItem('focusgo.calendar.subscriptions.v1') ?? '[]')
    expect(stored[0]).toMatchObject({ id: 'custom-lunar', name: '农历', provider: 'builtin' })
    expect(stored[0].url).toBeUndefined()
  })

  it('removes system subscriptions on initial load', () => {
    window.localStorage.setItem(
      'focusgo.calendar.subscriptions.v1',
      JSON.stringify([
        {
          id: 'system-cn-lunar',
          name: 'Chinese Lunar Calendar',
          sourceType: 'system',
          provider: 'ics',
          color: '#94a3b8',
          enabled: true,
          syncPermission: 'read',
          order: 0,
        },
        {
          id: 'account-google',
          name: 'Google Calendar (M1 Read-Only)',
          sourceType: 'account',
          provider: 'google',
          color: '#2563eb',
          enabled: true,
          syncPermission: 'read',
          order: 1,
        },
        {
          id: 'custom-holiday',
          name: '节假日',
          sourceType: 'custom',
          provider: 'ics',
          color: '#0ea5e9',
          enabled: true,
          syncPermission: 'read',
          order: 2,
          url: 'https://example.com/holiday.ics',
        },
      ])
    )

    const view = renderCalendar()
    const scoped = within(view.container)

    expect(scoped.queryByText('Chinese Lunar Calendar')).not.toBeInTheDocument()
    // Google "accounts" were placeholders with no sync backend; they are dropped.
    expect(scoped.queryByText('Google Calendar (M1 Read-Only)')).not.toBeInTheDocument()
    expect(scoped.getByText('节假日')).toBeInTheDocument()
  })

  it('updates add entry label to Add subscription', () => {
    const view = renderCalendar()
    const addButton = within(view.container).getByRole('button', { name: 'Add subscription' })
    expect(addButton).toBeInTheDocument()
    expect(addButton).toHaveClass('calendar-subscriptions__add')
  })

  it('seeds China and US holiday subscriptions on first load', () => {
    const view = renderCalendar()
    const scoped = within(view.container)

    expect(scoped.getByText('China Public Holidays')).toBeInTheDocument()
    expect(scoped.getByText('US Federal Holidays')).toBeInTheDocument()
    expect(scoped.queryByText('Google Calendar (M1 Read-Only)')).not.toBeInTheDocument()
  })

  it('shows the ics guide in the subscription dialog', async () => {
    const user = userEvent.setup()
    const view = renderCalendar()
    const scoped = within(view.container)
    await user.click(scoped.getByRole('button', { name: 'Add subscription' }))

    await user.click(screen.getByRole('button', { name: 'Custom subscription' }))
    expect(screen.queryByRole('button', { name: /Google/ })).not.toBeInTheDocument()
    expect(screen.getByLabelText('ICS guide')).toBeInTheDocument()
    expect(screen.getByText('How to get an ICS subscription URL')).toBeInTheDocument()
  })

  it('renders preset cards and adds preset subscription once', async () => {
    const user = userEvent.setup()
    const view = renderCalendar()
    const scoped = within(view.container)
    await user.click(scoped.getByRole('button', { name: 'Add subscription' }))

    const presetSection = screen.getByLabelText('Preset subscriptions')
    expect(within(presetSection).getByText('Preset subscriptions')).toBeInTheDocument()
    expect(within(presetSection).getByText(/China Public Holidays/)).toBeInTheDocument()
    expect(within(presetSection).getByText(/China Workdays/)).toBeInTheDocument()
    expect(within(presetSection).getByText(/US Federal Holidays/)).toBeInTheDocument()
    expect(within(presetSection).getByText(/UK Bank Holidays/)).toBeInTheDocument()
    expect(within(presetSection).getByText(/Japan Public Holidays/)).toBeInTheDocument()
    expect(within(presetSection).getByText(/Singapore Public Holidays/)).toBeInTheDocument()
    expect(within(presetSection).getByText(/Moon Phases/)).toBeInTheDocument()
    expect(within(presetSection).getByText(/24 Solar Terms/)).toBeInTheDocument()

    const addButtons = within(presetSection).getAllByRole('button', { name: /^(Add|Subscribed)$/ })
    expect(addButtons[0]).toHaveAccessibleName('Subscribed')
    expect(addButtons[2]).toHaveAccessibleName('Subscribed')
    expect(addButtons.length).toBeGreaterThanOrEqual(8)
    expect(addButtons[0]).toBeDisabled()
    expect(addButtons[2]).toBeDisabled()
    addButtons.slice(0, 8).forEach((button, index) => {
      if (index === 0 || index === 2) return
      expect(button).not.toBeDisabled()
    })

    await user.click(addButtons[0])
    expect(scoped.getByText('China Public Holidays')).toBeInTheDocument()
    expect(within(presetSection).getAllByRole('button', { name: 'Subscribed' })[0]).toBeDisabled()
    const query = within(presetSection).getByRole('searchbox', { name: 'Search presets' })
    await user.type(query, 'Japan')
    expect(within(presetSection).queryByText(/China Public Holidays/)).not.toBeInTheDocument()
    await user.click(within(presetSection).getByRole('button', { name: 'Add' }))
    expect(within(presetSection).getByRole('button', { name: 'Subscribed' })).toBeDisabled()
    expect(scoped.getAllByText('Japan Public Holidays')).toHaveLength(1)
  })

  it('drag handle reorders unified list and persists order', async () => {
    const user = userEvent.setup()
    window.localStorage.setItem(
      'focusgo.calendar.subscriptions.v1',
      JSON.stringify([
        {
          id: 'custom-alpha',
          name: 'Alpha',
          sourceType: 'custom',
          provider: 'ics',
          color: '#0ea5e9',
          enabled: true,
          syncPermission: 'read',
          order: 0,
          url: 'https://example.com/a.ics',
        },
        {
          id: 'custom-beta',
          name: 'Beta',
          sourceType: 'custom',
          provider: 'ics',
          color: '#10b981',
          enabled: true,
          syncPermission: 'read',
          order: 1,
          url: 'https://example.com/b.ics',
        },
      ])
    )

    const view = renderCalendar()
    const scoped = within(view.container)

    expect(scoped.queryByRole('button', { name: 'Reorder Alpha' })).not.toBeInTheDocument()
    await user.click(scoped.getByRole('button', { name: 'Edit subscriptions' }))
    const alphaHandle = scoped.getByRole('button', { name: 'Reorder Alpha' })
    alphaHandle.focus()
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}')

    await waitFor(() => {
      const names = Array.from(view.container.querySelectorAll('.calendar-subscriptions__name')).map((item) =>
        item.textContent?.trim()
      )
      expect(names.slice(0, 2)).toEqual(['Beta', 'Alpha'])
    })

    const storedRaw = window.localStorage.getItem('focusgo.calendar.subscriptions.v1')
    expect(storedRaw).toBeTruthy()
    const stored = JSON.parse(storedRaw ?? '[]') as Array<{ id: string; order: number }>
    const alpha = stored.find((item) => item.id === 'custom-alpha')
    const beta = stored.find((item) => item.id === 'custom-beta')
    expect(beta?.order).toBeLessThan(alpha?.order ?? 0)
  })

  it('updates subscription color in unified list via preset swatches', async () => {
    const user = userEvent.setup()
    const view = renderCalendar()
    const scoped = within(view.container)

    const getRowDot = (name: string) => {
      const row = scoped.getByText(name).closest('.calendar-subscriptions__item')
      expect(row).not.toBeNull()
      return (row as HTMLElement).querySelector('.calendar-subscriptions__dot-trigger') as HTMLElement
    }

    await user.click(scoped.getByRole('button', { name: 'Open color picker for US Federal Holidays' }))
    const accountSwatch = await screen.findByRole('button', { name: 'Set US Federal Holidays color to #f59e0b' })
    await user.click(accountSwatch)

    await user.click(scoped.getByRole('button', { name: 'Add subscription' }))
    await user.click(screen.getByRole('button', { name: 'Custom subscription' }))
    await user.type(screen.getByLabelText('Name'), 'Team Public Calendar')
    await user.type(screen.getByLabelText('ICS URL'), 'https://example.com/team.ics')
    await user.click(screen.getByRole('button', { name: 'Add ICS subscription' }))

    await user.click(scoped.getByRole('button', { name: 'Open color picker for Team Public Calendar' }))
    const customSwatch = await screen.findByRole('button', { name: 'Set Team Public Calendar color to #10b981' })
    await user.click(customSwatch)

    expect(getRowDot('US Federal Holidays')).toHaveStyle({ background: '#f59e0b' })
    expect(getRowDot('Team Public Calendar')).toHaveStyle({ background: '#10b981' })
  }, 15000)

  it('uses eye visibility toggles in subscription rows', async () => {
    const user = userEvent.setup()
    const view = renderCalendar()
    const scoped = within(view.container)

    const toggle = scoped.getByRole('button', { name: 'Toggle visibility for China Public Holidays' })
    expect(toggle).toBeInTheDocument()

    await user.click(toggle)
    const row = scoped.getByText('China Public Holidays').closest('.calendar-subscriptions__item')
    expect(row).not.toBeNull()
    expect(row).toHaveClass('is-disabled')
  })

  it('keeps syncing status in the subscription content', () => {
    window.localStorage.setItem(
      'focusgo.calendar.subscriptions.v1',
      JSON.stringify([
        {
          id: 'custom-us-holidays',
          provider: 'ics',
          sourceType: 'custom',
          name: 'US Federal Holidays',
          description: '',
          color: '#2563eb',
          enabled: true,
          order: 1,
          url: 'https://example.com/us.ics',
          syncPermission: 'read',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ])
    )

    const view = renderCalendar()
    const row = within(view.container).getByText('US Federal Holidays').closest('.calendar-subscriptions__item')
    expect(row).not.toBeNull()

    const content = (row as HTMLElement).querySelector('.calendar-subscriptions__content')
    expect(content).not.toBeNull()
    expect(content?.querySelector('.calendar-subscriptions__name')?.textContent).toBe('US Federal Holidays')
    expect(content?.querySelector('.calendar-subscriptions__meta')).not.toBeNull()
  })

  it('ics add flow still works with guide and presets present', async () => {
    const user = userEvent.setup()
    const view = renderCalendar()
    const scoped = within(view.container)

    await user.click(scoped.getByRole('button', { name: 'Add subscription' }))
    await user.click(screen.getByRole('button', { name: 'Custom subscription' }))
    await user.type(screen.getByLabelText('Name'), 'Flow test calendar')
    await user.type(screen.getByLabelText('ICS URL'), 'https://example.com/flow.ics')
    await user.click(screen.getByRole('button', { name: 'Add ICS subscription' }))

    expect(scoped.getByText('Flow test calendar')).toBeInTheDocument()
  }, 15000)

  it('delete permanently removes subscription and no restore panel appears', async () => {
    const user = userEvent.setup()
    const view = renderCalendar()
    const scoped = within(view.container)
    const list = within(view.container.querySelector<HTMLElement>('.calendar-subscriptions')!)

    expect(list.queryByRole('button', { name: 'Remove China Public Holidays' })).not.toBeInTheDocument()
    await user.click(list.getByRole('button', { name: 'Edit subscriptions' }))
    await user.click(list.getByRole('button', { name: 'Remove China Public Holidays' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Remove' }))

    expect(scoped.queryByText('China Public Holidays')).not.toBeInTheDocument()
    expect(scoped.queryByText(/Manage deleted/i)).not.toBeInTheDocument()
    expect(scoped.queryByRole('button', { name: /Restore/i })).not.toBeInTheDocument()
  })

  it('opens a full day summary when a phone date count is tapped', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('max-width'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }))
    tasksDb = [createTask({ title: 'Tokyo station to Kyoto', dueDate: toDateKey(new Date()) })]
    const view = renderCalendar()
    const cell = view.container.querySelector('.calendar-month-grid__cell.is-today') as HTMLButtonElement
    await waitFor(() => expect(cell).toHaveAccessibleName(/Tokyo station to Kyoto/))
    expect(cell.querySelector('.calendar-day-count')).not.toBeNull()
    fireEvent.click(cell)
    expect(view.container.querySelector('.calendar-v2')).toHaveClass('is-right-open')
    const panel = view.container.querySelector('#calendar-day-panel') as HTMLElement
    expect(within(panel).getByText('Tokyo station to Kyoto')).toBeInTheDocument()
    fireEvent.click(within(panel).getByRole('button', { name: 'Next day' }))
    expect(cell).toHaveAttribute('aria-selected', 'false')
    expect(cell.querySelector('.calendar-grid-day')).toHaveAttribute('aria-pressed', 'false')
  })

  it('selected cell keeps stable visual class on click', async () => {
    const user = userEvent.setup()
    const view = renderCalendar()

    const monthGrid = view.container.querySelector('.calendar-month-grid')
    expect(monthGrid).not.toBeNull()
    const dateCells = monthGrid?.querySelectorAll<HTMLButtonElement>('.calendar-month-grid__cell') ?? []
    expect(dateCells.length).toBeGreaterThan(1)

    await user.click(dateCells[1])

    const selectedCells = monthGrid?.querySelectorAll('.calendar-month-grid__cell.is-selected') ?? []
    expect(selectedCells.length).toBe(1)
    expect(selectedCells[0]).toBe(dateCells[1])
  })

  it('date switch clears right-panel task input draft', async () => {
    const user = userEvent.setup()
    const view = renderCalendar()
    const input = within(view.container).getByRole('textbox', { name: 'New task title' })
    await user.type(input, 'draft text')
    expect(input).toHaveValue('draft text')

    const monthGrid = view.container.querySelector('.calendar-month-grid')
    const dateCells = monthGrid?.querySelectorAll<HTMLButtonElement>('.calendar-month-grid__cell') ?? []
    expect(dateCells.length).toBeGreaterThan(1)
    await user.click(dateCells[1])

    expect(input).toHaveValue('')
  })
})
