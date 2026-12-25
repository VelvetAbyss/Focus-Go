import type { IDatabaseService } from '@focus-go/core'
import { db } from '../db'
import { getAuth } from '../../store/auth'
import type { DiaryEntry, TaskItem } from '../models/types'
import { createDexieDatabaseService } from './DexieDatabaseService'
import { createIPCDatabaseService, type ElectronDatabaseApi } from './IPCDatabaseService'

const getElectronApi = (): ElectronDatabaseApi | undefined =>
  typeof window === 'undefined' ? undefined : window.electronAPI

export const resolveDatabaseService = (
  electronApi: ElectronDatabaseApi | undefined = getElectronApi()
): IDatabaseService => {
  if (electronApi?.invokeDb) {
    return createIPCDatabaseService(electronApi)
  }
  return createDexieDatabaseService()
}

const api = getElectronApi()
export const dbService: IDatabaseService = resolveDatabaseService(api)

// Only the local adapter can group its writes in this IndexedDB transaction.
export const withFocusStartTransaction = <T>(write: () => Promise<T>) =>
  api?.invokeDb ? write() : db.transaction('rw', db.focusSessions, db.domainEvents, db.focusSettings, write)

// Only the local service can serialize an edit with the row, the sync
// capture and the event that proves a particular recovery was committed.
export const withDiarySnapshot = <T>(
  id: string,
  copyId: string | null,
  apply: (current?: DiaryEntry, copy?: DiaryEntry, incoming?: boolean, committed?: boolean) => Promise<T>,
) => {
  if (api?.invokeDb) return dbService.diary.list().then(rows =>
    apply(rows.find(row => row.id === id), rows.find(row => row.id === copyId)))
  return db.transaction('rw', [db.diaryEntries, db.domainEvents, db.pendingSyncChanges, db.syncState], async () => {
    const current = await db.diaryEntries.get(id)
    const copy = copyId ? await db.diaryEntries.get(copyId) : undefined
    const pending = (await db.syncState.get('cloud-sync'))?.pendingRemoteApplies?.diaryEntries
    const event = copyId ? await db.domainEvents.where('dedupeKey').equals('diary.created:' + copyId).first() : undefined
    return apply(current, copy, pending?.ids.includes(id), event?.subject.id === copyId)
  })
}

// A timer must never recreate a deleted row or overwrite a newer task.
// Read and apply in the same local transaction, including automatic outbox
// capture and completion events. The legacy IPC adapter only offers list().
export const withCurrentTask = async <T>(
  id: string,
  source: 'edit' | 'reminder' | 'status',
  apply: (task: TaskItem) => Promise<T>,
) => {
  if (api?.invokeDb) {
    const current = (await dbService.tasks.list()).find(task => task.id === id)
    return current ? apply(current) : undefined
  }
  const account = getAuth()?.user?.id
  let recovering = false
  // Reopening a recurring task may remove its untouched successor and note links.
  const tables = [db.tasks, db.pendingSyncChanges, db.domainEvents, db.syncState]
  const write = () => db.transaction('rw', source === 'status' ? [...tables, db.taskNoteLinks] : tables, async () => {
    if (account !== getAuth()?.user?.id) return
    // After an interrupted pull the durable row may still be the old one.
    const recovery = (await db.syncState.get('cloud-sync'))?.pendingRemoteApplies?.tasks
    if (recovery?.ids.includes(id)) {
      recovering = true
      return
    }
    const current = await db.tasks.get(id)
    return current ? apply(current) : undefined
  })
  // Keep typing local-first, even with a slow network. Only defer user
  // edits if this exact row is already being replaced by a remote snapshot.
  if (!account || source !== 'reminder') {
    const result = await write()
    if (!account || !recovering) return result
  }
  const { runBetweenSyncCycles } = await import('../sync/rxdb')
  return runBetweenSyncCycles(write)
}

// A linked project move must either move every selected date or leave the whole group alone.
export const withTaskSchedule = async <T>(work: (pending: ReadonlySet<string>) => Promise<T>): Promise<T> => {
  if (api?.invokeDb) throw Error('Atomic task updates unavailable')
  const account = getAuth()?.user?.id
  return db.transaction('rw', [db.tasks, db.pendingSyncChanges, db.domainEvents, db.syncState], async () => {
    const pending = (await db.syncState.get('cloud-sync'))?.pendingRemoteApplies?.tasks
    if (account !== getAuth()?.user?.id) throw Error('Account changed')
    const result = await work(new Set(pending?.ids ?? []))
    if (account !== getAuth()?.user?.id) throw Error('Account changed')
    return result
  })
}

export const readScheduledTasks = (): Promise<TaskItem[]> =>
  api?.invokeDb ? dbService.tasks.list() : db.tasks.orderBy('reminderAt').toArray()
