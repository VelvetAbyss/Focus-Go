// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createUnsavedEditJournal } from '../../../shared/utils/unsavedEdit'
import { prepareAppUpdate } from '../../../shared/runtime/updateLifecycle'
import { unsavedNoteEdits } from '../../notes/model/unsavedNoteEdits'
import TaskNotesPanel from './TaskNotesPanel'

const { listByTask, createForTask, update, push } = vi.hoisted(() => ({
  listByTask: vi.fn(), createForTask: vi.fn(), update: vi.fn(), push: vi.fn(),
}))
vi.mock('../../../shared/ui/AppNumber', () => ({
  AppNumber: ({ value }: { value: number }) => <span>{value}</span>,
}))
vi.mock('../../../data/repositories/taskNoteLinksRepo', () => ({ taskNoteLinksRepo: { listByTask, createForTask } }))
vi.mock('../../../data/repositories/notesRepo', () => ({ notesRepo: { update } }))
vi.mock('../../../shared/ui/toast/toast', () => ({ useToast: () => ({ push }) }))
vi.mock('../../../shared/i18n/useI18n', () => ({ useI18n: () => ({ t: (key: string) => key, language: 'en' }) }))

const note = { id: 'n', title: 'Linked note', contentMd: 'Original', updatedAt: 10 }
const open = () => render(<TaskNotesPanel taskId="task" taskTitle="Project" />)

