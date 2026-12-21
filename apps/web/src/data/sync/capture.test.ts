import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '../db'
import { focusRepo } from '../repositories/focusRepo'
import { SYNC_ENTITY_TABLES } from './constants'
import { suppressSyncCapture } from './capture'
import { createDexieDatabaseService } from '../services/DexieDatabaseService'

// Keep the captured rows available for inspection instead of draining to the network queue.
vi.mock('./repository', () => ({
  requestSyncHandoff: vi.fn(),
  enqueueSyncOperationInBackground: vi.fn(),
  enqueueSyncOperation: async (...args: Parameters<typeof import('./pendingChanges').persistPendingSyncChange>) =>
    (await import('./pendingChanges')).persistPendingSyncChange(...args),
}))

beforeEach(async () => { await db.delete({ disableAutoOpen: false }); await db.open() })

describe('atomic local sync capture', () => {
  it.each(Object.entries(SYNC_ENTITY_TABLES))('captures %s mutations and deletions without repository enqueue calls', async (entityType, tableName) => {
    const table = db.table(tableName)
    await table.put({ id: 'record', updatedAt: 1, title: 'Original' })
    await table.update('record', { updatedAt: 2, title: 'Edited' })
    await table.delete('record')
    db.close(); await db.open()
    const entries = await db.pendingSyncChanges.toArray()
    expect(entries.map(entry => entry.op)).toEqual(['upsert', 'upsert', 'delete'])
    expect(entries.every(entry => entry.entityType === entityType)).toBe(true)
    expect(entries[1].payload).toMatchObject({ title: 'Edited' })
    expect(entries[2].deletedAt).toBeGreaterThan(2)
  })

  it('captures note changes once with their own changed fields, including trash and restore', async () => {
    const { notes } = createDexieDatabaseService()
    const note = await notes.create({ title: 'Plan', contentMd: 'Draft' })
    await notes.update(note.id, { title: 'New plan' })
    await notes.softDelete(note.id)
    await notes.restore(note.id)
    await notes.hardDelete(note.id)
    const rows = await db.pendingSyncChanges.where('[entityType+entityId]').equals(['notes', note.id]).toArray()
    expect(rows.map(row => row.op)).toEqual(['upsert', 'upsert', 'upsert', 'upsert', 'delete'])
    expect(rows[1].changedFields).toContain('title')
    expect(rows[1].changedFields).not.toContain('contentMd')
    expect(rows[2].changedFields).toContain('deletedAt')
    expect(rows[3].payload).toMatchObject({ title: 'New plan', contentMd: 'Draft', deletedAt: null })
  })

  it('records each task mutation once and rolls the task and event back on interruption', async () => {
    const { tasks } = createDexieDatabaseService()
    const task = await tasks.add({ title: 'Captured once', priority: null, status: 'todo' })
    await tasks.update({ ...task, title: 'Changed' })
    await tasks.updateStatus(task.id, 'done')
    await tasks.remove(task.id)
    const rows = await db.pendingSyncChanges.where('[entityType+entityId]').equals(['tasks', task.id]).toArray()
    expect(rows.map(row => row.op)).toEqual(['upsert', 'upsert', 'upsert', 'delete'])
    expect(rows[2].payload).toMatchObject({ title: 'Changed', status: 'done' })
    expect(rows[3].deletedAt).toBeGreaterThan(0)

    const before = [await db.pendingSyncChanges.count(), await db.domainEvents.count()]
    await expect(db.transaction('rw', db.tasks, db.domainEvents, db.pendingSyncChanges, async () => {
      await tasks.add({ title: 'Interrupted', priority: null, status: 'todo' })
      throw new Error('interrupted')
    })).rejects.toThrow('interrupted')
    expect(await db.tasks.count()).toBe(0)
    expect([await db.pendingSyncChanges.count(), await db.domainEvents.count()]).toEqual(before)
  })

  it('rolls back the session, event and outbox when the timer write fails, then retries once', async () => {
    const timer = { status: 'running' as const, durationMinutes: 15, remainingSeconds: 900 }
    const put = vi.spyOn(db.focusSettings, 'put').mockImplementationOnce(() => { throw new Error('write interrupted') })
    try {
      await expect(focusRepo.startTimer(timer)).rejects.toThrow('write interrupted')
    } finally {
      put.mockRestore()
    }
    expect(await db.focusSessions.count()).toBe(0)
    expect(await db.domainEvents.count()).toBe(0)
    expect(await db.pendingSyncChanges.count()).toBe(0)
    expect(await focusRepo.getTimer()).toBeNull()

    const next = await focusRepo.startTimer(timer)
    expect(await focusRepo.getTimer()).toMatchObject(next)
    expect(await db.focusSessions.toArray()).toMatchObject([{ id: next.activeSessionId, status: 'active' }])
    expect(await db.domainEvents.toArray()).toMatchObject([{ type: 'focus.started' }])
    const queued = await db.pendingSyncChanges.where('entityType').equals('focusSessions').toArray()
    expect(queued).toMatchObject([{ entityId: next.activeSessionId, op: 'upsert' }])
  })

  it('queues exactly one change per focus session transition, alongside its event', async () => {
    const { focusSessions } = createDexieDatabaseService()
    const session = await focusSessions.start({ plannedMinutes: 15 })
    await focusSessions.complete(session.id, { actualMinutes: 15 })
    const rows = await db.pendingSyncChanges.where('[entityType+entityId]').equals(['focusSessions', session.id]).toArray()
    expect(rows.map(row => row.op)).toEqual(['upsert', 'upsert'])
    expect(rows[0].payload).toMatchObject({ status: 'active', plannedMinutes: 15 })
    expect(rows[1].payload).toMatchObject({ status: 'completed', actualMinutes: 15 })
    expect((await db.domainEvents.toArray()).map(event => event.type).sort()).toEqual(['focus.completed', 'focus.started'])
  })

  it('rolls back notes and outbox together on interruption, even when caller did not include outbox in scope', async () => {
    await expect(db.transaction('rw', db.notes, async () => {
      await db.notes.put({ id: 'n', updatedAt: 1 } as never)
      throw new Error('interrupted')
    })).rejects.toThrow('interrupted')
    expect(await db.notes.count()).toBe(0)
    expect(await db.pendingSyncChanges.count()).toBe(0)
  })

  it('captures range deletes and skips identical writes', async () => {
    const row = { id: 'n', updatedAt: 1 }
    await db.notes.put(row as never)
    await db.notes.put(row as never)
    expect(await db.pendingSyncChanges.count()).toBe(1)
    await db.notes.clear()
    expect((await db.pendingSyncChanges.toArray()).map(entry => entry.op)).toEqual(['upsert', 'delete'])
  })

  it('keeps only a minimal tombstone when permanently deleting private note bodies', async () => {
    await db.notes.put({ id: 'n', title: 'Private', contentMd: 'private body', crdtState: 'private state', updatedAt: 1 } as never)
    await db.notes.delete('n')
    const deletion = (await db.pendingSyncChanges.toArray()).find(change => change.op === 'delete')
    expect(deletion?.payload).toMatchObject({ id: 'n', title: 'Private' })
    expect(deletion?.payload).not.toHaveProperty('contentMd')
    expect(deletion?.payload).not.toHaveProperty('crdtState')
  })

  it('does not echo remote writes or account reset, but captures the next local write', async () => {
    await db.transaction('rw', db.notes, async () => {
      suppressSyncCapture()
      await db.notes.put({ id: 'remote', updatedAt: 1 } as never)
    })
    expect(await db.pendingSyncChanges.count()).toBe(0)
    await db.notes.update('remote', { updatedAt: 2 })
    expect(await db.pendingSyncChanges.count()).toBe(1)
  })
})
