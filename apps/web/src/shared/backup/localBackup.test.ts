import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { installSyncCapture } from '../../data/sync/capture'
import { readStoredTaskNote } from '../../features/tasks/model/taskNoteRichText'
import JSZip from 'jszip'
import { describe, expect, it, vi } from 'vitest'
import { PendingNoteEditsError, unsavedNoteEdits } from '../../features/notes/model/unsavedNoteEdits'
import { createBackupDownload, createTableDatabaseAdapter, exportLocalBackup, importLocalBackup, readBackupFile, type LocalBackupDatabaseAdapter, type LocalBackupStorageAdapter } from './localBackup'
import { PERSONAL_API_KEY_STORAGE_KEYS } from '../integrations/personalApiKeys'

const createDbAdapter = (tables: Record<string, unknown[]> = {}): LocalBackupDatabaseAdapter & { tables: Record<string, unknown[]> } => ({
  tables,
  async exportTables(names) {
    return Object.fromEntries(names.map((name) => [name, structuredClone(this.tables[name] ?? [])]))
  },
  async replaceTables(nextTables) {
    this.tables = structuredClone(nextTables)
  },
})

const createStorageAdapter = (entries: Record<string, string> = {}): LocalBackupStorageAdapter & { entries: Record<string, string> } => ({
  entries,
  readAll() {
    return { ...this.entries }
  },
  replaceAll(nextEntries) {
    this.entries = { ...nextEntries }
  },
})

