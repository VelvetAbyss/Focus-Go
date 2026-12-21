// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LOCAL_ACCOUNT_OWNER_KEY } from '../../config/accountOwnership'
import { createBrowserStorageAdapter, exportLocalBackup, importLocalBackup } from '../../shared/backup/localBackup'
import { unsavedDiaryEdits } from './unsavedDiaryEdits'

const base = { id: 'entry', contentMd: 'Original', tags: [], entryAt: 123, createdAt: 123, updatedAt: 124, dateKey: '2026-12-21' }
const edit = (draftId: string, owner = 'a') => ({
  id: base.id, at: 125,
  patch: { contentMd: 'Local ' + draftId, guard: { owner, draftId, base, copyId: 'diary-copy-' + draftId } },
})
const db = { exportTables: async () => ({ diary_entries: [] }), replaceTables: async () => undefined }
const storage = createBrowserStorageAdapter(localStorage)
const options = { db, storage, tableNames: ['diary_entries'], dbName: 'test', dbVersion: 17 }
const key = 'focusgo.diary.unsavedEdit'
afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('diary recovery journals', () => {
  it('only transfers this owner’s drafts and keeps the latest existing slot during a restore', async () => {
    localStorage.setItem(LOCAL_ACCOUNT_OWNER_KEY, 'a')
    const a = edit('one')
    const b = edit('two', 'b')
    unsavedDiaryEdits.stash(a)
    unsavedDiaryEdits.stash(b)
    expect(unsavedDiaryEdits.list()).toEqual([a])
    const backup = await exportLocalBackup(options)
    expect(Object.keys(backup.localStorage)).toEqual([key + ':one'])
    const newer = { ...a, at: 126, patch: { ...a.patch, contentMd: 'Newer' } }
    unsavedDiaryEdits.stash(newer)
    await importLocalBackup(backup, options)
    expect(unsavedDiaryEdits.list()).toEqual([newer])
    unsavedDiaryEdits.acknowledge(a)
    expect(unsavedDiaryEdits.list()).toEqual([newer])
    unsavedDiaryEdits.acknowledge(newer)
    localStorage.setItem(LOCAL_ACCOUNT_OWNER_KEY, 'b')
    await importLocalBackup(backup, options)
    expect(unsavedDiaryEdits.list(true)).toEqual([b])
  })

  it('retains an unmatched legacy draft without attaching it to an imported row', async () => {
    localStorage.setItem(key, JSON.stringify({ id: base.id, at: 124, patch: { contentMd: 'Old draft' } }))
    const backup = await exportLocalBackup(options)
    expect(backup.localStorage).toEqual({})
    backup.manifest.db.tables.diary_entries = [base]
    await importLocalBackup(backup, options)
    expect(localStorage.getItem(key)).toContain('Old draft')
    expect(unsavedDiaryEdits.list()).toEqual([])
  })

  it('leaves the original account and drafts intact when restoring settings runs out of space', () => {
    localStorage.setItem(LOCAL_ACCOUNT_OWNER_KEY, 'a')
    const a = edit('one')
    unsavedDiaryEdits.stash(a)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('No space', 'QuotaExceededError') })
    expect(() => storage.replaceAll({ theme: 'dark' })).toThrow('No space')
    expect(localStorage.getItem(LOCAL_ACCOUNT_OWNER_KEY)).toBe('a')
    expect(unsavedDiaryEdits.list()).toEqual([a])
  })
})
