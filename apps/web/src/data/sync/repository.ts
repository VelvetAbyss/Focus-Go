import Dexie from 'dexie'
import { assertLocalDataSafeToRemove } from './safety'
import { getAuth } from '../../store/auth'
import { suppressSyncCapture } from './capture'
import { persistPendingSyncChange } from './pendingChanges'
import { LOCAL_ACCOUNT_OWNER_KEY } from '../../config/accountOwnership'
import { db } from '../db'
import { SYNC_ENTITY_TABLES, SYNC_STATE_ID, SYNC_STATUS_CHANGED_EVENT } from './constants'
import type { SyncEntityType, SyncOp, SyncPayload, SyncState, SyncStatus } from './types'

const now = () => Date.now()

const emitWindowEvent = (eventName: string) => {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new Event(eventName))
}

export const buildInitialSyncState = (): SyncState => {
  const timestamp = now()
  return {
    id: SYNC_STATE_ID,
    status: 'idle',
    lastPulledAt: null,
    lastPushedAt: null,
    lastError: null,
    firstSyncResolved: true,
    pendingFirstSync: false,
    pendingEntityPush: false,
    pendingBlobPush: false,
    missingBlobPull: false,
    migrationVersion: 3,
    restoreIntegrityStatus: 'ready',
    pendingLocalRecordCount: 0,
    pendingRemoteRecordCount: 0,
    createdAt: timestamp,
    updatedAt: timestamp,
  }
}

export const syncStateRepo = {
  async get(): Promise<SyncState> {
    return db.transaction('rw', db.syncState, async () => {
      const current = await db.syncState.get(SYNC_STATE_ID)
      if (current) return current
      const created = buildInitialSyncState()
      await db.syncState.put(created)
      return created
    })
  },
  async patch(patch: Partial<SyncState>): Promise<SyncState> {
    const next = await db.transaction('rw', db.syncState, async () => {
      const current = await this.get()
      const value: SyncState = { ...current, ...patch, id: SYNC_STATE_ID, updatedAt: now() }
      await db.syncState.put(value)
      return value
    })
    emitWindowEvent(SYNC_STATUS_CHANGED_EVENT)
    return next
  },
  async markStatus(status: SyncStatus, lastError: string | null = null) {
    return this.patch({ status, lastError })
  },
}

export const requestSyncHandoff = () => {
  const flush = () => {
    void import('./rxdb').then(({ flushPendingSyncChanges }) => flushPendingSyncChanges()).catch((error) => {
      console.error('[sync] local handoff failed; retained for retry', error)
    })
  }
  let transaction = Dexie.currentTransaction
  // Nested writes are not durable until their outer transaction commits.
  while (transaction?.parent) transaction = transaction.parent
  if (transaction) transaction.on('complete', () => Dexie.ignoreTransaction(flush))
  else flush()
}

export const enqueueSyncOperation = async <T extends SyncEntityType>(
  entityType: T,
  op: SyncOp,
  payload: SyncPayload<T>,
  deletedAt?: number | null,
) => {
  await persistPendingSyncChange(entityType, op, payload, deletedAt)
  requestSyncHandoff()
}

export const enqueueSyncOperationInBackground = <T extends SyncEntityType>(
  entityType: T,
  op: SyncOp,
  payload: SyncPayload<T>,
  deletedAt?: number | null,
) => {
  void enqueueSyncOperation(entityType, op, payload, deletedAt).catch((error) => {
    console.error(`[sync] ${entityType}/${payload.id} enqueue failed`, error)
  })
}

export const collectLocalSnapshot = async () => {
  const entries = await Promise.all(
    (Object.entries(SYNC_ENTITY_TABLES) as Array<[SyncEntityType, string]>).map(async ([entityType, tableName]) => {
      const rows = await db.table(tableName).toArray()
      return [entityType, rows] as const
    }),
  )
  return Object.fromEntries(entries) as { [K in SyncEntityType]: Array<SyncPayload<K>> }
}

export const seedOutboxFromSnapshot = async () => {
  const snapshot = await collectLocalSnapshot()
  const { reseedRxdbFromSnapshot } = await import('./rxdb')
  await reseedRxdbFromSnapshot(snapshot)
}

