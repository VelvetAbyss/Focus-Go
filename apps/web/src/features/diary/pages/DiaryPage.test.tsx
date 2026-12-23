// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import type { DiaryEntry } from '../../../data/models/types'
import { toDateKey } from '../../../shared/utils/time'

const now = Date.now()
const todayKey = toDateKey()

const { diaryRepoMock, resetMock } = vi.hoisted(() => {
  const entries: DiaryEntry[] = []
  const mock = {
    list: vi.fn(async () => [...entries]),
    listByRange: vi.fn(async () => [...entries]),
    listActive: vi.fn(async () => [...entries]),
    add: vi.fn(async (data: Omit<DiaryEntry, 'id' | 'createdAt' | 'updatedAt'>) => {
      const entry: DiaryEntry = {
        id: `e-${Date.now()}`,
        createdAt: now,
        updatedAt: now,
        ...data,
        entryAt: data.entryAt ?? now,
        contentMd: data.contentMd,
        contentJson: null,
        tags: [],
      }
      entries.push(entry)
      return entry
    }),
    discardIfBlank: vi.fn(async () => null),
    update: vi.fn<(entry: DiaryEntry, guard?: DiaryEditGuard) => Promise<DiaryEntry>>(async entry => ({ ...entry, updatedAt: Date.now() })),
    softDeleteById: vi.fn(async () => null),
    getByDate: vi.fn(async () => undefined),
  }
  return { diaryRepoMock: mock, resetMock: () => { entries.length = 0; Object.values(mock).forEach((fn) => fn.mockClear()) } }
})

vi.mock('../../../data/repositories/diaryRepo', () => ({
  diaryRepo: { ...diaryRepoMock, replay: diaryRepoMock.update },
}))

vi.mock('../../../shared/i18n/useI18n', async () => {
  const { mockUseI18n } = await import('../../../shared/i18n/testMock')
  return { useI18n: mockUseI18n }
})

vi.mock('../../weather/weatherRuntime', () => ({
  getWeatherSnapshot: () => ({ status: 'loading', data: null }),
}))

// Stub TipTap editor
vi.mock('../components/DiaryEditor', () => ({
  default: ({ value, onChange }: { value: { contentMd: string }; onChange: (v: { contentMd: string; contentJson: null }) => void }) => (
    <textarea
      data-testid="diary-editor"
      value={value.contentMd}
      onChange={(e) => onChange({ contentMd: e.target.value, contentJson: null })}
    />
  ),
}))

import DiaryPage from './DiaryPage'
import { prepareAppUpdate } from '../../../shared/runtime/updateLifecycle'
import { unsavedDiaryEdits, type DiaryEditGuard } from '../unsavedDiaryEdits'

const renderPage = () =>
  render(
    <MemoryRouter>
      <DiaryPage />
    </MemoryRouter>
  )

