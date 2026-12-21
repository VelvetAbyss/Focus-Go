import type { IDatabaseService } from '@focus-go/core'
import { db } from '../db'
import { getAuth } from '../../store/auth'
import type { TaskItem } from '../models/types'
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

// A timer must never recreate a deleted row or overwrite a newer task.
// Read and apply in the same local transaction, including automatic outbox
// capture and completion events. The legacy IPC adapter only offers list().
export const withCurrentTask = async <T>(
  id: string,
  source: 'edit' | 'reminder',
  apply: (task: TaskItem) => Promise<T>,
) => {
  if (api?.invokeDb) {
    const current = (await dbService.tasks.list()).find(task => task.id === id)
    return current ? apply(current) : undefined
  }
  const account = getAuth()?.user?.id
  let recovering = false
  const write = () => db.transaction('rw', [db.tasks, db.pendingSyncChanges, db.domainEvents, db.syncState], async () => {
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
  if (!account || source === 'edit') {
    const result = await write()
    if (!account || !recovering) return result
  }
  const { runBetweenSyncCycles } = await import('../sync/rxdb')
  return runBetweenSyncCycles(write)
}

export const readScheduledTasks = (): Promise<TaskItem[]> =>
  api?.invokeDb ? dbService.tasks.list() : db.tasks.orderBy('reminderAt').toArray()
