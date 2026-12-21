import type { IDatabaseService } from '@focus-go/core'
import { db } from '../db'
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
