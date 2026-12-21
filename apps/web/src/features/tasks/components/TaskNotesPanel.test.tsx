// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { prepareAppUpdate } from '../../../shared/runtime/updateLifecycle'
import { unsavedNoteEdits } from '../../notes/model/unsavedNoteEdits'
import TaskNotesPanel from './TaskNotesPanel'

const { listByTask, update, push } = vi.hoisted(() => ({ listByTask: vi.fn(), update: vi.fn(), push: vi.fn() }))
vi.mock('../../../data/repositories/taskNoteLinksRepo', () => ({ taskNoteLinksRepo: { listByTask } }))
vi.mock('../../../data/repositories/notesRepo', () => ({ notesRepo: { update } }))
vi.mock('../../../shared/ui/toast/toast', () => ({ useToast: () => ({ push }) }))
vi.mock('../../../shared/i18n/useI18n', () => ({ useI18n: () => ({ t: (key: string) => key, language: 'en' }) }))

const note = { id: 'n', title: 'Linked note', contentMd: 'Original', updatedAt: 10 }
const open = () => render(<TaskNotesPanel taskId="task" taskTitle="Project" />)

describe('task note recovery', () => {
  beforeEach(() => {
    listByTask.mockReset().mockResolvedValue([{ note, link: { id: 'task:n' } }])
    update.mockReset()
    push.mockReset()
    sessionStorage.clear()
    localStorage.clear()
  })
  afterEach(cleanup)

  it('retries a failed list read without reporting a save failure', async () => {
    listByTask.mockRejectedValueOnce(new Error('Read failed'))
    open()
    expect(await screen.findByRole('alert')).toHaveTextContent('tasks.flow.loadFailed')
    fireEvent.click(screen.getByText('error.retry'))
    expect(await screen.findByText(note.title)).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(update).not.toHaveBeenCalled()
  })

  it('keeps the title but drops stale rich text when editing a failed recovery', async () => {
    const patch = { title: 'Draft', contentMd: 'Alpha', excerpt: 'Alpha', contentJson: { type: 'doc' }, crdtState: 'old', wordCount: 5 }
    unsavedNoteEdits.stash({ id: note.id, at: 11, patch })
    update.mockRejectedValueOnce(new Error('Storage full')).mockResolvedValue({ ...note, contentMd: 'Beta' })
    open()
    expect(await screen.findByRole('alert')).toHaveTextContent('notes.saveFailed')
    expect(update).toHaveBeenCalledWith(note.id, patch)
    fireEvent.click(screen.getByText('Draft'))
    fireEvent.change(screen.getByDisplayValue('Alpha'), { target: { value: 'Beta' } })
    await act(async () => { await prepareAppUpdate() })
    expect(update).toHaveBeenLastCalledWith(note.id, { title: 'Draft', contentMd: 'Beta', linkedBase: expect.any(Object) })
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
