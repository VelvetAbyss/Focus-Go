// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createBrowserStorageAdapter, createTableDatabaseAdapter, exportLocalBackup, importLocalBackup } from '../../../shared/backup/localBackup'
import { PendingNoteEditsError, unsavedNoteEdits } from './unsavedNoteEdits'

const key = 'focusgo.notes.unsavedEdit'
const storage = createBrowserStorageAdapter(localStorage)
const options = {
  db: { exportTables: async () => ({ notes: [] }), replaceTables: vi.fn() },
  storage, tableNames: ['notes'], dbName: 'test', dbVersion: 49,
}
afterEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
})

describe('note recovery during restore', () => {
  it.each([false, true])('keeps the source of edits made after preview (continuation: %s)', async continued => {
    const backup = await exportLocalBackup(options)
    const db = { ...options.db, exportTables: async () => ({ notes: [{ id: 'original' }] }) }
    const edit = {
      id: continued ? 'parent' : 'original', at: 2,
      patch: {
        contentMd: 'unsaved',
        linkedBase: continued ? { title: 'A', contentMd: 'A', draftId: 'typing', targetCopyId: 'original', copyId: 'copy' } : undefined,
      },
    }
    expect(unsavedNoteEdits.stash(edit)).toBe(true)
    await expect(importLocalBackup(backup, { ...options, db })).rejects.toThrow(PendingNoteEditsError)
    expect(db.replaceTables).not.toHaveBeenCalled()
    expect(unsavedNoteEdits.list()).toEqual([edit])
    unsavedNoteEdits.acknowledge(edit)
    await importLocalBackup(backup, { ...options, db })
    expect(db.replaceTables).toHaveBeenCalledWith({ notes: [] })
  })

  it('does not read an archived owner’s notes from a signed-out browser', async () => {
    localStorage.setItem('focusgo:local-account-owner', 'previous')
    const table = vi.fn()
    const adapter = createTableDatabaseAdapter({ table }, ['notes'])
    await expect(adapter.exportTables(['notes'])).rejects.toThrow('Account changed during backup')
    expect(table).not.toHaveBeenCalled()
  })

  it('does not attach an orphan to a different restored note with the same id', async () => {
    localStorage.setItem(key, JSON.stringify({ id: 'same', at: 1, patch: { contentMd: 'orphan' } }))
    await importLocalBackup({
      format: 'focus-go-local-backup', schemaVersion: 1, createdAt: 2,
      db: { name: 'test', version: 1, tables: { notes: [{ id: 'same' }] } }, localStorage: {},
    }, options)
    expect(unsavedNoteEdits.list()).toEqual([])
    expect(localStorage.getItem(key)).toContain('orphan')
  })

  it('keeps orphan and late journals without blocking an unrelated legacy restore', async () => {
    const late = key + ':typing'
    const draft = JSON.stringify({ id: 'gone', at: 1, patch: { contentMd: 'orphan' } })
    localStorage.setItem(key, draft)
    await importLocalBackup({
      format: 'focus-go-local-backup', schemaVersion: 1, createdAt: 2,
      db: { name: 'test', version: 1, tables: { notes: [{ id: 'another' }] } },
      localStorage: { [key]: 'old', [late]: 'older' },
    }, {
      ...options, storage: {
        readAll: storage.readAll,
        replaceAll(entries) {
          localStorage.setItem(late, 'newest')
          storage.replaceAll(entries)
        },
      },
    })
    expect(options.db.replaceTables).toHaveBeenCalledWith({ notes: [{ id: 'another' }] })
    expect(localStorage.getItem(key)).toBe(draft)
    expect(localStorage.getItem(late)).toBe('newest')
  })
})