describe('task note recovery', () => {
  beforeEach(() => {
    listByTask.mockReset().mockResolvedValue([{ note, link: { id: 'task:n' } }])
    createForTask.mockReset()
    update.mockReset()
    push.mockReset()
    sessionStorage.clear()
    localStorage.clear()
  })
  afterEach(cleanup)

  it('shows a single creation in progress and unlocks on failure for retry', async () => {
    let fail!: (reason: Error) => void
    createForTask.mockReturnValueOnce(new Promise((_, reject) => { fail = reject }))
      .mockResolvedValueOnce({ link: { id: 'task:next' }, note: { ...note, id: 'next', title: 'New note' } })
    open()
    await screen.findByText(note.title)
    const create = screen.getByRole('button', { name: 'tasks.notes.createNote' })
    fireEvent.click(create)
    fireEvent.click(create)
    expect(create).toBeDisabled()
    expect(create).toHaveAttribute('aria-busy', 'true')
    await waitFor(() => expect(createForTask).toHaveBeenCalledTimes(1))
    await act(async () => { fail(new Error('Write failed')) })
    expect(push).toHaveBeenCalledWith(expect.objectContaining({ variant: 'error' }))
    expect(create).toBeEnabled()
    fireEvent.click(create)
    expect(await screen.findByDisplayValue('New note')).toBeVisible()
    expect(create).toHaveAttribute('aria-busy', 'false')
    expect(createForTask).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('button', { name: 'tasks.notes.viewFocus' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('retries a failed list read without reporting a save failure', async () => {
    listByTask.mockRejectedValueOnce(new Error('Read failed'))
    open()
    expect(await screen.findByRole('alert')).toHaveTextContent('tasks.flow.loadFailed')
    fireEvent.click(screen.getByText('error.retry'))
    expect(await screen.findByText(note.title)).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(update).not.toHaveBeenCalled()
  })

  it.each(['stack', 'cards'])('keeps the draft preview in %s after a sync refresh', async mode => {
    listByTask.mockResolvedValue([{ note: { ...note, excerpt: 'Earlier excerpt', wordCount: 22 }, link: { id: 'task:n' } }])
    update.mockRejectedValue(new Error('Write failed'))
    open()
    fireEvent.click(await screen.findByText('Linked note'))
    fireEvent.change(screen.getByDisplayValue('Original'), { target: { value: 'Edited text' } })
    await act(async () => { await expect(prepareAppUpdate()).rejects.toThrow() })
    await act(async () => { window.dispatchEvent(new CustomEvent('focusgo:sync-data-updated', { detail: { topic: 'notes' } })) })
    expect(listByTask).toHaveBeenCalledTimes(2)
    if (mode === 'stack') fireEvent.click(screen.getByText('Linked note'))
    else fireEvent.click(screen.getByRole('button', { name: 'tasks.notes.viewCards' }))
    expect(screen.getByText('Edited text')).toBeVisible()
    expect(screen.queryByText('Earlier excerpt')).not.toBeInTheDocument()
    expect(screen.queryByText(/22w/)).not.toBeInTheDocument()
    update.mockResolvedValue({ ...note, contentMd: 'Edited text' })
    await act(async () => { await prepareAppUpdate() })
  })

  it.each([true, false])('keeps focus through a slow retry without stealing it back (stay: %s)', async stay => {
    sessionStorage.setItem('task_notes_view_v1', 'focus')
    let finish!: (result: typeof note) => void
    update.mockRejectedValueOnce(new Error('Write failed'))
      .mockReturnValueOnce(new Promise<typeof note>(resolve => { finish = resolve }))
    open()
    const editor = await screen.findByDisplayValue('Original')
    fireEvent.change(editor, { target: { value: 'Edited text' } })
    await act(async () => { await expect(prepareAppUpdate()).rejects.toThrow() })
    const retry = screen.getByText('error.retry')
    retry.focus()
    fireEvent.click(retry)
    expect(retry).toHaveFocus()
    expect(retry).toHaveAttribute('aria-busy', 'true')
    fireEvent.click(retry)
    const next = screen.getByRole('button', { name: 'tasks.notes.viewStack' })
    if (!stay) next.focus()
    await act(async () => finish({ ...note, contentMd: 'Edited text' }))
    expect(update).toHaveBeenCalledTimes(2)
    expect(stay ? editor : next).toHaveFocus()
  })

  it('keeps a compact recovery draft when there is no space for both rich documents', () => {
    const storage = Storage.prototype.setItem
    const quota = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      if (value.includes('large source image')) throw new DOMException('Full', 'QuotaExceededError')
      return storage.call(this, key, value)
    })
    try {
      const edit = { id: note.id, at: 12, patch: {
        title: 'Edited', contentMd: 'Edited', contentJson: { type: 'doc' },
        linkedBase: { title: 'Before', contentMd: 'large source image', draftId: 'active', copyId: 'new' },
      } }
      expect(unsavedNoteEdits.stash(edit)).toBe(true)
      const [saved] = unsavedNoteEdits.list()
      expect(saved.patch).toMatchObject({
        contentMd: 'Edited', contentJson: edit.patch.contentJson, linkedBase: { unverified: true, copyId: 'new' },
      })
      expect(edit.patch.linkedBase.contentMd).toBe('large source image')
      unsavedNoteEdits.acknowledge(edit)
      expect(unsavedNoteEdits.list()).toEqual([])
    } finally {
      quota.mockRestore()
    }
  })

  it('cannot clear another revision that happened in the same millisecond', () => {
    const base = { title: 'Project', contentMd: 'Seed', draftId: 'active', copyId: 'first' }
    const edit = { id: note.id, at: 12, patch: { contentMd: 'First', linkedBase: base } }
    const next = { ...edit, patch: { contentMd: 'Second', linkedBase: { ...base, copyId: 'second' } } }
    unsavedNoteEdits.stash(edit)
    unsavedNoteEdits.stash(next)
    unsavedNoteEdits.acknowledge(edit)
    expect(unsavedNoteEdits.list()).toEqual([next])
  })

  it('keeps a new draft when an older tab rewrites the legacy journal', () => {
    const edit = { id: note.id, at: 20, patch: { contentMd: 'Unsent', linkedBase: {
      title: note.title, contentMd: note.contentMd, copyId: 'v1', draftId: 'session-a',
    } } }
    unsavedNoteEdits.stash(edit)
    const old = createUnsavedEditJournal('focusgo.notes.unsavedEdit')
    old.stash({ id: 'other', at: 21, patch: { title: 'Other' } })
    old.clear('other', 21)
    expect(unsavedNoteEdits.list()).toEqual([edit])
  })

  it('forks a replayed draft before typing so the first tab can keep editing', async () => {
    const base = { title: note.title, contentMd: note.contentMd, copyId: 'v1', draftId: 'session-a' }
    const first = { id: note.id, at: 20, patch: { contentMd: 'Unsent', linkedBase: base } }
    unsavedNoteEdits.stash(first)
    update.mockRejectedValueOnce(new Error('Failed')).mockResolvedValue({ ...note, title: 'New name' })
    open()
    expect(await screen.findByRole('alert')).toHaveTextContent('notes.saveFailed')
    const next = { id: note.id, at: 21, patch: { contentMd: 'Still writing', linkedBase: { ...base, copyId: 'v2' } } }
    unsavedNoteEdits.stash(next)
    fireEvent.click(screen.getByText(note.title))
    fireEvent.change(screen.getByDisplayValue(note.title), { target: { value: 'New name' } })
    await act(async () => { await prepareAppUpdate() })
    expect(update).toHaveBeenCalledTimes(2)
    expect(unsavedNoteEdits.list()).toEqual([next])
  })

  it('keeps an unseen failed edit when an already open task changes the title at the same time', async () => {
    open()
    fireEvent.click(await screen.findByText(note.title))
    const previous = { id: note.id, patch: { contentMd: 'Unsent', linkedBase: {
      title: note.title, contentMd: note.contentMd, copyId: 'other-editor', draftId: 'other-editor',
    } }, at: Date.now() }
    unsavedNoteEdits.stash(previous)
    update.mockResolvedValue({ ...note, title: 'Renamed' })
    fireEvent.change(screen.getByDisplayValue(note.title), { target: { value: 'Renamed' } })
    await act(async () => { await prepareAppUpdate() })
    expect(update).toHaveBeenCalledOnce()
    expect(unsavedNoteEdits.list()).toEqual([previous])
  })

  it('does not roll back a peer rename when typing during rich draft recovery', async () => {
    const old = { title: 'Old title', contentMd: 'Draft', editorMode: 'document' as const,
      linkedBase: { title: 'Old title', contentMd: 'Original', copyId: 'saved' } }
    unsavedNoteEdits.stash({ id: note.id, patch: old, at: 11 })
    let resolve!: (value: typeof note) => void
    update.mockReturnValueOnce(new Promise<typeof note>(done => { resolve = done }))
      .mockResolvedValueOnce({ ...note, contentMd: 'Draft plus' })
    open()
    fireEvent.click(await screen.findByText('Old title'))
    fireEvent.change(screen.getByDisplayValue('Draft'), { target: { value: 'Draft plus' } })
    await act(async () => {
      resolve({ ...note, contentMd: 'Draft' })
      await prepareAppUpdate()
    })
    expect(update.mock.calls[1][1]).not.toHaveProperty('title')
    expect(unsavedNoteEdits.list()).toEqual([])
  })

  it('keeps the title but drops stale rich text when editing a failed recovery', async () => {
    const patch = { title: 'Draft', contentMd: 'Alpha', excerpt: 'Alpha', contentJson: { type: 'doc' }, crdtState: 'old', wordCount: 5 }
    unsavedNoteEdits.stash({ id: note.id, at: 11, patch })
    update.mockRejectedValueOnce(new Error('Storage full')).mockResolvedValue({ ...note, contentMd: 'Beta' })
    open()
    expect(await screen.findByRole('alert')).toHaveTextContent('notes.saveFailed')
    expect(update).toHaveBeenCalledWith(note.id, {
      ...patch, linkedBase: expect.objectContaining({ unverified: true, copyId: 'recovered-n-11' }),
    })
    fireEvent.click(screen.getByText('Draft'))
    fireEvent.change(screen.getByDisplayValue('Alpha'), { target: { value: 'Beta' } })
    await act(async () => { await prepareAppUpdate() })
    expect(update).toHaveBeenLastCalledWith(note.id, { title: 'Draft', contentMd: 'Beta', linkedBase: expect.objectContaining({ unverified: true }) })
    expect(unsavedNoteEdits.list()).toEqual([])
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('retains newer input after a slow ACK and failed second write, then replays on reopen', async () => {
    let release!: (saved: typeof note) => void
    const first = new Promise<typeof note>(resolve => { release = resolve })
    update.mockReturnValueOnce(first).mockRejectedValue(new Error('Write failed'))
    const view = open()
    fireEvent.click(await screen.findByText(note.title))
    fireEvent.change(screen.getByDisplayValue('Original'), { target: { value: 'First' } })
    const saving = prepareAppUpdate()
    fireEvent.change(screen.getByDisplayValue('First'), { target: { value: 'Second' } })
    const saved = { ...note, contentMd: 'First', updatedAt: Date.now() + 1000 }
    await act(async () => {
      release(saved)
      await expect(saving).rejects.toThrow('Task note save failed')
    })
    const [entry] = unsavedNoteEdits.list()
    expect(entry.at).toBeGreaterThan(saved.updatedAt)
    expect(entry.patch.contentMd).toBe('Second')
    await act(async () => { view.unmount() })
    listByTask.mockResolvedValue([{ note: saved, link: { id: 'task:n' } }])
    update.mockResolvedValue({ ...saved, contentMd: 'Second' })
    open()
    await waitFor(() => expect(unsavedNoteEdits.list()).toEqual([]))
    expect(update).toHaveBeenLastCalledWith(note.id, { contentMd: 'Second', linkedBase: expect.objectContaining({ contentMd: 'First' }) })
    expect(await screen.findByText('Second')).toBeVisible()
  })

  it('does not treat an unseen remote body as the base of a queued edit during a title save', async () => {
    let release!: (saved: typeof note) => void
    update.mockReturnValueOnce(new Promise<typeof note>(resolve => { release = resolve }))
      .mockResolvedValue({ ...note, id: 'recovered', contentMd: 'Local' })
    open()
    fireEvent.click(await screen.findByText(note.title))
    fireEvent.change(screen.getByDisplayValue(note.title), { target: { value: 'Rename' } })
    const saving = prepareAppUpdate()
    fireEvent.change(screen.getByDisplayValue('Original'), { target: { value: 'Local' } })
    const [newer] = unsavedNoteEdits.list()
    expect(newer.patch.linkedBase?.copyId).not.toEqual(update.mock.calls[0][1].linkedBase.copyId)
    await act(async () => {
      release({ ...note, title: 'Rename', contentMd: 'From another device' })
      await saving
    })
    expect(update.mock.calls[1][1].linkedBase).toMatchObject({ title: 'Rename', contentMd: 'Original' })
    expect(await screen.findByText('tasks.notes.savedCopy')).toBeVisible()
    expect(push).not.toHaveBeenCalled()
    cleanup()
    expect(push).toHaveBeenCalledOnce()
  })

  it('announces a saved copy if the drawer closed before the write finished', async () => {
    update.mockResolvedValue({ ...note, id: 'recovered', contentMd: 'Local' })
    const view = open()
    fireEvent.click(await screen.findByText(note.title))
    fireEvent.change(screen.getByDisplayValue('Original'), { target: { value: 'Local' } })
    view.unmount()
    await waitFor(() => expect(push).toHaveBeenCalledOnce())
    expect(push).toHaveBeenCalledWith(expect.objectContaining({ message: 'tasks.notes.savedCopy' }))
  })
})
