// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '../db'
import { enqueueSyncOperation } from './repository'
import { createDexieDatabaseService } from '../services/DexieDatabaseService'
import { SYNC_DATA_UPDATED_EVENT } from './constants'
import '../events/timelineProjection'

vi.mock('../../store/auth', () => ({
  getAuth: () => ({ accessToken: 'token', user: { id: 'test-account' } }),
}))

vi.mock('./content', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./content')>()),
  createBlobMap: (blobs: Array<{ hash: string }>) => new Map(blobs.map((blob) => [blob.hash, blob])),
  encodeSyncPayload: async (_entityType: string, payload: Record<string, unknown>) => ({ payload, blobs: [] }),
  decodeSyncPayload: async (_entityType: string, payload: Record<string, unknown>) => payload,
}))

import { ensureRxdbSyncReady, resetRxdbSyncDatabase, runRxdbSyncCycle } from './rxdb'

describe('rxdb sync migration', () => {
  const fetchMock = vi.fn<typeof fetch>()
  const syncDataUpdatedSpies: Array<(event: Event) => void> = []

  // Listen on the real jsdom window. Replacing the global `window` with a bare
  // EventTarget (the previous approach) starves RxDB's replication plugin of the
  // window APIs it expects: the cycle never reaches in-sync, burns its full
  // RXDB_SYNC_TIMEOUT_MS, and — because every rxdb entry point serialises on one
  // module-level queue — leaves that queue blocked for every later `beforeEach`.
  const listenForSyncDataUpdated = () => {
    const spy = vi.fn()
    window.addEventListener(SYNC_DATA_UPDATED_EVENT, spy)
    syncDataUpdatedSpies.push(spy)
    return spy
  }

  beforeEach(async () => {
    await resetRxdbSyncDatabase()
    await db.delete({ disableAutoOpen: false })
    await db.open()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    while (syncDataUpdatedSpies.length > 0) {
      window.removeEventListener(SYNC_DATA_UPDATED_EVENT, syncDataUpdatedSpies.pop()!)
    }
    vi.unstubAllGlobals()
    fetchMock.mockReset()
    await resetRxdbSyncDatabase()
    await db.delete({ disableAutoOpen: false })
  })

  it('checks ownership again inside a queued reset and between collections', async () => {
    const guard = vi.fn().mockImplementationOnce(() => {}).mockImplementationOnce(() => {})
      .mockImplementation(() => { throw new Error('owner changed') })
    await expect(resetRxdbSyncDatabase(guard)).rejects.toThrow('owner changed')
    expect(guard).toHaveBeenCalledTimes(3)
  })

  it('stops a limited cycle and a queued tab without clearing the outbox or advancing confirmation', async () => {
    const service = createDexieDatabaseService()
    const note = await service.notes.create({ title: 'Keep', contentMd: 'Local change' })
    await ensureRxdbSyncReady()
    await db.syncState.update('cloud-sync', { lastCloudConfirmedAt: 123, cloudConfirmedAccountId: 'test-account' })
    const at = Date.now()
    fetchMock.mockImplementation(async () => Response.json({ retryAfterSeconds: 30 }, { status: 429 }))
    const first = runRxdbSyncCycle()
    const second = runRxdbSyncCycle(['tasks'])
    await expect(first).rejects.toThrow('429')
    const count = fetchMock.mock.calls.length
    await expect(second).rejects.toThrow('429')
    expect(count).toBeGreaterThan(0)
    expect(count).toBeLessThanOrEqual(6)
    expect(fetchMock).toHaveBeenCalledTimes(count)
    const state = await db.syncState.get('cloud-sync')
    expect(state).toMatchObject({ status: 'error', lastError: 'Sync rate limited (429)', lastCloudConfirmedAt: 123 })
    expect(state?.rateLimit?.accountId).toBe('test-account')
    expect(state?.rateLimit?.retryAt).toBeGreaterThanOrEqual(at + 30_000)
    expect((await db.pendingSyncChanges.toArray()).some(row => row.entityId === note.id)).toBe(true)
    expect((await db.notes.get(note.id))?.contentMd).toBe('Local change')
  })

  it('does not send a second queued retry when the first recovery attempt fails', async () => {
    await ensureRxdbSyncReady()
    const retryAt = Date.now() - 1000
    await db.syncState.update('cloud-sync', { rateLimit: { accountId: 'test-account', retryAt } })
    fetchMock.mockImplementation(async () => Response.json({}, { status: 503 }))
    const first = runRxdbSyncCycle(undefined, retryAt)
    const second = runRxdbSyncCycle(undefined, retryAt)
    await expect(first).rejects.toThrow('503')
    const count = fetchMock.mock.calls.length
    expect(count).toBeGreaterThan(0)
    await second
    expect(fetchMock).toHaveBeenCalledTimes(count)
    expect((await db.syncState.get('cloud-sync'))?.status).toBe('error')
  })

  it('retains a newer deadline written while a previous pull was still in flight', async () => {
    await ensureRxdbSyncReady()
    const rateLimit = { accountId: 'test-account', retryAt: Date.now() + 55_000 }
    fetchMock.mockImplementation(async () => {
      await db.syncState.update('cloud-sync', { rateLimit, status: 'error', lastCloudConfirmedAt: 123 })
      return Response.json({ documents: [], checkpoint: null, conflicts: [], blobs: [] })
    })
    await expect(runRxdbSyncCycle(['tasks'])).rejects.toThrow('429')
    expect(await db.syncState.get('cloud-sync')).toMatchObject({ rateLimit, status: 'error', lastCloudConfirmedAt: 123 })
  })

  it('retries an interrupted deadline write without dropping the wait', async () => {
    await ensureRxdbSyncReady()
    const put = db.syncState.put.bind(db.syncState)
    let failed = false
    vi.spyOn(db.syncState, 'put').mockImplementation(value => {
      if (!failed && value.rateLimit) {
        failed = true
        throw new Error('Write interrupted')
      }
      return put(value)
    })
    fetchMock.mockImplementation(async () => Response.json({ retryAfterSeconds: 30 }, { status: 429 }))
    await expect(runRxdbSyncCycle(['tasks'])).rejects.toThrow('429')
    expect(failed).toBe(true)
    expect((await db.syncState.get('cloud-sync'))?.rateLimit?.retryAt).toBeGreaterThan(Date.now())
  })

  it('forces a full pull before confirming the first partial request after a rate limit', async () => {
    await ensureRxdbSyncReady()
    const expired = { accountId: 'test-account', retryAt: Date.now() - 1000 }
    await db.syncState.update('cloud-sync', { rateLimit: expired, lastCloudConfirmedAt: 123, cloudConfirmedAccountId: 'test-account' })
    const pulled = new Set<string>()
    fetchMock.mockImplementation(async (_, init) => {
      const body = JSON.parse(String(init?.body))
      pulled.add(body.entityType)
      return Response.json({ documents: [], checkpoint: null, conflicts: [], blobs: [] })
    })
    await runRxdbSyncCycle(['tasks'])
    expect(pulled.has('notes')).toBe(true)
    expect(pulled.has('tasks')).toBe(true)
    const state = await db.syncState.get('cloud-sync')
    expect(state?.lastCloudConfirmedAt).toBeGreaterThan(123)
    expect(state?.rateLimit).toBeFalsy()
    const count = fetchMock.mock.calls.length
    await runRxdbSyncCycle(undefined, expired.retryAt)
    expect(fetchMock).toHaveBeenCalledTimes(count)
  })

  it('stops launching entities on 401, shows one error, and retains pending local edits', async () => {
    const { SYNC_AUTH_REQUIRED } = await import('./auth')
    await db.pendingSyncChanges.add({ accountId: 'test-account', entityType: 'notes', entityId: 'local', op: 'upsert', payload: { id: 'local', title: 'Keep me', updatedAt: 1, createdAt: 1 }, createdAt: 1 } as never)
    fetchMock.mockResolvedValue({ ok: false, status: 401 } as Response)
    await expect(runRxdbSyncCycle()).rejects.toThrow(SYNC_AUTH_REQUIRED)
    const entityTypes = new Set(fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).entityType))
    expect(entityTypes.size).toBeLessThanOrEqual(6)
    expect((await db.syncState.get('cloud-sync'))?.lastError).toBe(SYNC_AUTH_REQUIRED)
    expect(await db.pendingSyncChanges.count()).toBe(1)
  })

  it('applies cleared project contact fields and a removed member photo on the receiving device', async () => {
    const member = { id: 'member', projectId: 'studio', name: 'Maple', roleType: 'reviewer', avatarSeed: 'palette:1', createdAt: 1 }
    const contact = { id: 'contact', name: 'Maple', sourceProjectPersonId: member.id, group: 'Work', avatarInitials: 'M', createdAt: 1 }
    const details = { email: 'maple@example.test', phone: '555' }
    let version = 1
    const sent = new Set<string>()
    fetchMock.mockImplementation(async (input, init) => {
      if (!String(input).endsWith('/pull')) return { ok: true, json: async () => ({ conflicts: [], blobs: [] }) } as Response
      const { entityType, checkpoint } = JSON.parse(String(init?.body))
      const snapshot = entityType === 'projectPeople'
        ? { ...member, ...(version === 1 ? { ...details, avatarBlobHash: 'old-photo', note: 'Draft' } : { email: '', phone: '', note: '' }) }
        : entityType === 'lifePeople'
          ? { ...contact, ...(version === 1 ? { ...details, notes: 'Draft', city: 'Paris' } : {}) }
          : null
      const row = snapshot && !sent.has(entityType) ? { ...snapshot, updatedAt: version, _deleted: false } : null
      sent.add(entityType)
      return { ok: true, json: async () => ({
        documents: row ? [row] : [], checkpoint: row ? { id: row.id, updatedAt: version, sequence: version } : checkpoint, blobs: [],
      }) } as Response
    })
    const pull = () => runRxdbSyncCycle(['projectPeople', 'lifePeople'])
    await pull()
    expect(await db.projectPeople.get(member.id)).toMatchObject({ avatarBlobHash: 'old-photo' })
    expect(await db.lifePeople.get(contact.id)).toMatchObject({ ...details, notes: 'Draft' })

    version++
    sent.clear()
    await pull()
    const received = await db.lifePeople.get(contact.id)
    expect(received).toMatchObject({ updatedAt: version, city: 'Paris', sourceProjectPersonId: member.id })
    expect([received?.email, received?.phone, received?.notes]).toEqual([undefined, undefined, undefined])
    const person = await db.projectPeople.get(member.id)
    expect(person).toMatchObject({ updatedAt: version, avatarSeed: 'palette:1', email: '', phone: '', note: '' })
    expect(person?.avatarBlobHash).toBeUndefined()
    expect(await db.pendingSyncChanges.count()).toBe(0)
  })

  it('migrates existing Dexie rows into RxDB and pushes them through the new endpoint', async () => {
    await db.tasks.put({
      id: 'task-local',
      title: 'Local task',
      description: '',
      pinned: false,
      isToday: false,
      status: 'todo',
      priority: null,
      tags: [],
      subtasks: [],
      taskNoteBlocks: [],
      taskNoteContentMd: '',
      taskNoteContentJson: null,
      activityLogs: [],
      createdAt: 1,
      updatedAt: 10,
    })

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input)
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      if (url.includes('/sync/rxdb/pull')) {
        return {
          ok: true,
          json: async () => ({ documents: [], checkpoint: body.checkpoint ?? null, blobs: [] }),
        } as Response
      }
      return {
        ok: true,
        json: async () => ({ conflicts: [], blobs: [] }),
      } as Response
    })

    await ensureRxdbSyncReady()
    await runRxdbSyncCycle()

    const pushCall = fetchMock.mock.calls.find(([url]) => String(url).includes('/sync/rxdb/push'))
    expect(pushCall).toBeTruthy()
    const body = JSON.parse(String(pushCall?.[1]?.body ?? '{}'))
    expect(body.entityType).toBe('tasks')
    expect(body.rows[0].newDocumentState.id).toBe('task-local')
  })

  it.each(['tasks', 'notes'] as const)('keeps an acknowledged %s edit when a slower pull returns its previous server version', async entity => {
    const service = createDexieDatabaseService()
    const first = entity === 'tasks'
      ? await service.tasks.add({ title: 'Earlier title', status: 'todo', priority: null })
      : await service.notes.create({ title: 'Earlier title', contentMd: 'Earlier body' })
    const read = () => db.table(entity).get(first.id)
    let server: Record<string, unknown> | undefined
    let delayed: Record<string, unknown> | undefined
    let sequence = 0
    const writes: string[] = []
    fetchMock.mockImplementation(async (input, init) => {
      const body = JSON.parse(String(init?.body))
      if (String(input).endsWith('/pull')) {
        const snapshot = body.entityType === entity ? delayed : undefined
        if (snapshot) {
          delayed = undefined
          // The server read the old row before accepting the push.
          // Deliver the response after the new baseline has been recorded.
          await new Promise(resolve => setTimeout(resolve, 100))
        }
        return { ok: true, json: async () => ({
          documents: snapshot ? [snapshot] : [],
          checkpoint: snapshot ? { id: first.id, updatedAt: ++sequence } : body.checkpoint,
          blobs: [],
        }) } as Response
      }
      if (body.entityType === entity) {
        const row = body.rows[0]
        server = row.newDocumentState
        writes.push(row.newDocumentState.title)
      }
      return { ok: true, json: async () => ({ conflicts: [], blobs: [] }) } as Response
    })
    await runRxdbSyncCycle([entity])
    const original = server!
    delayed = original
    if (entity === 'tasks') await service.tasks.update({ ...await read(), title: 'Keep this title' })
    else await service.notes.update(first.id, { title: 'Keep this title', contentMd: 'Keep this body' })
    await runRxdbSyncCycle([entity])
    expect(sequence).toBe(1)
    expect(writes).toEqual(['Earlier title', 'Keep this title'])
    expect((await read()).title).toBe('Keep this title')
    if (entity === 'notes') expect((await read()).contentMd).toBe('Keep this body')
    expect(await db.syncConflicts.count()).toBe(0)
    expect(await db.pendingSyncChanges.where('entityType').equals(entity).count()).toBe(0)
    // A real remote revert, even from a slow clock, must still be applied.
    delayed = { ...original, updatedAt: first.updatedAt - 1000 }
    await runRxdbSyncCycle([entity])
    expect((await read()).title).toBe('Earlier title')
    expect(writes).toHaveLength(2)
  })

  it.each(['tasks', 'notes'] as const)('preserves independent %s changes when a local rename lands during a pull', async entity => {
    await checkRacingEdit(entity, 'rename')
  })

  it.each(['tasks', 'notes'] as const)('preserves both %s bodies after a simultaneous change to the same field', async entity => {
    await checkRacingEdit(entity, 'overlap')
  })

  it.each(['tasks', 'notes'] as const)('protects a %s deletion while a delayed local rename is pending', async entity => {
    await checkRacingEdit(entity, 'deleted')
  })

  it.each(['tasks', 'notes'] as const)('keeps both %s changes after a failed device write and an intervening rename', async entity => {
    await checkRacingEdit(entity, 'retry')
  })

  it.each(['tasks', 'notes'] as const)('a no-op %s touch cannot undo a remote change during a pull', async entity => {
    await checkRacingEdit(entity, 'touch')
  })

  it('does not put a cleared project back during a pull that overlaps a rename', async () => {
    await checkRacingEdit('tasks', 'clear')
  })

  it('preserves a note rename and subsequent pin across an interrupted device write', async () => {
    await checkRacingEdit('notes', 'pin')
  })

  it('keeps a local move to trash and the peer body during a pull', async () => {
    await checkRacingEdit('notes', 'trash')
  })

  it('keeps the task migration marker if the other client omits it', async () => {
    await checkRacingEdit('tasks', 'migration')
  })

  it('keeps a restored note active when a stale editor changes metadata in the trash', async () => {
    await checkRacingEdit('notes', 'untrash')
  })

  it('does not let automatic trash expiry delete a note restored on a peer', async () => {
    await checkRacingEdit('notes', 'expiry')
  })

  it('invalidates stale field hints after two failed writes with identical peer timestamps', async () => {
    await checkRacingEdit('notes', 'twice')
  })

  it.each(['rename', 'overlap', 'deleted', 'retry', 'trash'] as const)('preserves diary edits during a delayed pull (%s)', async action => {
    await checkRacingEdit('diaryEntries', action)
  })

  async function checkRacingEdit(entity: 'tasks' | 'notes' | 'diaryEntries', action: 'rename' | 'overlap' | 'deleted' | 'retry' | 'touch' | 'clear' | 'pin' | 'trash' | 'untrash' | 'migration' | 'expiry' | 'twice') {
    const service = createDexieDatabaseService()
    const field = entity === 'tasks' ? 'taskNoteContentMd' : 'contentMd'
    const first = entity === 'tasks'
      ? await service.tasks.add({ title: 'Plan', status: 'todo', priority: null, taskNoteContentMd: 'Draft', projectId: 'project' })
      : entity === 'diaryEntries'
        ? await service.diary.add({ dateKey: '2026-12-22', entryAt: Date.now(), tags: ['Old'], contentMd: 'Draft', contentJson: { type: 'doc', content: [] } })
        : await service.notes.create({ title: 'Plan', contentMd: 'Draft' })
    const table = db.table(entity === 'diaryEntries' ? 'diary_entries' : entity)
    if (action === 'migration') await table.update(first.id, { taskNoteMigratedTo: 'prior-link' })
    if (action === 'untrash') await service.notes.softDelete(first.id)
    if (action === 'expiry') await table.update(first.id, { deletedAt: Date.now() - 8 * 86400000 })
    let nextPage: Record<string, unknown> | undefined
    let cloud: Record<string, unknown> = {}
    let release!: () => void
    let signal!: () => void
    const started = new Promise<void>(resolve => { signal = resolve })
    const blocked = new Promise<void>(resolve => { release = resolve })
    fetchMock.mockImplementation(async (input, init) => {
      const body = JSON.parse(String(init?.body))
      if (String(input).endsWith('/pull')) {
        const row = body.entityType === entity ? nextPage : undefined
        if (row) {
          nextPage = undefined
          signal()
          await blocked
        }
        return { ok: true, json: async () => ({
          documents: row ? [row] : [], checkpoint: row ? { id: first.id, updatedAt: 1 } : body.checkpoint, blobs: [],
        }) } as Response
      }
      const conflicts: Record<string, unknown>[] = []
      if (body.entityType === entity) {
        const { newDocumentState, assumedMasterState } = body.rows[0]
        if (cloud.id && assumedMasterState?.updatedAt !== cloud.updatedAt) conflicts.push(cloud)
        else cloud = newDocumentState
      }
      return { ok: true, json: async () => ({ conflicts, blobs: [] }) } as Response
    })
    await runRxdbSyncCycle([entity])
    expect(cloud[field]).toBe('Draft')
    cloud = nextPage = action === 'deleted'
      ? { id: first.id, _deleted: true, deletedAt: first.updatedAt + 1, updatedAt: first.updatedAt + 1 }
      : { ...cloud, [field]: 'Peer version', updatedAt: first.updatedAt + 1 }
    if (entity === 'tasks' && !cloud._deleted) cloud.taskNoteContentJson = null
    if (entity === 'diaryEntries') delete cloud.contentJson
    if (action === 'clear') delete cloud.projectId
    if (action === 'migration') delete cloud.taskNoteMigratedTo
    if (action === 'untrash' || action === 'expiry') cloud.deletedAt = null
    const cycle = runRxdbSyncCycle([entity])
    await started
    const retry = action === 'retry' || action === 'pin' || action === 'twice'
    if (retry) {
      vi.spyOn(table, 'put').mockRejectedValueOnce(new Error('Disk full'))
      release()
      await expect(cycle).rejects.toThrow('save failed')
    }
    const edit = entity === 'diaryEntries'
      ? action === 'overlap' || action === 'deleted' ? { contentMd: 'Local version' } : { tags: ['New'] }
      : action === 'overlap' ? { [field]: 'Local version' } : { title: 'Renamed' }
    if (action === 'expiry') {
      await service.notes.list()
      expect(await table.get(first.id)).toBeUndefined()
    } else if (action === 'pin') {
      await service.notes.update(first.id, { title: 'Renamed' })
      await service.notes.update(first.id, { pinned: true })
    } else if (action === 'trash') {
      if (entity === 'diaryEntries') await service.diary.softDeleteById(first.id)
      else await service.notes.softDelete(first.id)
    } else {
      await table.update(first.id, { ...(action === 'touch' ? {} : edit), updatedAt: first.updatedAt + 2 })
    }
    release()
    if (!retry) await cycle
    if (action === 'twice') {
      cloud = nextPage = { ...cloud, title: 'Peer title' }
      vi.spyOn(table, 'put').mockRejectedValueOnce(new Error('Disk still full'))
      await expect(runRxdbSyncCycle([entity])).rejects.toThrow('save failed')
    }
    // A later partial cycle must drain the outbox without assuming a remote
    // body that was never observed by the editor. Repeat to detect duplicates.
    await runRxdbSyncCycle([entity])
    await runRxdbSyncCycle([entity])
    const conflicts = (await db.syncConflicts.toArray()).filter(item => item.entityId === first.id)
    if (action === 'twice') {
      expect(cloud).toMatchObject({ title: 'Peer title', contentMd: 'Peer version' })
      expect(conflicts).toHaveLength(1)
      expect(conflicts[0].localDocument).toMatchObject(edit)
    } else if (action === 'expiry') {
      for (const row of [cloud, await table.get(first.id)]) {
        expect(row).toMatchObject({ title: 'Plan', contentMd: 'Peer version' })
        expect(row.deletedAt).toBeFalsy()
      }
      expect(conflicts).toHaveLength(0)
    } else if (action === 'untrash') {
      expect(cloud.deletedAt).toBeFalsy()
      expect((await table.get(first.id)).deletedAt).toBeFalsy()
      expect(conflicts).toHaveLength(1)
      expect(conflicts[0].localDocument).toMatchObject(edit)
    } else if (action === 'overlap' || action === 'deleted') {
      expect(conflicts).toHaveLength(1)
      expect(conflicts[0].localDocument).toMatchObject(edit)
      expect(conflicts[0].remoteDocument).toMatchObject(action === 'deleted' ? { _deleted: true } : { [field]: 'Peer version' })
      expect(cloud).toMatchObject(action === 'deleted' ? { _deleted: true } : { [field]: 'Peer version' })
      expect((await db.syncState.get('cloud-sync'))?.status).toBe('blocked')
    } else {
      for (const row of [cloud, await table.get(first.id)]) {
        if (entity === 'diaryEntries') {
          expect(row).toMatchObject({ tags: action === 'trash' ? ['Old'] : ['New'], contentMd: 'Peer version' })
          expect(row.contentJson).toBeUndefined()
        } else expect(row).toMatchObject({ title: action === 'touch' || action === 'trash' ? 'Plan' : 'Renamed', [field]: 'Peer version' })
        if (action === 'clear') expect(row.projectId).toBeUndefined()
        if (action === 'migration') expect(row.taskNoteMigratedTo).toBe('prior-link')
        if (action === 'pin') expect(row.pinned).toBe(true)
        if (action === 'trash') expect(row.deletedAt).toBeGreaterThan(0)
      }
      expect(conflicts).toHaveLength(action === 'trash' ? 1 : 0)
    }
    expect((await db.syncState.get('cloud-sync'))?.pendingRemoteRecordCount).toBe(0)
    expect(await db.pendingSyncChanges.where('entityType').equals(entity).count()).toBe(0)
  }

  it('keeps task edits and deletes responsive while a stale cloud pull is in flight', async () => {
    const tasks = createDexieDatabaseService().tasks
    const original = await tasks.add({ title: 'Original', status: 'todo', priority: null })
    const toDelete = await tasks.add({ title: 'Delete during sync', status: 'todo', priority: null })
    let releasePull!: () => void
    let startedPull!: () => void
    const started = new Promise<void>(resolve => { startedPull = resolve })
    const gate = new Promise<void>(resolve => { releasePull = resolve })
    let returnedTasks = false
    fetchMock.mockImplementation(async (input, init) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      if (String(input).includes('/sync/rxdb/pull')) {
        if (body.entityType === 'tasks' && !returnedTasks) {
          returnedTasks = true
          startedPull()
          await gate
          return { ok: true, json: async () => ({ documents: [original, toDelete], checkpoint: { id: toDelete.id, updatedAt: 1 }, blobs: [] }) } as Response
        }
        return { ok: true, json: async () => ({ documents: [], checkpoint: body.checkpoint ?? null, blobs: [] }) } as Response
      }
      return { ok: true, json: async () => ({ conflicts: [], blobs: [] }) } as Response
    })
    const cycle = runRxdbSyncCycle()
    try {
      await started
      await Promise.race([
        (async () => {
          await tasks.update({ ...original, title: 'Latest local edit' })
          await tasks.remove(toDelete.id)
        })(),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Task operations waited for cloud')), 500)),
      ])
    } finally {
      releasePull()
      await cycle
    }
    expect((await db.tasks.get(original.id))?.title).toBe('Latest local edit')
    expect(await db.tasks.get(toDelete.id)).toBeUndefined()
    await runRxdbSyncCycle()
    const pushed = fetchMock.mock.calls
      .filter(([url]) => String(url).includes('/sync/rxdb/push'))
      .flatMap(([, init]) => JSON.parse(String(init?.body)).rows)
      .map(row => row.newDocumentState)
    expect(pushed).toContainEqual(expect.objectContaining({ id: original.id, title: 'Latest local edit' }))
    expect(pushed).toContainEqual(expect.objectContaining({ id: toDelete.id, _deleted: true }))
  })

  it('keeps offline note and task changes queued until connectivity returns', async () => {
    const note = {
      id: 'note-offline', title: 'Offline note', contentMd: 'Edited while disconnected', contentJson: null,
      editorMode: 'document' as const, collection: 'all-notes' as const, tags: [], excerpt: '',
      pinned: false, wordCount: 3, charCount: 25, paragraphCount: 1, imageCount: 0,
      fileCount: 0, headings: [], backlinks: [], deletedAt: null, createdAt: 1, updatedAt: 20,
    }
    const task = {
      id: 'task-offline', title: 'Offline task', description: '', pinned: false, isToday: false,
      status: 'done' as const, priority: null, tags: [], subtasks: [], taskNoteBlocks: [],
      taskNoteContentMd: '', taskNoteContentJson: null, activityLogs: [], createdAt: 1, updatedAt: 21,
    }
    await db.notes.put(note)
    await db.tasks.put(task)
    await enqueueSyncOperation('notes', 'upsert', note)
    await enqueueSyncOperation('tasks', 'upsert', task)

    let connected = false
    const onlineSpy = vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => connected)
    const pushed = new Map<string, Set<string>>()
    fetchMock.mockImplementation(async (input, init) => {
      if (!connected) throw new TypeError('Failed to fetch')
      const url = String(input)
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      if (url.includes('/sync/rxdb/pull')) {
        return { ok: true, json: async () => ({ documents: [], checkpoint: body.checkpoint ?? null, blobs: [] }) } as Response
      }
      if (url.includes('/sync/rxdb/push')) {
        const ids = pushed.get(body.entityType) ?? new Set<string>()
        for (const row of body.rows ?? []) ids.add(row.newDocumentState.id)
        pushed.set(body.entityType, ids)
      }
      return { ok: true, json: async () => ({ conflicts: [], blobs: [] }) } as Response
    })

    await expect(runRxdbSyncCycle()).rejects.toThrow()
    expect(await db.pendingSyncChanges.count()).toBeGreaterThan(0)
    expect((await db.pendingSyncChanges.toArray()).some(change => change.handedOff)).toBe(true)
    expect((await db.notes.get(note.id))?.contentMd).toBe(note.contentMd)
    expect((await db.tasks.get(task.id))?.status).toBe('done')
    expect((await db.syncState.get('cloud-sync'))?.lastCloudConfirmedAt).toBeFalsy()

    connected = true
    await runRxdbSyncCycle()
    expect(pushed.get('notes')).toEqual(new Set([note.id]))
    expect(pushed.get('tasks')).toEqual(new Set([task.id]))
    expect((await db.notes.toArray()).filter((row) => row.id === note.id)).toHaveLength(1)
    expect((await db.tasks.toArray()).filter((row) => row.id === task.id)).toHaveLength(1)
    expect(await db.pendingSyncChanges.count()).toBe(0)
    expect((await db.syncState.get('cloud-sync'))?.lastCloudConfirmedAt).toBeGreaterThan(0)
    onlineSpy.mockRestore()
  }, 30_000)

  it('releases a failed HTTP cycle without losing pending writes, then retries successfully', async () => {
    await db.notes.put({ id: 'retry-http', title: 'Retry', contentMd: 'Keep me', contentJson: null,
      editorMode: 'document', collection: 'all-notes', tags: [], pinned: false, createdAt: 1, updatedAt: 2 } as never)
    let failing = true
    fetchMock.mockImplementation(async (input, init) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      if (failing) return { ok: false, status: 503, text: async () => '{"error":"temporarily_unavailable"}' } as Response
      if (String(input).includes('/pull')) return { ok: true, json: async () => ({ documents: [], checkpoint: body.checkpoint ?? null, blobs: [] }) } as Response
      return { ok: true, json: async () => ({ conflicts: [], blobs: [] }) } as Response
    })
    await expect(runRxdbSyncCycle(['notes'])).rejects.toThrow(/503/)
    expect(await db.pendingSyncChanges.count()).toBeGreaterThan(0)
    expect((await db.notes.get('retry-http'))?.contentMd).toBe('Keep me')
    failing = false
    await runRxdbSyncCycle(['notes'])
    expect(await db.pendingSyncChanges.count()).toBe(0)
  }, 15_000)

  it('retries a failed push of a merged note with a new derived title after the collection closes', async () => {
    const { createNoteCrdt, noteCrdtProjection } = await import('./noteCrdt')
    const content = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }] }
    const left = createNoteCrdt(content)
    const right = createNoteCrdt(content)
    const original = { id: 'interrupted-merge', title: 'Hello', createdAt: 1, updatedAt: 1, ...noteCrdtProjection(left) }
    const text = (doc: typeof left) => (doc.getXmlFragment('default').get(0) as import('yjs').XmlElement).get(0) as import('yjs').XmlText
    text(left).insert(0, 'A ')
    text(right).insert(5, ' B')
    const local = { ...original, title: 'A Hello', updatedAt: 2, ...noteCrdtProjection(left) }
    const remote = { ...original, title: 'Hello B', updatedAt: 3, ...noteCrdtProjection(right), _deleted: false }
    left.destroy()
    right.destroy()
    const sent: string[] = []
    let fail = true
    fetchMock.mockImplementation(async (input, init) => {
      const body = JSON.parse(String(init?.body))
      if (String(input).includes('/pull')) return { ok: true, json: async () => ({ documents: [], checkpoint: body.checkpoint ?? null, blobs: [] }) } as Response
      const title = body.rows[0].newDocumentState.title
      sent.push(title)
      if (fail && title === 'A Hello B') return { ok: false, status: 503 } as Response
      return { ok: true, json: async () => ({ conflicts: title === local.title ? [remote] : [], blobs: [] }) } as Response
    })
    await db.notes.put(original as never)
    await runRxdbSyncCycle(['notes'])
    await db.notes.put(local as never)
    await expect(runRxdbSyncCycle(['notes'])).rejects.toThrow()
    expect((await db.notes.get(original.id))?.contentMd).toBe('A Hello B')
    expect(await db.pendingSyncChanges.count()).toBeGreaterThan(0)
    fail = false
    await runRxdbSyncCycle(['notes'])
    expect(sent.at(-1)).toBe('A Hello B')
    expect((await db.notes.get(original.id))?.title).toBe('A Hello B')
    expect(await db.syncConflicts.count()).toBe(0)
    expect(await db.pendingSyncChanges.count()).toBe(0)
  })

  it('does not resurrect a note deleted while its push conflict was in flight', async () => {
    const local = { id: 'delete-during-conflict', title: 'Delete me', contentMd: 'Local', contentJson: null,
      editorMode: 'document' as const, collection: 'all-notes' as const, tags: [], pinned: false,
      createdAt: 1, updatedAt: 10 }
    await db.notes.put(local as never)
    let conflicted = false
    fetchMock.mockImplementation(async (input, init) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      if (String(input).includes('/pull')) return { ok: true, json: async () => ({ documents: [], checkpoint: body.checkpoint ?? null, blobs: [] }) } as Response
      if (!conflicted && body.entityType === 'notes') {
        conflicted = true
        await db.notes.delete(local.id)
        return { ok: true, json: async () => ({ conflicts: [{ ...local, contentMd: 'Remote', updatedAt: 20, _deleted: false }], blobs: [] }) } as Response
      }
      return { ok: true, json: async () => ({ conflicts: [], blobs: [] }) } as Response
    })
    await runRxdbSyncCycle(['notes'])
    expect(conflicted).toBe(true)
    expect(await db.notes.get(local.id)).toBeUndefined()
    expect((await db.pendingSyncChanges.toArray()).some(change => change.entityId === local.id && change.op === 'delete')).toBe(true)
    await runRxdbSyncCycle(['notes'])
    expect(await db.notes.get(local.id)).toBeUndefined()
    expect(await db.pendingSyncChanges.count()).toBe(0)
  })

  it('backfills imported local notes into a non-empty RxDB notes queue', async () => {
    const existingNote = {
      id: 'note-online',
      title: 'Online note',
      contentMd: 'online',
      contentJson: null,
      editorMode: 'document' as const,
      collection: 'all-notes' as const,
      tags: [],
      excerpt: '',
      pinned: false,
      wordCount: 1,
      charCount: 6,
      paragraphCount: 1,
      imageCount: 0,
      fileCount: 0,
      headings: [],
      backlinks: [],
      deletedAt: null,
      createdAt: 1,
      updatedAt: 10,
    }
    const importedNote = {
      ...existingNote,
      id: 'note-imported',
      title: 'Imported note',
      contentMd: '# Imported',
      tags: ['Imported'],
      updatedAt: 20,
    }
    await db.notes.bulkPut([existingNote, importedNote])
    await enqueueSyncOperation('notes', 'upsert', existingNote)

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input)
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      if (url.includes('/sync/rxdb/pull')) {
        return {
          ok: true,
          json: async () => ({ documents: [], checkpoint: body.checkpoint ?? null, blobs: [] }),
        } as Response
      }
      return {
        ok: true,
        json: async () => ({ conflicts: [], blobs: [] }),
      } as Response
    })

    await runRxdbSyncCycle()

    const notePushCalls = fetchMock.mock.calls.filter(([url, init]) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      return String(url).includes('/sync/rxdb/push') && body.entityType === 'notes'
    })
    const pushedIds = notePushCalls.flatMap(([, init]) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      return (body.rows ?? []).map((row: { newDocumentState: { id: string } }) => row.newDocumentState.id)
    })
    expect(pushedIds).toContain('note-imported')
  })

  it('withholds cloud confirmation if a received record cannot be saved locally', async () => {
    let delivered = false
    fetchMock.mockImplementation(async (input, init) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      if (String(input).includes('/sync/rxdb/pull')) {
        const documents = body.entityType === 'tasks' && !delivered
          ? [{ id: 'failed-local-save', title: 'Cloud task', updatedAt: 20, createdAt: 1, _deleted: false }] : []
        if (documents.length) delivered = true
        return { ok: true, json: async () => ({ documents, checkpoint: documents.length ? { id: 'failed-local-save', updatedAt: 20 } : body.checkpoint ?? null, blobs: [] }) } as Response
      }
      return { ok: true, json: async () => ({ conflicts: [], blobs: [] }) } as Response
    })
    vi.spyOn(db.tasks, 'put').mockRejectedValueOnce(new Error('QuotaExceededError'))
    await expect(runRxdbSyncCycle()).rejects.toThrow('save failed')
    expect((await db.syncState.get('cloud-sync'))?.status).toBe('error')
    expect((await db.syncState.get('cloud-sync'))?.lastCloudConfirmedAt).toBeFalsy()
    expect((await db.syncState.get('cloud-sync'))?.pendingRemoteRecordCount).toBe(1)

    // A later partial cycle must finish local recovery even without a second delivery.
    await runRxdbSyncCycle(['projects'])
    expect((await db.tasks.get('failed-local-save'))?.title).toBe('Cloud task')
    expect((await db.syncState.get('cloud-sync'))?.pendingRemoteRecordCount).toBe(0)
    await runRxdbSyncCycle()
    expect((await db.syncState.get('cloud-sync'))?.lastCloudConfirmedAt).toEqual(expect.any(Number))
  })

  const simulateCloud = () => {
    const pushes: Array<{ id: string; _deleted?: boolean; deletedAt?: number | null; title?: string }> = []
    const tasks: Array<{ id: string; updatedAt: number; _deleted: boolean; title?: string }> = []
    fetchMock.mockImplementation(async (input, init) => {
      const body = JSON.parse(String(init?.body))
      if (String(input).includes('/sync/rxdb/pull')) {
        const documents = body.entityType === 'tasks' && tasks.length && !body.checkpoint ? [...tasks] : []
        const checkpoint = documents.length ? { id: documents[0].id, updatedAt: documents[0].updatedAt } : body.checkpoint
        return { ok: true, json: async () => ({ documents, checkpoint, blobs: [] }) } as Response
      }
      for (const row of body.rows) pushes.push(row.newDocumentState)
      return { ok: true, json: async () => ({ conflicts: [], blobs: [] }) } as Response
    })
    return { tasks, pushes }
  }

  it('refuses every entity before the first request if another account has unfinished recovery', async () => {
    await ensureRxdbSyncReady()
    const pending = { tasks: { accountId: 'previous', ids: ['preserve'] } }
    await db.syncState.update('cloud-sync', { pendingRemoteApplies: pending, pendingRemoteRecordCount: 1 })
    await expect(runRxdbSyncCycle(['projects'])).rejects.toThrow('another account')
    expect(fetchMock).not.toHaveBeenCalled()
    expect((await db.syncState.get('cloud-sync'))?.pendingRemoteApplies).toEqual(pending)
  })

  it('does not advance a pull if even the local recovery marker cannot be saved', async () => {
    const { tasks } = simulateCloud()
    tasks.push({ id: 'marker', title: 'Keep this page', updatedAt: 30, _deleted: false })
    vi.spyOn(db.syncState, 'update').mockRejectedValueOnce(new Error('Storage full'))
    await expect(runRxdbSyncCycle(['tasks'])).rejects.toThrow()
    expect(await db.tasks.get('marker')).toBeUndefined()
    await runRxdbSyncCycle(['tasks'])
    expect((await db.tasks.get('marker'))?.title).toBe('Keep this page')
  })

  it('preserves an edit made on this device while a failed local save is waiting for retry', async () => {
    const { tasks, pushes } = simulateCloud()
    tasks.push({ id: 'later-edit', title: 'Cloud copy', updatedAt: 20, _deleted: false })
    vi.spyOn(db.tasks, 'put').mockRejectedValueOnce(new Error('Storage full'))
    await expect(runRxdbSyncCycle(['tasks'])).rejects.toThrow('save failed')
    await db.tasks.put({ id: 'later-edit', title: 'Newer local edit', updatedAt: 30, createdAt: 1 } as never)
    await runRxdbSyncCycle(['tasks'])
    expect((await db.tasks.get('later-edit'))?.title).toBe('Newer local edit')
    expect(pushes).toContainEqual(expect.objectContaining({ id: 'later-edit', title: 'Newer local edit' }))
    expect((await db.syncState.get('cloud-sync'))?.pendingRemoteRecordCount).toBe(0)
  })

  it('retries a failed local delete without pushing the stale local copy back to the cloud', async () => {
    const { tasks, pushes } = simulateCloud()
    const task = await createDexieDatabaseService().tasks.add({ title: 'Deleted elsewhere', status: 'todo', priority: null })
    await runRxdbSyncCycle(['tasks'])
    tasks.push({ id: task.id, updatedAt: task.updatedAt + 1000, _deleted: true })
    pushes.length = 0
    vi.spyOn(db.tasks, 'delete').mockRejectedValueOnce(new Error('Storage full'))
    await expect(runRxdbSyncCycle(['tasks'])).rejects.toThrow('save failed')
    expect(await db.tasks.get(task.id)).toBeDefined()
    await runRxdbSyncCycle(['tasks'])
    expect(await db.tasks.get(task.id)).toBeUndefined()
    expect(pushes.filter(row => row.id === task.id)).toHaveLength(0)
  })

  it('syncs trash and restore as live note and diary records without leaving phantom pending edits', async () => {
    const { pushes } = simulateCloud()
    const { notes, diary } = createDexieDatabaseService()
    const note = await notes.create()
    const entry = await diary.add({ dateKey: '2026-12-21', entryAt: Date.now(), contentMd: 'Keep this', tags: [] })
    const sync = () => runRxdbSyncCycle(['notes', 'diaryEntries'])
    await sync()
    const trash = [await notes.softDelete(note.id), await diary.softDeleteById(entry.id)]
    await sync()
    for (const row of trash) {
      expect(row?.deletedAt).toEqual(expect.any(Number))
      expect(pushes.filter(x => x.id === row?.id).at(-1)).toMatchObject({ _deleted: false, deletedAt: row?.deletedAt })
    }
    expect(await db.pendingSyncChanges.count()).toBe(0)
    await notes.restore(note.id)
    await diary.restoreById(entry.id)
    await sync()
    for (const row of [note, entry]) {
      expect(pushes.filter(x => x.id === row.id).at(-1)).toMatchObject({ _deleted: false, deletedAt: null })
    }
    expect(await db.pendingSyncChanges.count()).toBe(0)
  })

  it('pulls remote rows through the new endpoint and writes them back to Dexie tables', async () => {
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input)
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      if (url.includes('/sync/rxdb/pull') && body.entityType === 'notes') {
        return {
          ok: true,
          json: async () => ({
            documents: [{
              id: 'note-remote',
              title: 'Remote note',
              contentMd: 'body',
              contentJson: null,
              editorMode: 'document',
              collection: 'all-notes',
              tags: [],
              excerpt: '',
              pinned: false,
              wordCount: 0,
              charCount: 0,
              paragraphCount: 0,
              imageCount: 0,
              fileCount: 0,
              headings: [],
              backlinks: [],
              createdAt: 1,
              updatedAt: 20,
              _deleted: false,
            }],
            checkpoint: { updatedAt: 20, id: 'note-remote' },
            blobs: [],
          }),
        } as Response
      }
      if (url.includes('/sync/rxdb/pull')) {
        return {
          ok: true,
          json: async () => ({ documents: [], checkpoint: body.checkpoint ?? null, blobs: [] }),
        } as Response
      }
      return {
        ok: true,
        json: async () => ({ conflicts: [], blobs: [] }),
      } as Response
    })

    await ensureRxdbSyncReady()
    await runRxdbSyncCycle()

    expect((await db.notes.get('note-remote'))?.title).toBe('Remote note')
  })

  it('archives offline note and task edits when another device changed the same records', async () => {
    const local = {
      id: 'note-shared', title: 'Shared note', contentMd: 'My offline edit', contentJson: null,
      editorMode: 'document' as const, collection: 'all-notes' as const, tags: [], excerpt: '',
      pinned: false, wordCount: 3, charCount: 15, paragraphCount: 1, imageCount: 0,
      fileCount: 0, headings: [], backlinks: [], deletedAt: null, createdAt: 1, updatedAt: 100,
    }
    const remote = { ...local, contentMd: 'Other device edit', updatedAt: 200, _deleted: false }
    const localTask = {
      id: 'task-shared', title: 'My offline task edit', description: '', pinned: false, isToday: false,
      status: 'todo' as const, priority: null, tags: [], subtasks: [], taskNoteBlocks: [],
      taskNoteContentMd: '', taskNoteContentJson: null, activityLogs: [], createdAt: 1, updatedAt: 101,
    }
    const remoteTask = { ...localTask, title: 'Other device task edit', updatedAt: 201, _deleted: false }
    await db.notes.put(local)
    await db.tasks.put(localTask)
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input)
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      if (url.includes('/sync/rxdb/pull')) {
        const isFirstNotePull = body.entityType === 'notes' && !body.checkpoint
        const isFirstTaskPull = body.entityType === 'tasks' && !body.checkpoint
        const pulled = isFirstNotePull ? remote : isFirstTaskPull ? remoteTask : null
        return { ok: true, json: async () => ({
          documents: pulled ? [pulled] : [],
          checkpoint: pulled ? { id: pulled.id, updatedAt: pulled.updatedAt, sequence: 1 } : body.checkpoint ?? null,
          blobs: [],
        }) } as Response
      }
      return { ok: true, json: async () => ({
        conflicts: body.entityType === 'notes' ? [remote]
          : body.entityType === 'tasks' ? [remoteTask] : [], blobs: [],
      }) } as Response
    })

    await runRxdbSyncCycle()

    const conflicts = await db.syncConflicts.toArray()
    expect(conflicts).toHaveLength(2)
    const noteConflict = conflicts.find((item) => item.entityType === 'notes')
    const taskConflict = conflicts.find((item) => item.entityType === 'tasks')
    expect(noteConflict?.accountId).toBe('test-account')
    expect(noteConflict?.localDocument.contentMd).toBe('My offline edit')
    expect(noteConflict?.remoteDocument.contentMd).toBe('Other device edit')
    expect(taskConflict?.localDocument.title).toBe('My offline task edit')
    expect(taskConflict?.remoteDocument.title).toBe('Other device task edit')
    expect((await db.notes.get(local.id))?.contentMd).toBe('Other device edit')
    expect((await db.tasks.get(localTask.id))?.title).toBe('Other device task edit')
    expect((await db.syncState.get('cloud-sync'))?.status).toBe('blocked')
  }, 15_000)

  it('batches pulled Dexie refresh notifications per entity', async () => {
    const syncDataUpdated = listenForSyncDataUpdated()

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input)
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      if (url.includes('/sync/rxdb/pull') && body.entityType === 'notes') {
        return {
          ok: true,
          json: async () => ({
            documents: [
              {
                id: 'note-remote-a',
                title: 'Remote note A',
                contentMd: 'body',
                contentJson: null,
                editorMode: 'document',
                collection: 'all-notes',
                tags: [],
                excerpt: '',
                pinned: false,
                wordCount: 0,
                charCount: 0,
                paragraphCount: 0,
                imageCount: 0,
                fileCount: 0,
                headings: [],
                backlinks: [],
                createdAt: 1,
                updatedAt: 20,
                _deleted: false,
              },
              {
                id: 'note-remote-b',
                title: 'Remote note B',
                contentMd: 'body',
                contentJson: null,
                editorMode: 'document',
                collection: 'all-notes',
                tags: [],
                excerpt: '',
                pinned: false,
                wordCount: 0,
                charCount: 0,
                paragraphCount: 0,
                imageCount: 0,
                fileCount: 0,
                headings: [],
                backlinks: [],
                createdAt: 1,
                updatedAt: 21,
                _deleted: false,
              },
            ],
            checkpoint: { updatedAt: 21, id: 'note-remote-b' },
            blobs: [],
          }),
        } as Response
      }
      if (url.includes('/sync/rxdb/pull')) {
        return {
          ok: true,
          json: async () => ({ documents: [], checkpoint: body.checkpoint ?? null, blobs: [] }),
        } as Response
      }
      return {
        ok: true,
        json: async () => ({ conflicts: [], blobs: [] }),
      } as Response
    })

    await ensureRxdbSyncReady()
    await runRxdbSyncCycle()

    const noteEvents = syncDataUpdated.mock.calls.filter(([event]) => {
      return (event as CustomEvent).detail?.topic === 'notes'
    })
    expect(noteEvents).toHaveLength(1)
  })

  it('does not emit pulled refresh notifications when Dexie data is unchanged', async () => {
    const syncDataUpdated = listenForSyncDataUpdated()

    await db.notes.put({
      id: 'note-remote',
      title: 'Remote note',
      contentMd: 'body',
      contentJson: null,
      editorMode: 'document',
      collection: 'all-notes',
      tags: [],
      excerpt: '',
      pinned: false,
      wordCount: 0,
      charCount: 0,
      paragraphCount: 0,
      imageCount: 0,
      fileCount: 0,
      headings: [],
      backlinks: [],
      deletedAt: null,
      createdAt: 1,
      updatedAt: 20,
    })

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input)
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      if (url.includes('/sync/rxdb/pull') && body.entityType === 'notes') {
        return {
          ok: true,
          json: async () => ({
            documents: [{
              id: 'note-remote',
              title: 'Remote note',
              contentMd: 'body',
              contentJson: null,
              editorMode: 'document',
              collection: 'all-notes',
              tags: [],
              excerpt: '',
              pinned: false,
              wordCount: 0,
              charCount: 0,
              paragraphCount: 0,
              imageCount: 0,
              fileCount: 0,
              headings: [],
              backlinks: [],
              deletedAt: null,
              createdAt: 1,
              updatedAt: 20,
              _deleted: false,
            }],
            checkpoint: { updatedAt: 20, id: 'note-remote' },
            blobs: [],
          }),
        } as Response
      }
      if (url.includes('/sync/rxdb/pull')) {
        return {
          ok: true,
          json: async () => ({ documents: [], checkpoint: body.checkpoint ?? null, blobs: [] }),
        } as Response
      }
      return {
        ok: true,
        json: async () => ({ conflicts: [], blobs: [] }),
      } as Response
    })

    await ensureRxdbSyncReady()
    await runRxdbSyncCycle()

    expect(syncDataUpdated.mock.calls.some(([event]) => (event as CustomEvent).detail?.topic === 'notes')).toBe(false)
  })

  it('does not loop when remote payload omits locally-defaulted fields', async () => {
    // Simulates a note whose wire payload omits fields the local normalize step
    // re-adds on read (e.g. excerpt, wordCount, charCount). Without the merge fix,
    // writeDexieEntity would see existing-with-defaults vs payload-without-defaults
    // as different, write every cycle, and dispatch a 'notes' refresh forever.
    const syncDataUpdated = listenForSyncDataUpdated()

    // Local row with all normalized defaults present (matches what list() bulkPuts).
    await db.notes.put({
      id: 'note-loop',
      title: 'Hello',
      contentMd: '',
      contentJson: null,
      editorMode: 'document',
      collection: 'all-notes',
      tags: [],
      excerpt: '',
      pinned: false,
      wordCount: 0,
      charCount: 0,
      paragraphCount: 0,
      imageCount: 0,
      fileCount: 0,
      headings: [],
      backlinks: [],
      deletedAt: null,
      createdAt: 1,
      updatedAt: 20,
    })

    // Wire payload omits the derived fields (matches real encoder behavior for
    // empty contentMd: no bodyRefs and decoder doesn't add the derived defaults).
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input)
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      if (url.includes('/sync/rxdb/pull') && body.entityType === 'notes') {
        return {
          ok: true,
          json: async () => ({
            documents: [{
              id: 'note-loop',
              title: 'Hello',
              editorMode: 'document',
              collection: 'all-notes',
              tags: [],
              pinned: false,
              deletedAt: null,
              createdAt: 1,
              updatedAt: 20,
              _deleted: false,
            }],
            checkpoint: { updatedAt: 20, id: 'note-loop' },
            blobs: [],
          }),
        } as Response
      }
      if (url.includes('/sync/rxdb/pull')) {
        return {
          ok: true,
          json: async () => ({ documents: [], checkpoint: body.checkpoint ?? null, blobs: [] }),
        } as Response
      }
      return {
        ok: true,
        json: async () => ({ conflicts: [], blobs: [] }),
      } as Response
    })

    await ensureRxdbSyncReady()
    await runRxdbSyncCycle()
    // After the first cycle settled into steady state, additional cycles must
    // not fire 'notes' refresh events again. Pre-fix this looped forever.
    syncDataUpdated.mockClear()
    await runRxdbSyncCycle()
    await runRxdbSyncCycle()

    const noteEvents = syncDataUpdated.mock.calls.filter(([event]) => (event as CustomEvent).detail?.topic === 'notes')
    expect(noteEvents).toHaveLength(0)

    // Locally-derived fields must still be there after sync, not stripped.
    const stored = await db.notes.get('note-loop')
    expect(stored?.excerpt).toBe('')
    expect(stored?.wordCount).toBe(0)
  })

  it('syncs domainEvents and projects pulled events into local timeline items', async () => {
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input)
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      if (url.includes('/sync/rxdb/pull') && body.entityType === 'domainEvents') {
        return {
          ok: true,
          json: async () => ({
            documents: [{
              id: 'event-remote',
              type: 'task.completed',
              actorId: null,
              workspaceId: null,
              occurredAt: 20,
              source: { kind: 'user' },
              subject: { domain: 'productivity', type: 'task', id: 'task-remote' },
              subjectKey: 'task:task-remote',
              related: [],
              payload: { title: 'Remote task', previousStatus: 'doing', completedAt: 20 },
              schemaVersion: 1,
              dedupeKey: 'task.completed:task-remote:20',
              createdAt: 20,
              updatedAt: 20,
              _deleted: false,
            }],
            checkpoint: { updatedAt: 20, id: 'event-remote' },
            blobs: [],
          }),
        } as Response
      }
      if (url.includes('/sync/rxdb/pull')) {
        return {
          ok: true,
          json: async () => ({ documents: [], checkpoint: body.checkpoint ?? null, blobs: [] }),
        } as Response
      }
      return {
        ok: true,
        json: async () => ({ conflicts: [], blobs: [] }),
      } as Response
    })

    await ensureRxdbSyncReady()
    await runRxdbSyncCycle()

    expect((await db.domainEvents.get('event-remote'))?.dedupeKey).toBe('task.completed:task-remote:20')
    expect((await db.timelineItems.get('tl_event-remote'))?.summary).toBe('Remote task')
  })

  it('uses only rxdb endpoints during migration sync', async () => {
    await db.projects.put({
      id: 'project-local',
      title: 'Local project',
      description: '',
      goal: '',
      status: 'active',
      priority: null,
      health: 'on-track',
      progress: 0,
      createdAt: 1,
      updatedAt: 10,
    })

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input)
      if (!url.includes('/sync/rxdb/')) throw new Error(`legacy sync endpoint called: ${url}`)
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      if (url.includes('/sync/rxdb/pull') && body.entityType === 'projects') {
        return {
          ok: true,
          json: async () => ({
            documents: [{
              id: 'project-remote',
              title: 'Remote project',
              description: '',
              goal: '',
              status: 'active',
              priority: null,
              health: 'on-track',
              progress: 0,
              createdAt: 2,
              updatedAt: 20,
              _deleted: false,
            }],
            checkpoint: { updatedAt: 20, id: 'project-remote' },
            blobs: [],
          }),
        } as Response
      }
      if (url.includes('/sync/rxdb/pull')) {
        return {
          ok: true,
          json: async () => ({ documents: [], checkpoint: body.checkpoint ?? null, blobs: [] }),
        } as Response
      }
      return {
        ok: true,
        json: async () => ({ conflicts: [], blobs: [] }),
      } as Response
    })

    await ensureRxdbSyncReady()
    await runRxdbSyncCycle()

    expect((await db.projects.get('project-local'))?.title).toBe('Local project')
    expect((await db.projects.get('project-remote'))?.title).toBe('Remote project')
    expect(fetchMock.mock.calls.every(([url]) => String(url).includes('/sync/rxdb/'))).toBe(true)
    expect(fetchMock.mock.calls.some(([, init]) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      return body.entityType === 'timelineItems'
    })).toBe(false)
  })

  it('pushes deletes as tombstones with deletedAt', async () => {
    const deletedAt = 1234
    await enqueueSyncOperation('projects', 'delete', { id: 'project-deleted', updatedAt: deletedAt, title: 'Deleted' }, deletedAt)

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input)
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      if (url.includes('/sync/rxdb/pull')) {
        return {
          ok: true,
          json: async () => ({ documents: [], checkpoint: body.checkpoint ?? null, blobs: [] }),
        } as Response
      }
      return {
        ok: true,
        json: async () => ({ conflicts: [], blobs: [] }),
      } as Response
    })

    await runRxdbSyncCycle()

    const pushCall = fetchMock.mock.calls.find(([url, init]) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      return String(url).includes('/sync/rxdb/push') && body.entityType === 'projects'
    })
    const body = JSON.parse(String(pushCall?.[1]?.body ?? '{}'))
    expect(body.rows[0].newDocumentState).toMatchObject({
      id: 'project-deleted',
      _deleted: true,
      deletedAt,
      updatedAt: deletedAt,
    })
  })

  it('pushes a task restored after delete (undo) as live, newer than its tombstone', async () => {
    const deletedAt = 2000
    await enqueueSyncOperation('tasks', 'delete', { id: 'task-undo', updatedAt: deletedAt, title: 'Undo me' } as never, deletedAt)
    await enqueueSyncOperation('tasks', 'upsert', {
      id: 'task-undo',
      title: 'Undo me',
      description: '',
      pinned: false,
      isToday: false,
      status: 'todo',
      priority: null,
      tags: [],
      subtasks: [],
      taskNoteBlocks: [],
      activityLogs: [],
      createdAt: 1000,
      updatedAt: deletedAt + 1,
    })

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input)
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      if (url.includes('/sync/rxdb/pull')) {
        return {
          ok: true,
          json: async () => ({ documents: [], checkpoint: body.checkpoint ?? null, blobs: [] }),
        } as Response
      }
      return {
        ok: true,
        json: async () => ({ conflicts: [], blobs: [] }),
      } as Response
    })

    await runRxdbSyncCycle()

    const pushedStates = fetchMock.mock.calls.flatMap(([url, init]) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      if (!String(url).includes('/sync/rxdb/push') || body.entityType !== 'tasks') return []
      return (body.rows as Array<{ newDocumentState: Record<string, unknown> }>).map((row) => row.newDocumentState)
    })
    const last = pushedStates.filter((state) => state.id === 'task-undo').at(-1)
    // The server refuses an upsert that isn't strictly newer than the tombstone.
    expect(last).toMatchObject({ id: 'task-undo', _deleted: false, updatedAt: deletedAt + 1 })
    expect(last?.deletedAt ?? null).toBeNull()
  })

  it('blocks malformed remote payloads before writing to Dexie', async () => {
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input)
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      if (url.includes('/sync/rxdb/pull') && body.entityType === 'notes') {
        return {
          ok: true,
          json: async () => ({
            documents: [{ id: 'note-bad', title: 'Bad', updatedAt: 'bad', _deleted: false }],
            checkpoint: null,
            blobs: [],
          }),
        } as Response
      }
      if (url.includes('/sync/rxdb/pull')) {
        return {
          ok: true,
          json: async () => ({ documents: [], checkpoint: body.checkpoint ?? null, blobs: [] }),
        } as Response
      }
      return {
        ok: true,
        json: async () => ({ conflicts: [], blobs: [] }),
      } as Response
    })

    await expect(runRxdbSyncCycle()).rejects.toThrow(/notes: pull returned invalid updatedAt/)
    expect(await db.notes.get('note-bad')).toBeUndefined()
    expect((await db.syncState.get('cloud-sync'))?.lastError).toContain('notes: pull returned invalid updatedAt')
  }, 15_000)

  it('blocks malformed remote domainEvents before writing to Dexie', async () => {
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input)
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      if (url.includes('/sync/rxdb/pull') && body.entityType === 'domainEvents') {
        return {
          ok: true,
          json: async () => ({
            documents: [{
              id: 'event-bad',
              type: 'task.completed',
              occurredAt: 20,
              updatedAt: 20,
              _deleted: false,
            }],
            checkpoint: null,
            blobs: [],
          }),
        } as Response
      }
      if (url.includes('/sync/rxdb/pull')) {
        return {
          ok: true,
          json: async () => ({ documents: [], checkpoint: body.checkpoint ?? null, blobs: [] }),
        } as Response
      }
      return {
        ok: true,
        json: async () => ({ conflicts: [], blobs: [] }),
      } as Response
    })

    await expect(runRxdbSyncCycle()).rejects.toThrow(/domainEvents: pull returned invalid dedupeKey/)
    expect(await db.domainEvents.get('event-bad')).toBeUndefined()
  }, 15_000)
})