describe('DiaryPage', () => {
  beforeEach(() => {
    resetMock()
    window.localStorage.clear()
  })

  afterEach(() => {
    cleanup()
  })

  it('keeps the recovery copy on failure and refreshes the timeline after a successful retry', async () => {
    const entry = await diaryRepoMock.add({
      dateKey: todayKey, entryAt: now, contentMd: 'Previous version', contentJson: null, tags: [],
      deletedAt: null, expiredAt: null, weatherSnapshot: null,
    })
    const key = 'focusgo.diary.unsavedEdit'
    localStorage.setItem(key, JSON.stringify({ id: entry.id, patch: { contentMd: 'Recovered entry' }, at: now + 1 }))
    diaryRepoMock.update.mockRejectedValueOnce(new Error('write failed'))
    const first = renderPage()
    expect(await screen.findByText('Previous version')).toBeVisible()
    expect(await screen.findByRole('alert')).toBeVisible()
    expect(localStorage.getItem(key)).toContain('Recovered entry')
    fireEvent.click(screen.getByText('Previous version'))
    expect(await screen.findByTestId('diary-editor')).toHaveValue('Recovered entry')
    first.unmount()
    diaryRepoMock.update.mockImplementationOnce(async (saved) => Object.assign(entry, saved))
    renderPage()
    expect(await screen.findByText('Recovered entry')).toBeVisible()
    expect(localStorage.getItem(key)).toBeNull()
  })

  it('saves a visible entry even if the all-entries read fails, keeping failed writes across switches', async () => {
    const entry = await diaryRepoMock.add({
      dateKey: todayKey, entryAt: now, contentMd: 'Original', contentJson: null, tags: [],
      deletedAt: null, expiredAt: null, weatherSnapshot: null,
    })
    diaryRepoMock.listActive.mockRejectedValueOnce(new Error('read failed'))
    diaryRepoMock.listByRange.mockResolvedValueOnce([entry, { ...entry, id: 'second', contentMd: 'Second' }])
    diaryRepoMock.update.mockRejectedValueOnce(new Error('write failed'))
    renderPage()
    fireEvent.click(await screen.findByText('Original'))
    fireEvent.change(await screen.findByTestId('diary-editor'), { target: { value: 'Still here' } })
    await waitFor(() => expect(unsavedDiaryEdits.list()[0]?.patch.contentMd).toBe('Still here'))
    fireEvent.click(screen.getByText('Second'))
    await waitFor(() => expect(screen.getByTestId('diary-editor')).toHaveValue('Second'))
    fireEvent.click(screen.getByText('Original'))
    await waitFor(() => expect(screen.getByTestId('diary-editor')).toHaveValue('Still here'))
    fireEvent.change(screen.getByTestId('diary-editor'), { target: { value: 'Saved now' } })
    await waitFor(() => expect(unsavedDiaryEdits.list()).toHaveLength(0))
    expect(diaryRepoMock.update).toHaveBeenCalledTimes(2)
  })

  it('serializes three edits against their immediate predecessor, even when the first save splits', async () => {
    const original = await diaryRepoMock.add({ contentMd: 'Seed', tags: [], dateKey: todayKey, entryAt: now })
    let release!: (value: DiaryEntry) => void
    diaryRepoMock.update.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    renderPage()
    fireEvent.click(await screen.findByText('Seed'))
    const editor = await screen.findByTestId('diary-editor')
    for (const value of ['One', 'Two', 'Three']) fireEvent.change(editor, { target: { value } })
    expect(diaryRepoMock.update).toHaveBeenCalledTimes(1)
    expect(unsavedDiaryEdits.list().map(e => e.patch.contentMd)).toEqual(['Three'])
    const ready = prepareAppUpdate()
    release({ ...original, id: 'copy', contentMd: 'One' })
    await ready
    await waitFor(() => expect(unsavedDiaryEdits.list()).toHaveLength(0))
    expect(diaryRepoMock.update.mock.calls.map(([row, guard]) =>
      [row.id, row.contentMd, guard?.base.contentMd])).toEqual([
      [original.id, 'One', 'Seed'], ['copy', 'Two', 'One'], ['copy', 'Three', 'Two'],
    ])
  })

  it('does not reuse a failed replay slot another editor is still writing to', async () => {
    const base = await diaryRepoMock.add({ contentMd: 'Seed', tags: [], dateKey: todayKey, entryAt: now })
    const guard = { base, owner: null, draftId: 'peer', copyId: 'diary-copy-1' }
    const edit = { id: base.id, at: now, patch: { contentMd: 'From peer', guard } }
    unsavedDiaryEdits.stash(edit)
    diaryRepoMock.update.mockRejectedValueOnce(new Error('device unavailable'))
    renderPage()
    fireEvent.click(await screen.findByText('Seed'))
    const editor = await screen.findByTestId('diary-editor')
    expect(editor).toHaveValue('From peer')
    const newer = { ...edit, at: now + 1, patch: {
      contentMd: 'Newer in peer', guard: { ...guard, copyId: 'diary-copy-2' },
    } }
    unsavedDiaryEdits.stash(newer)
    fireEvent.change(editor, { target: { value: 'My own edit' } })
    await waitFor(() => expect(unsavedDiaryEdits.list()).toEqual([newer]))
  })

  it('renders the stats panel', async () => {
    renderPage()
    await waitFor(() => {
      expect(screen.getByText('Streak')).toBeInTheDocument()
      expect(screen.getByText('Entries')).toBeInTheDocument()
      expect(screen.queryByText('Weekly Words')).not.toBeInTheDocument()
    })
  })

  it('does not create an entry for today while an older link is still loading', async () => {
    let finish!: (rows: DiaryEntry[]) => void
    diaryRepoMock.listActive.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    window.history.replaceState(null, '', '/diary?entry=older')
    try {
      render(<MemoryRouter initialEntries={['/diary?entry=older']}><DiaryPage /></MemoryRouter>)
      const buttons = screen.getAllByRole('button', { name: /New entry/i })
      for (const button of buttons) expect(button).toBeDisabled()
      const [add] = buttons
      const older = await diaryRepoMock.add({ dateKey: '2024-02-29', entryAt: now, tags: [], contentMd: 'Leap day' })
      older.id = 'older'
      finish([older])
      await screen.findByTestId('diary-editor')
      expect(add).toBeEnabled()
      fireEvent.click(add)
      await waitFor(() => expect(diaryRepoMock.add).toHaveBeenCalledTimes(2))
      expect(diaryRepoMock.add.mock.calls[1][0].dateKey).toBe('2024-02-29')
    } finally {
      window.history.replaceState(null, '', '/')
    }
  })

  it('counts only entries from the current week in the header', async () => {
    await diaryRepoMock.add({ contentMd: 'Today', tags: [], dateKey: todayKey, entryAt: now })
    const nextWeek = new Date(now)
    nextWeek.setDate(nextWeek.getDate() + 7)
    await diaryRepoMock.add({ contentMd: 'Next week', tags: [], dateKey: toDateKey(nextWeek), entryAt: now })
    renderPage()
    await waitFor(() => expect(screen.getByText('This week').parentElement).toHaveTextContent('This week1'))
  })

  it('renders the day / week / month view switcher as tabs', async () => {
    renderPage()
    expect(screen.getByRole('tab', { name: /Day/i })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: /Week/i })).toHaveAttribute('aria-selected', 'false')
    expect(screen.getByRole('tab', { name: /Month/i })).toBeInTheDocument()
  })

  it('shows empty state when no entries', async () => {
    renderPage()
    await waitFor(() => {
      expect(screen.getByText(/No entries for this period/i)).toBeInTheDocument()
    })
  })

  it('shows date label including Today', async () => {
    renderPage()
    expect(screen.getByText('Today')).toBeInTheDocument()
  })

  it('shows table contents and image captions without counting markup or image bytes', async () => {
    const contentMd = '今天\n\n<table style="min-width: 50px;"><tbody><tr><td><p>湖</p></td></tr></tbody></table>\n\n'
      + '![](data:image/png;base64,' + 'A'.repeat(9000) + ')\n\n_蓝天_'
    await diaryRepoMock.add({ contentMd, tags: [], dateKey: todayKey, entryAt: now })
    renderPage()
    await waitFor(() => expect(document.querySelector('.diary-page__timeline-preview')).toHaveTextContent('今天 湖 蓝天'))
    expect(document.querySelector('.diary-page__timeline-preview')).not.toHaveTextContent(/base64|table|_蓝天_/)
    expect(document.querySelector('.diary-page__timeline-node + *')).toHaveTextContent('5 w')
  })

  it('hides stale edit and delete targets across a failed period read and a successful retry', async () => {
    const today = await diaryRepoMock.add({ dateKey: todayKey, entryAt: now, contentMd: 'On the platform', tags: [] })
    const d = new Date(now)
    d.setDate(d.getDate() - 1)
    const yesterday = { ...today, id: 'yesterday', dateKey: toDateKey(d), contentMd: 'At the station' }
    let rejectRead!: (error: Error) => void
    diaryRepoMock.listByRange.mockResolvedValueOnce([today])
      .mockImplementationOnce(() => new Promise<DiaryEntry[]>((_, reject) => { rejectRead = reject }))
      .mockResolvedValueOnce([yesterday])
    renderPage()
    await screen.findByText('On the platform')
    fireEvent.click(screen.getByRole('button', { name: 'Previous period' }))
    expect(screen.queryByText('On the platform')).toBeNull()
    expect(document.querySelector('.diary-page__entry-card')).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent('Loading entries')
    rejectRead(new Error('Read unavailable'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load entries')
    expect(screen.queryByText('On the platform')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    fireEvent.click(await screen.findByText('At the station'))
    expect(await screen.findByTestId('diary-editor')).toHaveValue('At the station')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(diaryRepoMock.softDeleteById).not.toHaveBeenCalled()
  })

  it('does not pass a single day off as a week while retrying a failed read', async () => {
    const today = await diaryRepoMock.add({ dateKey: todayKey, entryAt: now, contentMd: 'One day only', tags: [] })
    let finishRead!: (entries: DiaryEntry[]) => void
    diaryRepoMock.listByRange.mockResolvedValueOnce([today])
      .mockRejectedValueOnce(new Error('Week read failed'))
      .mockImplementationOnce(() => new Promise<DiaryEntry[]>(resolve => { finishRead = resolve }))
    renderPage()
    await screen.findByText('One day only')
    fireEvent.click(screen.getByRole('tab', { name: 'Week' }))
    await screen.findByRole('alert')
    expect(screen.queryByText('One day only')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(screen.getByRole('status')).toHaveTextContent('Loading entries')
    expect(screen.queryByText('One day only')).toBeNull()
    finishRead([today])
    expect(await screen.findByText('One day only')).toBeVisible()
  })

  it('keeps backdated entries under one heading per day, newest day and time first', async () => {
    const month = todayKey.slice(0, 7)
    const first = await diaryRepoMock.add({ dateKey: month + '-01', entryAt: now, contentMd: 'First morning', tags: [] })
    const second = { ...first, id: 'second', dateKey: month + '-02', entryAt: now + 1, contentMd: 'Second day' }
    const backfill = { ...first, id: 'backfill', entryAt: now + 2, contentMd: 'First evening' }
    diaryRepoMock.listByRange.mockResolvedValueOnce([]).mockResolvedValueOnce([first, second, backfill])
    const { container } = renderPage()
    await screen.findByText(/No entries/i)
    fireEvent.click(screen.getByRole('tab', { name: 'Month' }))
    await screen.findByText('First evening')
    expect(container.querySelectorAll('.diary-period-day')).toHaveLength(2)
    expect(Array.from(container.querySelectorAll('.diary-page__timeline-preview'), el => el.textContent))
      .toEqual(['Second day', 'First evening', 'First morning'])
  })

  it('clears a failed day when switching away and back before the week loads', async () => {
    let finishRead!: (entries: DiaryEntry[]) => void
    let finishWeek!: (entries: DiaryEntry[]) => void
    diaryRepoMock.listByRange.mockRejectedValueOnce(new Error('Day unavailable'))
      .mockImplementationOnce(() => new Promise<DiaryEntry[]>(resolve => { finishWeek = resolve }))
      .mockImplementationOnce(() => new Promise<DiaryEntry[]>(resolve => { finishRead = resolve }))
    renderPage()
    await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('tab', { name: 'Week' }))
    fireEvent.click(screen.getByRole('tab', { name: 'Day' }))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent('Loading entries')
    finishWeek([])
    finishRead([])
    await screen.findByText(/No entries/i)
  })

  it('keeps the new period selected if creating a blank daily entry finishes late', async () => {
    let finish!: () => void
    diaryRepoMock.add.mockImplementationOnce(data => new Promise<DiaryEntry>(resolve => {
      finish = () => resolve({ ...data, id: 'late', createdAt: now, updatedAt: now })
    }))
    renderPage()
    await screen.findByText(/No entries/i)
    fireEvent.click(screen.getByRole('button', { name: /New entry/i }))
    await waitFor(() => expect(diaryRepoMock.add).toHaveBeenCalledOnce())
    const week = screen.getByRole('tab', { name: 'Week' })
    fireEvent.click(week)
    finish()
    await waitFor(() => expect(diaryRepoMock.discardIfBlank).toHaveBeenCalledOnce())
    expect(diaryRepoMock.discardIfBlank.mock.calls[0]).toContain('late')
    expect(week).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByTestId('diary-editor')).toBeNull()
  })

  it('ignores a late read failure after navigating back to the current day', async () => {
    const today = await diaryRepoMock.add({ dateKey: todayKey, entryAt: now, contentMd: 'Train tickets', tags: [] })
    let rejectRead!: (error: Error) => void
    diaryRepoMock.listByRange.mockResolvedValueOnce([today])
      .mockImplementationOnce(() => new Promise<DiaryEntry[]>((_, reject) => { rejectRead = reject }))
    renderPage()
    await screen.findByText('Train tickets')
    fireEvent.click(screen.getByRole('button', { name: 'Previous period' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next period' }))
    rejectRead(new Error('Late read'))
    await screen.findByText('Train tickets')
    await waitFor(() => expect(diaryRepoMock.listByRange).toHaveBeenCalledTimes(3))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('shows entries in timeline after loading', async () => {
    diaryRepoMock.listByRange.mockResolvedValueOnce([
      {
        id: 'e1',
        dateKey: todayKey,
        entryAt: now,
        contentMd: 'Hello world',
        contentJson: null,
        tags: [],
        deletedAt: null,
        expiredAt: null,
        createdAt: now,
        updatedAt: now,
        weatherSnapshot: null,
      },
    ])
    renderPage()
    await waitFor(() => {
      expect(screen.getByText(/Hello world/i)).toBeInTheDocument()
    })
  })

  it('creates a new entry on clicking New entry', async () => {
    const { getByRole } = renderPage()
    await waitFor(() => screen.getByText(/No entries/i))

    const newBtn = getByRole('button', { name: /New entry/i })
    newBtn.click()

    await waitFor(() => {
      expect(diaryRepoMock.add).toHaveBeenCalledTimes(1)
    })
    const call = diaryRepoMock.add.mock.calls[0][0] as { dateKey: string; entryAt: number }
    expect(call.dateKey).toBe(todayKey)
    expect(typeof call.entryAt).toBe('number')
  })

  it('keeps fixed layout slot for word count', async () => {
    diaryRepoMock.listByRange.mockResolvedValueOnce([
      {
        id: 'e1',
        dateKey: todayKey,
        entryAt: now,
        contentMd: 'Hello world',
        contentJson: null,
        tags: [],
        deletedAt: null,
        expiredAt: null,
        createdAt: now,
        updatedAt: now,
        weatherSnapshot: null,
      },
    ])
    const { container } = renderPage()

    await waitFor(() => {
      expect(screen.getByText(/Hello world/i)).toBeInTheDocument()
    })

    screen.getByText(/Hello world/i).click()

    await waitFor(() => {
      expect(container.querySelector('.diary-page__word-count')).toBeInTheDocument()
    })
  })
})