export const restampLocalSnapshotForRestore = async (assertCurrent?: () => void) => {
  const tableObjects = Object.values(SYNC_ENTITY_TABLES).map((name) => db.table(name))
  let timestamp = Date.now()
  await db.transaction('rw', tableObjects, async () => {
    assertCurrent?.()
    for (const tableName of Object.values(SYNC_ENTITY_TABLES)) {
      const table = db.table(tableName)
      const rows = await table.toArray()
      if (rows.length === 0) continue
      const nextRows = rows.map((row) => ({
        ...(row as Record<string, unknown>),
        updatedAt: ++timestamp,
      }))
      await table.bulkPut(nextRows)
    }
    assertCurrent?.()
  })
}

type ResetGuard = { assertCurrent: () => void; onCleared: () => void }

export const clearLocalUserData = async (allTables = false, reset?: ResetGuard) => {
  const authOwner = getAuth()?.user?.id
  const symbolicOwner = typeof authOwner === 'string' && authOwner ? authOwner : null
  // Do not close the connection until the safety check and clear succeed.
  if (!db.isOpen()) await db.open()
  const entityTableObjects = allTables ? db.tables : Object.values(SYNC_ENTITY_TABLES).map((name) => db.table(name))
  await db.transaction('rw', [...entityTableObjects, db.syncState, db.syncConflicts, db.syncBlobCache, db.taskTrash, db.pendingSyncChanges, db.localSymbolic], async () => {
    await assertLocalDataSafeToRemove(allTables)
    reset?.assertCurrent()
    suppressSyncCapture()
    if (allTables) {
      for (const table of db.tables) await table.clear()
      // An owner change while the transaction was open must roll it back.
      reset?.assertCurrent()
      return
    }
    for (const tableName of Object.values(SYNC_ENTITY_TABLES)) {
      await db.table(tableName).clear()
    }
    await db.syncState.clear()
    await db.syncBlobCache.clear()
    await db.pendingSyncChanges.clear()
    // Deleted tasks belong to the account too.
    await db.taskTrash.clear()
    if (symbolicOwner) await db.localSymbolic.where('ownerId').equals(symbolicOwner).delete()
  })
  // Failures after this commit may no longer promise that records were kept.
  reset?.onCleared()
  if (symbolicOwner) {
    const { clearAstrologySelection } = await import('../../features/astrology/useAstrologySelection')
    clearAstrologySelection(symbolicOwner)
  }
  const { resetRxdbSyncDatabase } = await import('./rxdb')
  await resetRxdbSyncDatabase(reset?.assertCurrent)
  reset?.assertCurrent()
  localStorage.removeItem(LOCAL_ACCOUNT_OWNER_KEY)
}

/** A remote wipe was attempted but a new local edit prevented the final local clear. */
export const recoverAfterInterruptedReset = async (assertCurrent?: () => void) => {
  await db.transaction('rw', [db.syncState, db.localSymbolic], async () => {
    assertCurrent?.()
    await syncStateRepo.patch({ lastCloudConfirmedAt: null, cloudConfirmedAccountId: null, status: 'error',
      pendingRemoteApplies: {}, pendingRemoteRecordCount: 0,
      lastError: 'Data reset interrupted; local records retained and full upload required' })
    const owner = getAuth()?.user?.id
    if (typeof owner === 'string' && owner) {
      for (const row of await db.localSymbolic.where('ownerId').equals(owner).toArray()) {
        if (row.kind === 'sync-meta') await db.localSymbolic.delete([owner, row.id])
        else if (!(row.kind === 'profile' && row.deleted && row.dirty === false)) {
          await db.localSymbolic.put({ ...row, dirty: true, revision: 0, pending: undefined, operationId: crypto.randomUUID() })
        }
      }
    }
    assertCurrent?.()
  })
  // Forget replication assumptions, never the durable outbox or local entities.
  // The next full cycle seeds every collection again against the now-empty server.
  const { resetRxdbSyncDatabase } = await import('./rxdb')
  await resetRxdbSyncDatabase(assertCurrent)
}