describe('localBackup', () => {
  it.each([
    { unknown: [{ id: 'future' }] },
    { tasks: 'broken' },
    { tasks: [null] },
    { tasks: [{}] },
    { tasks: [{ id: 'duplicate' }, { id: 'duplicate' }] },
  ])('rejects unusable tables before replacing local data: %j', async (tables) => {
    const db = createDbAdapter({ tasks: [{ id: 'original' }] })
    const storage = createStorageAdapter({ theme: 'dark' })
    const payload = { format: 'focus-go-local-backup', schemaVersion: 1, createdAt: 1, db: { name: 'test', version: 1, tables }, localStorage: {} }
    await expect(readBackupFile(new File([JSON.stringify(payload)], 'test.json'))).rejects.toThrow('Invalid backup file')
    await expect(importLocalBackup(payload as never, { db, storage, tableNames: ['tasks'] })).rejects.toThrow('Invalid backup file')
    expect(db.tables.tasks).toEqual([{ id: 'original' }])
    expect(storage.entries).toEqual({ theme: 'dark' })
  })

  it.each(['sync_conflicts', 'local_symbolic', 'pending_sync_changes'])('rejects %s alone as a workspace backup', async name => {
    const db = createDbAdapter({ notes: [{ id: 'keep' }] })
    const storage = createStorageAdapter()
    const payload = {
      format: 'focus-go-local-backup' as const, schemaVersion: 1, createdAt: 1,
      db: { name: 'test', version: 1, tables: { [name]: [] } }, localStorage: {},
    }
    await expect(readBackupFile(new File([JSON.stringify(payload)], 'test.json'))).rejects.toThrow('Invalid backup file')
    await expect(importLocalBackup(payload, { db, storage, tableNames: ['notes', name] })).rejects.toThrow('Invalid backup file')
    expect(db.tables.notes).toEqual([{ id: 'keep' }])
  })

  it.each(['???', 'YQ=='])('checks trip attachment bytes before preview and restore (%s)', async base64 => {
    const db = createDbAdapter({ trip_attachments: [{ id: 'keep' }] })
    const storage = createStorageAdapter()
    const tableNames = ['trip_attachments']
    const tables = { trip_attachments: [{ id: 'image', size: 5, blob: { __type: 'blob', mimeType: 'image/png', base64 } }] }
    const manifest = { format: 'focus-go-local-backup-v2' as const, schemaVersion: 2, createdAt: 1, db: { name: 'test', version: 1, tables }, blobs: {} }
    const zip = new JSZip().file('manifest.json', JSON.stringify(manifest)).file('localStorage/settings.json', '{}')
    const file = new File([await zip.generateAsync({ type: 'arraybuffer' })], 'test.zip')
    await expect(readBackupFile(file)).rejects.toThrow('Missing backup content')
    await expect(importLocalBackup({ manifest, localStorage: {}, blobs: {} }, { db, storage, tableNames })).rejects.toThrow('Missing backup content')
    expect(db.tables.trip_attachments).toEqual([{ id: 'keep' }])
  })

  it('allows empty trip files but refuses to build a truncated safety copy', async () => {
    const db = createDbAdapter({ trip_attachments: [{ id: 'empty', size: 0, blob: new Blob([]) }] })
    const options = { db, storage: createStorageAdapter(), tableNames: ['trip_attachments'], dbName: 'test', dbVersion: 49 }
    const payload = await exportLocalBackup(options)
    await importLocalBackup(payload, options)
    expect(db.tables.trip_attachments[0]).toMatchObject({ id: 'empty', size: 0 })
    db.tables.trip_attachments = [{ id: 'short', size: 3, blob: new Blob(['a']) }]
    await expect(exportLocalBackup(options)).rejects.toThrow('Missing backup content')
  })

  it('re-reads the database when a peer commits its draft during export', async () => {
    const key = 'focusgo.notes.unsavedEdit:typing'
    const storage = createStorageAdapter({ [key]: 'pending' })
    let reads = 0
    const db = createDbAdapter()
    db.exportTables = async () => {
      reads++
      delete storage.entries[key]
      return { notes: [{ id: 'n', title: reads === 1 ? 'Old' : 'Committed' }] }
    }
    const archive = await exportLocalBackup({ db, storage, tableNames: ['notes'], dbName: 'test', dbVersion: 49 })
    expect(reads).toBe(2)
    expect(archive.manifest.db.tables.notes[0]).toMatchObject({ title: 'Committed' })
    expect(archive.localStorage).not.toHaveProperty(key)
  })

  it('does not offer a mixed snapshot if updates continue across the retry', async () => {
    const storage = createStorageAdapter()
    const db = createDbAdapter()
    let reads = 0
    db.exportTables = async () => {
      storage.entries['focusgo.diary.unsavedEdit:peer'] = String(++reads)
      return { notes: [] }
    }
    await expect(exportLocalBackup({ db, storage, tableNames: ['notes'], dbName: 'test', dbVersion: 49 }))
      .rejects.toThrow('Edits changed during backup')
    expect(reads).toBe(2)
  })

  it('does not continue exporting across a change of local owner', async () => {
    const storage = createStorageAdapter({ 'focusgo:local-account-owner': 'one' })
    const db = createDbAdapter()
    db.exportTables = async () => {
      storage.entries['focusgo:local-account-owner'] = 'two'
      return { notes: [] }
    }
    await expect(exportLocalBackup({ db, storage, tableNames: ['notes'], dbName: 'test', dbVersion: 49 }))
      .rejects.toThrow('Account changed during backup')
  })

  it('keeps current drafts but omits unrelated and unassigned text from a mixed legacy journal', async () => {
    const key = 'focusgo.notes.unsavedEdit'
    const active = { id: 'current', at: 1, patch: { contentMd: 'Fresh text' } }
    const orphan = { id: 'orphan', at: 2, patch: { contentMd: 'Private', unassigned: true } }
    const gone = { id: 'gone', at: 3, patch: { contentMd: 'Old account' } }
    const original = JSON.stringify({ version: 2, edits: { current: active, orphan, gone } })
    const storage = createStorageAdapter({ [key]: original, [key + ':other']: JSON.stringify(gone) })
    const db = createDbAdapter({ notes: [{ id: 'current' }, { id: 'orphan' }] })
    const archive = await exportLocalBackup({ db, storage, tableNames: ['notes'], dbName: 'test', dbVersion: 49 })
    expect(JSON.parse(archive.localStorage[key])).toEqual({ version: 2, edits: { current: active } })
    expect(archive.localStorage[key + ':other']).toBeUndefined()
    expect(storage.entries[key]).toBe(original)
  })

  it('rolls back earlier writes and keeps preferences if another table fails', async () => {
    const database = new Dexie('restore-rollback-test')
    database.version(1).stores({ tasks: 'id', notes: 'id, &title' })
    try {
      await database.table('tasks').put({ id: 'original' })
      await database.table('notes').put({ id: 'note', title: 'Before' })
      const tableNames = ['tasks', 'notes']
      const db = createTableDatabaseAdapter(database, tableNames)
      const storage = createStorageAdapter({ theme: 'dark' })
      const tables = { tasks: [{ id: 'new' }], notes: [{ id: 'a', title: 'Same' }, { id: 'b', title: 'Same' }] }
      await expect(importLocalBackup({
        format: 'focus-go-local-backup', schemaVersion: 1, createdAt: 1,
        db: { name: 'test', version: 1, tables }, localStorage: {},
      }, { db, storage, tableNames })).rejects.toThrow()
      expect(await database.table('tasks').toArray()).toEqual([{ id: 'original' }])
      expect(await database.table('notes').toArray()).toEqual([{ id: 'note', title: 'Before' }])
      expect(storage.entries).toEqual({ theme: 'dark' })
    } finally {
      database.close()
    }
  })

  it.each(['same', 'other'])('preserves only the current account retry window during restore (%s owner)', async owner => {
    const { setAuth } = await import('../../store/auth')
    const database = new Dexie('restore-sync-retry-' + owner)
    database.version(1).stores({ sync_state: 'id' })
    setAuth({ user: { id: 'same' } })
    try {
      const state = database.table('sync_state')
      const rateLimit = { accountId: owner, retryAt: Date.now() + 60_000 }
      await state.put({ id: 'cloud-sync', lastCloudConfirmedAt: 123, rateLimit })
      const adapter = createTableDatabaseAdapter(database, ['sync_state'])
      for (const tables of [{} as Record<string, unknown[]>, { sync_state: [{ id: 'cloud-sync', lastCloudConfirmedAt: 456, rateLimit: { accountId: 'foreign', retryAt: Date.now() + 5000 } }] }]) {
        await adapter.replaceTables(tables)
        const restored = await state.get('cloud-sync')
        expect(restored.lastCloudConfirmedAt).toBeUndefined()
        expect(restored.rateLimit).toEqual(owner === 'same' ? rateLimit : undefined)
        expect(restored.status).toBe(owner === 'same' ? 'error' : 'idle')
      }
    } finally {
      setAuth(null)
      database.close()
    }
  })

  it.each(['b', 'guest'])('isolates conflict snapshots across account switches and restores for %s', async owner => {
    const { setAuth } = await import('../../store/auth')
    const database = new Dexie('backup-conflict-scope-' + owner)
    database.version(1).stores({ sync_conflicts: 'id,accountId' })
    const tableNames = ['sync_conflicts']
    const db = createTableDatabaseAdapter(database, tableNames)
    const storage = createStorageAdapter()
    const first = { id: 'a', accountId: 'a', resolvedAt: 1, localDocument: { contentMd: 'Private diary' } }
    const mine = { id: 'b', accountId: 'b', resolvedAt: null, localDocument: { contentMd: 'Still unresolved' } }
    const next = { ...mine, id: 'next' }
    const table = database.table('sync_conflicts')
    try {
      await table.bulkPut([first, mine])
      setAuth(owner === 'guest' ? null : { user: { id: owner } })
      const backup = await exportLocalBackup({ db, storage, tableNames, dbName: 'test', dbVersion: 1 })
      expect(backup.manifest.db.tables.sync_conflicts).toEqual(owner === 'guest' ? [] : [mine])
      expect(JSON.stringify(backup)).not.toContain('Private diary')
      // A mixed older backup cannot replace other accounts' data, retire
      // an open conflict, or overwrite an existing id owned by someone else.
      backup.manifest.db.tables.sync_conflicts = [
        { ...mine, resolvedAt: 3 }, { ...mine, id: 'a' }, { ...first, id: 'foreign' }, next,
      ]
      await importLocalBackup(backup, { db, storage, tableNames })
      await db.replaceTables({})
      expect(await table.toArray()).toEqual(owner === 'guest' ? [first, mine] : [first, mine, next])
    } finally {
      setAuth(null)
      database.close()
    }
  })

  it.each(['notes', 'diary_entries', 'tasks'])('preserves a late edit to %s even after the recovery journal clears', async name => {
    const database = new Dexie('restore-edits-' + name)
    database.version(1).stores({ [name]: 'id' })
    const table = database.table(name)
    const storage = createStorageAdapter()
    const editors = new Map<string, unknown[]>()
    const db = createTableDatabaseAdapter(database, [name], { isCurrent: () => true, editors })
    try {
      await table.put({ id: 'a', title: 'Initial', updatedAt: 1 })
      const backup = await exportLocalBackup({ db, storage, editorSnapshot: editors, tableNames: [name], dbName: 'test', dbVersion: 1 })
      await table.put({ id: 'a', title: 'Later', updatedAt: 1 })
      await expect(importLocalBackup(backup, { db, storage, tableNames: [name] })).rejects.toThrow('Editors changed')
      expect((await table.get('a')).title).toBe('Later')
      await exportLocalBackup({ db, storage, editorSnapshot: editors, tableNames: [name], dbName: 'test', dbVersion: 1 })
      await importLocalBackup(backup, { db, storage, tableNames: [name] })
      expect((await table.get('a')).title).toBe('Initial')
    } finally { database.close() }
  })

  it('does not restore an association removed while the safety ZIP was being saved', async () => {
    const database = new Dexie('restore-task-note-links')
    database.version(1).stores({ task_note_links: 'id' })
    const table = database.table('task_note_links')
    const tableNames = ['task_note_links']
    const editors = new Map<string, unknown[]>()
    const db = createTableDatabaseAdapter(database, tableNames, { isCurrent: () => true, editors })
    const storage = createStorageAdapter()
    try {
      await table.put({ id: 't:n', taskId: 't', noteId: 'n', order: 0 })
      const backup = await exportLocalBackup({ db, storage, editorSnapshot: editors, tableNames, dbName: 'test', dbVersion: 1 })
      await table.delete('t:n')
      await expect(importLocalBackup(backup, { db, storage, tableNames })).rejects.toThrow('Editors changed')
      expect(await table.count()).toBe(0)
    } finally { database.close() }
  })

  it.each(['before', 'during'])('protects a draft journaled %s the table replacement', async timing => {
    const database = new Dexie('restore-editor-journal-' + timing)
    database.version(1).stores({ notes: 'id' })
    const table = database.table('notes')
    const original = { id: 'local', title: 'Current' }
    const editors = new Map([['notes', [original]]])
    const db = createTableDatabaseAdapter(database, ['notes'], { isCurrent: () => true, editors })
    let editing = timing === 'before'
    const list = vi.spyOn(unsavedNoteEdits, 'list').mockImplementation(() => editing
      ? [{ id: 'local', at: 1, patch: { contentMd: 'New input' } }] : [])
    try {
      await table.put(original)
      table.hook('deleting', () => { editing = true })
      await expect(db.replaceTables({ notes: [{ id: 'old' }] })).rejects.toThrow(PendingNoteEditsError)
      expect(await table.toArray()).toEqual([original])
      list.mockReturnValue([{ id: 'orphan', at: 1, patch: { contentMd: 'Not in this workspace' } }])
      await db.replaceTables({ notes: [{ id: 'old' }] })
      expect(await table.toArray()).toEqual([{ id: 'old' }])
    } finally {
      list.mockRestore()
      database.close()
    }
  })

  it('leaves preferences alone when another account takes over as IndexedDB commits', async () => {
    const db = createDbAdapter()
    const storage = createStorageAdapter({ theme: 'dark' })
    const payload = {
      format: 'focus-go-local-backup' as const, schemaVersion: 1, createdAt: 1,
      db: { name: 'test', version: 1, tables: { tasks: [] } }, localStorage: { theme: 'light' },
    }
    let owner = 'initial'
    db.replaceTables = async () => { owner = 'other' }
    await expect(importLocalBackup(payload, {
      db, storage, tableNames: ['tasks'],
      assertAccount: () => { if (owner !== 'initial') throw new Error('Account changed') },
    })).rejects.toThrow('Account changed')
    expect(storage.entries).toEqual({ theme: 'dark' })
  })

  it('rolls back replacement if the owner changes before the transaction commits', async () => {
    const database = new Dexie('restore-ownership')
    database.version(1).stores({ notes: 'id' })
    let current = true
    const table = database.table('notes')
    try {
      await table.put({ id: 'local' })
      table.hook('deleting', () => { current = false })
      const db = createTableDatabaseAdapter(database, ['notes'], { isCurrent: () => current, editors: new Map() })
      await expect(db.replaceTables({ notes: [{ id: 'replacement' }] })).rejects.toThrow('Account changed')
      expect(await table.toArray()).toEqual([{ id: 'local' }])
    } finally { database.close() }
  })

  it('does not turn intermediate clears into new cloud deletions', async () => {
    const database = new Dexie('restore-sync-test')
    database.version(1).stores({ tasks: 'id', pending_sync_changes: '++id', trips: 'id' })
    installSyncCapture(database)
    try {
      await database.table('trips').put({ id: 'old' })
      const saved = { id: 7, entityType: 'tasks', entityId: 'saved', op: 'upsert' }
      const adapter = createTableDatabaseAdapter(database, ['tasks', 'pending_sync_changes', 'trips'])
      await adapter.replaceTables({ tasks: [{ id: 'saved' }], pending_sync_changes: [saved] })
      expect(await database.table('pending_sync_changes').toArray()).toEqual([saved])
      await database.table('trips').put({ id: 'later' })
      expect(await database.table('pending_sync_changes').count()).toBe(2)
    } finally {
      database.close()
    }
  })

  it('keeps legacy avatar references importable and requires the photo selected for sync', async () => {
    const { db: local } = await import('../../data/db')
    const member = { id: 'member', avatarBlobHash: 'old-local-photo' }
    const db = createDbAdapter({ project_people: [member] })
    const options = { db, storage: createStorageAdapter(), tableNames: ['project_people'], dbName: 'test', dbVersion: 49 }
    const legacy = await exportLocalBackup(options)
    expect(legacy.blobs).toEqual({})
    await importLocalBackup(legacy, options)
    expect(db.tables.project_people).toEqual([member])
    const hash = 'shared-photo'
    db.tables.project_people = [{ ...member, avatarBlobHash: hash, avatarSyncHash: hash }]
    await local.syncBlobCache.put({
      hash, contentType: 'image/webp', compression: 'none', dataBase64: 'AQID', byteLength: 3,
      rawByteLength: 3, createdAt: 1, updatedAt: 1,
    })
    try {
      const backup = await exportLocalBackup(options)
      expect(backup.blobs[hash]).toMatchObject({ hash, dataBase64: 'AQID' })
      expect(backup.blobs[hash]).not.toHaveProperty('createdAt')
      await importLocalBackup(backup, options)
      expect(db.tables.project_people[0]).toMatchObject({ avatarSyncHash: hash })
      await expect(importLocalBackup({ ...backup, blobs: {} }, options)).rejects.toThrow('Missing backup content')
    } finally {
      await local.syncBlobCache.delete(hash)
    }
  })

  it('will not offer an incomplete safety copy when a task attachment is unavailable', async () => {
    const db = createDbAdapter({ tasks: [{ id: 'task', attachments: [{ hash: 'absent' }] }] })
    await expect(exportLocalBackup({
      db, storage: createStorageAdapter(), tableNames: ['tasks'], dbName: 'test', dbVersion: 49,
    })).rejects.toThrow('Missing backup content')
  })

  it('stops before download when cached content is shorter than the manifest promises', async () => {
    const db = createDbAdapter({ tasks: [{ id: 'task', taskNoteContentMd: 'Keep this note' }] })
    const backup = await exportLocalBackup({
      db, storage: createStorageAdapter(), tableNames: ['tasks'], dbName: 'test', dbVersion: 49,
    })
    const blob = Object.values(backup.blobs)[0]
    blob.dataBase64 = 'YQ=='
    await expect(createBackupDownload(backup)).rejects.toThrow('Missing backup content')
  })

  it('rebuilds task content references after a restored note was cleared', async () => {
    const db = createDbAdapter({ tasks: [{ id: 'task', taskNoteContentMd: '', bodyRefs: { taskNoteContentMd: 'stale' } }] })
    const backup = await exportLocalBackup({ db, storage: createStorageAdapter(), tableNames: ['tasks'], dbName: 'test', dbVersion: 49 })
    expect(backup.manifest.db.tables.tasks[0]).not.toHaveProperty('bodyRefs')
  })

  it('rejects incomplete note content before attempting a restore', async () => {
    const db = createDbAdapter({ notes: [{ id: 'here' }] })
    const storage = createStorageAdapter()
    const payload = await exportLocalBackup({ db, storage, tableNames: ['notes'], dbName: 'test', dbVersion: 49 })
    payload.manifest.db.tables.notes = [{ id: 'note', bodyRefs: { contentMd: 'missing' } }]
    await expect(importLocalBackup(payload, { db, storage, tableNames: ['notes'] })).rejects.toThrow('Missing backup content')
    expect(db.tables.notes).toEqual([{ id: 'here' }])
  })

  it('keeps account-scoped astrology preferences out of backups and preserves them during restore', async () => {
    const key = 'focusgo:astrology-selection:v2:other-account'
    const db = createDbAdapter()
    const storage = createStorageAdapter({[key]:'current', theme:'light'})
    const backup = await exportLocalBackup({db,storage,tableNames:[],dbName:'test',dbVersion:48})
    expect(backup.localStorage).toEqual({theme:'light'})
    backup.localStorage[key] = 'foreign'
    backup.localStorage['focusgo:astrology-selection:v2:injected-account'] = 'foreign'
    await importLocalBackup(backup,{db,storage,tableNames:[]})
    expect(storage.entries[key]).toBe('current')
    expect(storage.entries['focusgo:astrology-selection:v2:injected-account']).toBeUndefined()
  })

  it('exports indexeddb tables and localStorage entries into one backup payload', async () => {
    const db = createDbAdapter({
      tasks: [{ id: 'task-1', title: 'Ship backup' }],
      binary_cache: [{ id: 'asset-1', storage: 'blob', blob: new Blob(['hello'], { type: 'text/plain' }) }],
    })
    const storage = createStorageAdapter({
      'workbench.ui.language': 'zh',
      'focusgo.tasks.reminder.enabled.v1': 'true',
    })

    const backup = await exportLocalBackup({
      db,
      storage,
      tableNames: ['tasks', 'binary_cache'],
      dbName: 'workbench-app',
      dbVersion: 17,
      createdAt: 1,
    })

    expect(backup.manifest.format).toBe('focus-go-local-backup-v2')
    expect(backup.manifest.schemaVersion).toBe(2)
    expect(backup.localStorage['workbench.ui.language']).toBe('zh')
    expect(backup.manifest.db.tables.tasks).toEqual([{ id: 'task-1', title: 'Ship backup', taskNoteBlocks: [] }])
    expect(backup.manifest.db.tables.binary_cache[0]).toMatchObject({
      id: 'asset-1',
      storage: 'blob',
      blob: {
        __type: 'blob',
        mimeType: 'text/plain',
        base64: 'aGVsbG8=',
      },
    })
  })

  it('excludes protected auth and personal API keys from backup export and preserves them on restore', async () => {
    const db = createDbAdapter({
      tasks: [{ id: 'task-1', title: 'Keep auth' }],
    })
    const storage = createStorageAdapter({
      auth: '{"accessToken":"current-token"}',
      'focusgo.accountProfile.v1': 'current-account-draft',
      'focus_go.userProfile.v1': 'current-profile-cache',
      oauth_state: 'state-1',
      pkce_verifier: 'verifier-1',
      [PERSONAL_API_KEY_STORAGE_KEYS.tmdb]: 'current-tmdb-key',
      [PERSONAL_API_KEY_STORAGE_KEYS.twelveData]: 'current-twelve-data-key',
      'workbench.ui.language': 'zh',
    })

    const backup = await exportLocalBackup({
      db,
      storage,
      tableNames: ['tasks'],
      dbName: 'workbench-app',
      dbVersion: 17,
      createdAt: 1,
    })

    expect(backup.localStorage).toEqual({
      'workbench.ui.language': 'zh',
    })

    await importLocalBackup(
      {
        format: 'focus-go-local-backup',
        schemaVersion: 1,
        createdAt: 2,
        db: {
          name: 'workbench-app',
          version: 17,
          tables: {
            tasks: [{ id: 'task-2', title: 'Restored task' }],
          },
        },
        localStorage: {
          'workbench.ui.language': 'en',
          auth: '{"accessToken":"stale-token"}',
          'focusgo.accountProfile.v1': 'stale-account-draft',
          'focus_go.userProfile.v1': 'stale-profile-cache',
          oauth_state: 'state-2',
          pkce_verifier: 'verifier-2',
          [PERSONAL_API_KEY_STORAGE_KEYS.tmdb]: 'stale-tmdb-key',
          [PERSONAL_API_KEY_STORAGE_KEYS.twelveData]: 'stale-twelve-data-key',
        },
      },
      {
        db,
        storage,
        tableNames: ['tasks'],
      },
    )

    expect(db.tables.tasks).toEqual([{ id: 'task-2', title: 'Restored task' }])
    expect(storage.entries).toEqual({
      auth: '{"accessToken":"current-token"}',
      'focusgo.accountProfile.v1': 'current-account-draft',
      'focus_go.userProfile.v1': 'current-profile-cache',
      oauth_state: 'state-1',
      pkce_verifier: 'verifier-1',
      [PERSONAL_API_KEY_STORAGE_KEYS.tmdb]: 'current-tmdb-key',
      [PERSONAL_API_KEY_STORAGE_KEYS.twelveData]: 'current-twelve-data-key',
      'workbench.ui.language': 'en',
    })
  })

  it('replaces current local state with supported backup content and ignores unknown tables', async () => {
    const db = createDbAdapter({
      tasks: [{ id: 'stale-task', title: 'Old' }],
      binary_cache: [],
    })
    const storage = createStorageAdapter({
      stale: '1',
    })

    await importLocalBackup(
      {
        format: 'focus-go-local-backup',
        schemaVersion: 99,
        createdAt: 2,
        db: {
          name: 'workbench-app',
          version: 99,
          tables: {
            tasks: [{ id: 'task-2', title: 'Restored task' }],
            binary_cache: [{ id: 'asset-2', storage: 'blob', blob: { __type: 'blob', mimeType: 'text/plain', base64: 'd29ybGQ=' } }],
            future_table: [{ id: 'future-1' }],
          },
        },
        localStorage: {
          'workbench.ui.language': 'en',
        },
      },
      {
        db,
        storage,
        tableNames: ['tasks', 'binary_cache'],
      },
    )

    expect(db.tables.tasks).toEqual([{ id: 'task-2', title: 'Restored task' }])
    expect(db.tables.binary_cache).toHaveLength(1)
    expect(db.tables.future_table).toBeUndefined()
    expect(storage.entries).toEqual({ 'workbench.ui.language': 'en' })
    const restoredAsset = db.tables.binary_cache[0] as { id: string; storage: string; blob: Blob }
    expect(restoredAsset).toMatchObject({
      id: 'asset-2',
      storage: 'blob',
    })
    expect(restoredAsset).toHaveProperty('blob')
    expect(restoredAsset.blob).toBeInstanceOf(Blob)
    await expect(restoredAsset.blob.text()).resolves.toBe('world')
  })

  it('rejects files that do not match the backup envelope', async () => {
    const db = createDbAdapter()
    const storage = createStorageAdapter()

    await expect(
      importLocalBackup(
        { hello: 'world' } as never,
        {
          db,
          storage,
          tableNames: ['tasks'],
        },
      ),
    ).rejects.toThrow('Invalid backup file')
  })

  it('creates a non-empty zip backup archive', async () => {
    const backup = await exportLocalBackup({
      db: createDbAdapter({
        tasks: [{ id: 'task-1', title: 'Ship backup' }],
      }),
      storage: createStorageAdapter({
        'workbench.ui.language': 'zh',
      }),
      tableNames: ['tasks'],
      dbName: 'workbench-app',
      dbVersion: 17,
      createdAt: 1,
    })

    const download = await createBackupDownload(backup)
    expect(download.blob.size).toBeGreaterThan(0)
    const parsed = await readBackupFile(new File([download.blob], 'backup.ZIP'))
    expect(parsed).toEqual(backup)

    const zip = await JSZip.loadAsync(await download.blob.arrayBuffer())
    expect(await zip.file('manifest.json')?.async('string')).toContain('focus-go-local-backup-v2')
    expect(await zip.file('localStorage/settings.json')?.async('string')).toContain('workbench.ui.language')
  })

  it('preserves old paragraphs and intentional clears through export and restore', async () => {
    const taskNoteBlocks = [{ id: 'p', type: 'paragraph', text: 'Existing paragraph' }]
    const db = createDbAdapter({ tasks: [
      { id: 'a', note: 'Old note' },
      { id: 'b', taskNoteBlocks, taskNoteContentJson: null },
      { id: 'c', note: 'Stale', taskNoteBlocks, taskNoteContentMd: '', taskNoteContentJson: null, taskNoteMigratedTo: 'linked' },
    ] })
    const storage = createStorageAdapter()
    const tableNames = ['tasks']
    const backup = await exportLocalBackup({ db, storage, tableNames, dbName: 'workbench-app', dbVersion: 17 })
    const restored = createDbAdapter()
    await importLocalBackup(backup, { db: restored, storage, tableNames })
    expect(restored.tables.tasks.map(task => readStoredTaskNote(task as never).contentMd))
      .toEqual(['Old note', 'Existing paragraph', ''])
    expect(restored.tables.tasks[2]).toMatchObject({ taskNoteMigratedTo: 'linked' })
  })
})
