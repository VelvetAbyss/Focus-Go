import { LOCAL_ACCOUNT_OWNER_KEY } from '../../config/accountOwnership'
import { db } from '../../data/db'
import { DB_NAME, DB_VERSION, TABLES } from '../../data/db/schema'
import { prepareAppUpdate } from '../../shared/runtime/updateLifecycle'
import { getAuth } from '../../store/auth'

// Tie the download to the original panel and account, including the time
// spent flushing editors, loading the ZIP code and compressing the file.
export const downloadDeviceBackup = async (button: HTMLButtonElement): Promise<'success' | 'failed'> => {
  const accountId = getAuth()?.user?.id
  try {
    const owner = localStorage.getItem(LOCAL_ACCOUNT_OWNER_KEY)
    const current = () => button.isConnected && getAuth()?.user?.id === accountId &&
      localStorage.getItem(LOCAL_ACCOUNT_OWNER_KEY) === owner && (!owner || owner === accountId)
    const backup = await import('../../shared/backup/localBackup')
    if (!current()) return 'failed'
    await prepareAppUpdate()
    if (!current()) return 'failed'
    const tableNames = Object.values(TABLES)
    const snapshot = await backup.exportLocalBackup({
      db: backup.createTableDatabaseAdapter(db, tableNames),
      storage: backup.createBrowserStorageAdapter(localStorage),
      tableNames, dbName: DB_NAME, dbVersion: DB_VERSION,
    })
    if (!current()) return 'failed'
    const download = await backup.createBackupDownload(snapshot)
    if (!current()) {
      URL.revokeObjectURL(download.url)
      return 'failed'
    }
    backup.downloadBackupFile(download)
    return 'success'
  } catch {
    return 'failed'
  }
}
