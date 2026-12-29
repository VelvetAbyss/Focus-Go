import { isSyncAuthError, SyncAuthError } from './auth'
import { hasPendingSyncChange, pendingForAccount, type PendingSyncChange } from './pendingChanges'
import { suppressSyncCapture } from './capture'
import { createRxDatabase, removeRxDatabase, type RxCollection } from 'rxdb'
import { replicateRxCollection } from 'rxdb/plugins/replication'
import { getRxStorageDexie } from 'rxdb/plugins/storage-dexie'
import { db } from '../db'
import { createBlobMap, decodeSyncPayload, encodeSyncPayload } from './content'
import { dispatchSyncDataUpdated, SYNC_ENTITY_TABLES, SYNC_STATUS_CHANGED_EVENT } from './constants'
import { syncApi, type SyncRequestGate } from './client'
import { accountRetryAt, SYNC_RATE_LIMITED, SyncRateLimitError } from './rateLimit'
import { getAuth } from '../../store/auth'
import { LOCAL_ACCOUNT_OWNER_KEY } from '../../config/accountOwnership'
import { runDomainEventProjections } from '../events/projections'
import { getNoteListText } from '../../features/notes/model/noteListText'
import { changedSyncFields, combineIndependentEdits, generatedTitleLanguage, listOpenSyncConflicts, recordSyncConflict, syncDocumentsDiffer, syncNoteMetadataDiffer } from './conflicts'
import type { DomainEvent } from '../models/types'
import type { RemoteChange, RxdbCheckpoint, RxdbPullDocument, RxdbPushRow, SyncEntityType, SyncPayload, SyncState, SyncStatus } from './types'

const RXDB_SYNC_DB_NAME = 'focusgo-sync-rxdb'
const RXDB_SYNC_BATCH_SIZE = 100
const RXDB_SYNC_TIMEOUT_MS = 8_000
const RXDB_SYNC_PARALLEL_LIMIT = 6
const SYNC_ENTITY_TYPES = Object.keys(SYNC_ENTITY_TABLES) as SyncEntityType[]

type SyncDocument = RxdbPullDocument

let rxdbQueue = Promise.resolve()
let syncValidationErrors: string[] = []
let rxdbResetRequested = false
let cycleAccountId: string | null = null
let cycleAccessToken: string | undefined
const isCycleAccountCurrent = () => !cycleAccountId || (getAuth()?.user?.id === cycleAccountId && getAuth()?.accessToken === cycleAccessToken)
const cycleBaselines = new Map<SyncEntityType, Map<string, SyncDocument>>()

const now = () => Date.now()
const getCollectionName = (entityType: SyncEntityType) => `sync${entityType.toLowerCase()}`
const getAccountNamespace = () => {
  const id = (typeof localStorage !== 'undefined' ? localStorage.getItem(LOCAL_ACCOUNT_OWNER_KEY) : null) ?? getAuth()?.user?.id
  // Hex encoding keeps IndexedDB names portable without lossy sanitization.
  return (typeof id === 'string' && id) || (typeof id === 'number' && Number.isFinite(id))
    ? Array.from(new TextEncoder().encode(String(id)), (byte) => byte.toString(16).padStart(2, '0')).join('') : 'local'
}
const getDatabaseName = (entityType: SyncEntityType, namespace = getAccountNamespace()) => `${RXDB_SYNC_DB_NAME}-${namespace}-${entityType.toLowerCase()}`

export const extractSyncErrorMessage = (error: unknown) => {
  const nestedErrors = (error as { parameters?: { errors?: Array<{ message?: string }> } })?.parameters?.errors
  const nestedMessage = nestedErrors?.find((item) => typeof item?.message === 'string' && item.message.trim())?.message?.trim()
  if (nestedMessage) return nestedMessage
  if (error instanceof Error && error.message.trim()) return error.message
  if (typeof error === 'string' && error.trim()) return error.trim()
  return 'Sync failed'
}

const runQueued = async <T>(task: () => Promise<T>) => {
  const lockedTask = async (): Promise<T> => {
    if (typeof navigator !== 'undefined' && navigator.locks) return await navigator.locks.request(`focusgo-sync-${getAccountNamespace()}`, task)
    return await task()
  }
  const next = rxdbQueue.then(lockedTask, lockedTask)
  rxdbQueue = next.then(
    () => undefined,
    () => undefined,
  )
  return next
}

const timeoutAfter = (ms: number) => new Promise<void>((resolve) => globalThis.setTimeout(resolve, ms))

const emitWindowEvent = (eventName: string) => {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new Event(eventName))
}

const buildStatePatch = async (patch: Partial<SyncState>, finish?: { retryAt: number; full: boolean }) => {
  const next = await db.transaction('rw', [db.syncState, db.pendingSyncChanges], async () => {
    const current = await db.syncState.get('cloud-sync')
    const timestamp = now()
    const pending = await db.pendingSyncChanges.toArray()
    const pendingLocalRecordCount = new Set(pending.map(change => `${change.entityType}/${change.entityId}`)).size
    const next: SyncState = {
      status: 'idle',
      lastPulledAt: null,
      lastPushedAt: null,
      lastError: null,
      firstSyncResolved: true,
      pendingFirstSync: false,
      pendingBlobPush: false,
      missingBlobPull: false,
      migrationVersion: 3,
      restoreIntegrityStatus: 'ready',
      pendingRemoteRecordCount: 0,
      ...current,
      ...patch,
      pendingLocalRecordCount,
      pendingEntityPush: pendingLocalRecordCount > 0,
      createdAt: current?.createdAt ?? timestamp,
      id: 'cloud-sync',
      updatedAt: timestamp,
    }
    // Multiple in-flight responses may arrive in reverse order. Never
    // shorten a newer window or confirm through a concurrent tab's 429.
    if (patch.rateLimit && current?.rateLimit?.accountId === patch.rateLimit.accountId
      && current.rateLimit.retryAt > patch.rateLimit.retryAt) next.rateLimit = current.rateLimit
    if (finish) {
      if (!isCycleAccountCurrent()) throw new Error('Sync account changed')
      const retryAt = accountRetryAt(current, cycleAccountId)
      if (retryAt && retryAt !== finish.retryAt) throw new SyncRateLimitError(retryAt)
      if (retryAt) next.rateLimit = null
      if (patch.status === 'idle' && !pending.length && !next.pendingRemoteRecordCount && !next.pendingBlobPush && !next.missingBlobPull
        && (finish.full || (next.lastCloudConfirmedAt && next.cloudConfirmedAccountId === cycleAccountId))) {
        next.lastCloudConfirmedAt = timestamp
        next.cloudConfirmedAccountId = cycleAccountId
      }
    }
    await db.syncState.put(next)
    return next
  })
  emitWindowEvent(SYNC_STATUS_CHANGED_EVENT)
  return next
}

const setStatus = async (status: SyncStatus, lastError: string | null = null) =>
  buildStatePatch({ status, lastError, pendingFirstSync: false, firstSyncResolved: true, migrationVersion: 3 })

const ensureSyncStateReady = async () =>
  buildStatePatch({ firstSyncResolved: true, pendingFirstSync: false, migrationVersion: 3, restoreIntegrityStatus: 'ready' })

const collectionSchema = {
  version: 0,
  type: 'object',
  primaryKey: 'id',
  additionalProperties: true,
  properties: {
    id: { type: 'string', maxLength: 200 },
    updatedAt: { type: 'number', minimum: 0, maximum: 9999999999999 },
    _deleted: { type: 'boolean' },
  },
  required: ['id', 'updatedAt'],
} as const

// A pull can read version A just before a concurrent push replaces A with B,
// then arrive after RxDB has already recorded B as the server baseline.
// Compare both revisions, not their ordering: device clocks can disagree.
type AcceptedPushes = Map<string, RxdbPushRow>

const createConflictHandler = (entityType: SyncEntityType, accepted: AcceptedPushes) => ({
  isEqual: (left: SyncDocument, right: SyncDocument, context: string) => {
    // Only RxDB's downstream comparison of the incoming row and local fork
    // may ignore this echo. Never change upstream or conflict comparisons.
    const row = context === 'downstream-check-if-equal-1' ? accepted.get(left.id) : undefined
    if (row?.assumedMasterState && left.updatedAt === row.assumedMasterState.updatedAt
      && right.updatedAt === row.newDocumentState.updatedAt
      && !syncDocumentsDiffer(left, row.assumedMasterState, entityType)
      && !syncDocumentsDiffer(right, row.newDocumentState, entityType)) return true
    return !syncDocumentsDiffer(left, right, entityType)
  },
  resolve: async (input: { newDocumentState: SyncDocument; realMasterState: SyncDocument; assumedMasterState?: SyncDocument }) => {
    if (rxdbResetRequested || !isCycleAccountCurrent()) throw new Error('Sync account changed')
    const accountId = getAuth()?.user?.id
    if (typeof accountId !== 'string' || !accountId) {
      throw new Error('Cannot preserve sync conflict without an account ID')
    }
    if (entityType === 'notes' && typeof (input.newDocumentState as Record<string, unknown>).crdtState === 'string'
      && typeof (input.realMasterState as Record<string, unknown>).crdtState === 'string') {
      const { mergeNoteCrdtForSync } = await import('./noteCrdt')
      const result = mergeNoteCrdtForSync(input.newDocumentState, input.realMasterState, input.assumedMasterState)
      if (result) {
        const merged = result.document
        const language = generatedTitleLanguage(input.newDocumentState, input.realMasterState, input.assumedMasterState)
        const resolved = language ? {
          ...merged, title: getNoteListText({ title: '', contentMd: merged.contentMd, excerpt: '' }, language).title,
        } : merged
        if (result.review || syncNoteMetadataDiffer(input.newDocumentState, input.realMasterState, !!language)) {
          await recordSyncConflict(accountId, entityType, input.newDocumentState, input.realMasterState)
        }
        if (await writeDexieEntity(entityType, resolved as SyncDocument, input.newDocumentState)) dispatchSyncDataUpdated(entityType)
        return resolved as SyncDocument
      }
    }
    await recordSyncConflict(accountId, entityType, input.newDocumentState, input.realMasterState)
    // RxDB does not always emit received$ for a push conflict it resolves.
    // Keep the app's Dexie source aligned with the selected master state.
    if (await writeDexieEntity(entityType, input.realMasterState, input.newDocumentState)) {
      dispatchSyncDataUpdated(entityType)
    }
    return input.realMasterState
  },
})

const openCollection = async (entityType: SyncEntityType, accepted: AcceptedPushes) => {
  const database = await createRxDatabase({
    name: getDatabaseName(entityType),
    storage: getRxStorageDexie(),
    multiInstance: false,
    closeDuplicates: true,
  })
  const collectionName = getCollectionName(entityType)
  const collections = await database.addCollections({
    [collectionName]: { schema: collectionSchema, conflictHandler: createConflictHandler(entityType, accepted) },
  } as never)
  return {
    database,
    collection: collections[collectionName] as RxCollection<SyncDocument>,
  }
}

const closeDatabase = async (database: unknown) => {
  if (database && typeof (database as { close?: () => Promise<void> }).close === 'function') {
    await (database as { close: () => Promise<void> }).close()
  }
}

export const requestRxdbSyncReset = () => {
  rxdbResetRequested = true
}

const resetRxdbStorageDatabases = async (namespace = getAccountNamespace(), assertCurrent?: () => void) => {
  const storage = getRxStorageDexie()
  for (const entityType of SYNC_ENTITY_TYPES) {
    assertCurrent?.()
    await removeRxDatabase(getDatabaseName(entityType, namespace), storage, false)
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const stripUndefined = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(stripUndefined)
  if (!isRecord(value)) return value
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, nested]) => nested !== undefined)
      .map(([key, nested]) => [key, stripUndefined(nested)]),
  )
}

const recordsEqual = (left: unknown, right: unknown) =>
  JSON.stringify(stripUndefined(left)) === JSON.stringify(stripUndefined(right))

const describeSyncDocument = (entityType: SyncEntityType, document: unknown) => {
  const id = isRecord(document) && typeof document.id === 'string' ? document.id : 'unknown'
  return `${entityType}/${id}`
}

const normalizeSyncDocument = (entityType: SyncEntityType, document: unknown, source: string): SyncDocument => {
  if (!isRecord(document)) throw new Error(`${source} returned invalid ${entityType} payload`)
  if (typeof document.id !== 'string' || document.id.trim().length === 0) {
    throw new Error(`${source} returned ${entityType} payload without id`)
  }
  if (typeof document.updatedAt !== 'number' || !Number.isFinite(document.updatedAt) || document.updatedAt < 0) {
    throw new Error(`${source} returned invalid updatedAt for ${describeSyncDocument(entityType, document)}`)
  }
  if (document._deleted === true) {
    const deletedAt = typeof document.deletedAt === 'number' && Number.isFinite(document.deletedAt)
      ? document.deletedAt
      : document.updatedAt
    return { ...document, _deleted: true, deletedAt } as SyncDocument
  }
  if (entityType === 'domainEvents') {
    if (typeof document.type !== 'string' || document.type.trim().length === 0) {
      throw new Error(`${source} returned invalid type for ${describeSyncDocument(entityType, document)}`)
    }
    if (typeof document.occurredAt !== 'number' || !Number.isFinite(document.occurredAt) || document.occurredAt < 0) {
      throw new Error(`${source} returned invalid occurredAt for ${describeSyncDocument(entityType, document)}`)
    }
    if (typeof document.dedupeKey !== 'string' || document.dedupeKey.trim().length === 0) {
      throw new Error(`${source} returned invalid dedupeKey for ${describeSyncDocument(entityType, document)}`)
    }
  }
  return { ...document, _deleted: false } as SyncDocument
}

const withCollection = async <T>(entityType: SyncEntityType, task: (collection: RxCollection<SyncDocument>, accepted: AcceptedPushes) => Promise<T>) => {
  const accepted: AcceptedPushes = new Map()
  const { database, collection } = await openCollection(entityType, accepted)
  try {
    return await task(collection, accepted)
  } finally {
    await closeDatabase(database)
  }
}

const canReconcilePull = (entity: SyncEntityType): entity is 'tasks' | 'notes' | 'diaryEntries' =>
  entity === 'tasks' || entity === 'notes' || entity === 'diaryEntries'

// The RxDB fork can have advanced to the server version before a user
// finishes editing the old Dexie row. Blindly handing that local row to
// RxDB next would acknowledge and overwrite a version the user never saw.
const reconcilePendingPull = async (entity: 'tasks' | 'notes' | 'diaryEntries', remote: SyncDocument, retry?: RemoteChange) => {
  const base = cycleBaselines.get(entity)?.get(remote.id)
  const accountId = cycleAccountId
  if (!accountId || (!base && !retry)) return null
  const outbox = await db.pendingSyncChanges.where('[entityType+entityId]').equals([entity, remote.id]).toArray()
  if (outbox.some(change => change.accountId && change.accountId !== accountId)) throw new Error('Sync account changed')
  // Earlier entries can be covered by a later handoff. RxDB's regular push
  // conflict resolver owns that prefix, including any previously sent edit.
  const lastHandoff = outbox.reduce((last, change, i) => change.handedOff ? i : last, -1)
  const pending = outbox.slice(lastHandoff + 1)
  const last = pending.at(-1)
  if (!last) return null
  const current = await db.table(SYNC_ENTITY_TABLES[entity]).get(remote.id)
  const local = current ?? (last.op === 'delete' ? { ...last.payload, _deleted: true, deletedAt: last.deletedAt } : null)
  if (!local || !syncDocumentsDiffer(local, remote, entity)) return null
  if (!retry && base && !syncDocumentsDiffer(base, remote, entity)) return null
  const sameDeletion = (local._deleted && remote._deleted) ||
    (local.deletedAt && remote.deletedAt && !syncDocumentsDiffer({ ...local, deletedAt: null }, { ...remote, deletedAt: null }, entity))
  const peerRestored = last.expiredTrash && !current && !remote._deleted && !remote.deletedAt
  if (sameDeletion || peerRestored || (!retry && base && !syncDocumentsDiffer(base, local, entity) &&
    pending.every(change => change.changedFields?.every(field => field === 'updatedAt')))) {
    // A timestamp-only touch must not push the
    // superseded body back to the server. The remote page is authoritative.
    await db.pendingSyncChanges.bulkDelete(outbox.map(change => change.id!))
    return remote
  }

  // On reload the old Dexie value is gone. Only use the field names saved
  // before the crash for the exact revision they describe.
  const matching = retry && retry.updatedAt === remote.updatedAt && retry.deleted === Boolean(remote._deleted)
  const theirs = retry ? retry.fields : changedSyncFields(base!, remote, entity)
  const ours = retry ? pending.flatMap(change => change.changedFields ?? []) : changedSyncFields(base!, local, entity)
  let combined = (!retry || matching) && ours.length && theirs.length
    ? combineIndependentEdits(entity, local, remote, ours, theirs) : null
  if (!combined) {
    await recordSyncConflict(accountId, entity, local, remote)
    // Do not undo an intentional local delete. The cloud snapshot can still
    // be inspected in the conflict and the delete must still be delivered.
    if (!current) return null
    if ((entity === 'notes' || entity === 'diaryEntries') && ours.includes('deletedAt') && current.deletedAt && !remote.deletedAt && !remote._deleted) {
      // Preserve the move to Trash without replacing the peer's newer text.
      combined = { ...remote, deletedAt: current.deletedAt, updatedAt: Math.max(current.updatedAt, remote.updatedAt) + 1 }
    }
  }
  // Commit the recovery copy or merged row and queue change together. Give
  // the merge a fresh id so an older in-flight ACK cannot retire it.
  await db.pendingSyncChanges.bulkDelete(outbox.map(change => change.id!))
  if (combined) {
    const payload = { ...combined }
    delete payload._deleted
    await db.pendingSyncChanges.add({
      accountId, entityType: entity, entityId: remote.id, op: 'upsert',
      payload: payload as SyncPayload, changedFields: ours,
    })
  }
  return (combined ?? remote) as SyncDocument
}

const writeDexieEntityUnprotected = async (entityType: SyncEntityType, document: SyncDocument, expectedLocal?: SyncDocument, retry?: RemoteChange) => {
  if (rxdbResetRequested) return false
  if (!isCycleAccountCurrent()) return false
  let normalized = normalizeSyncDocument(entityType, document, 'pull')
  if (rxdbResetRequested) return false
  const pending = !expectedLocal && await hasPendingSyncChange(entityType, normalized.id)
  if (pending) {
    if (!canReconcilePull(entityType)) return false
    const resolved = await reconcilePendingPull(entityType, normalized, retry)
    if (!resolved) return false
    normalized = resolved
  }
  const tableName = SYNC_ENTITY_TABLES[entityType]
  const table = db.table(tableName)
  const baseline = cycleBaselines.get(entityType)
  if (!expectedLocal && !pending && baseline) {
    const current = await table.get(normalized.id)
    const previous = baseline.get(normalized.id)
    if (Boolean(current) !== Boolean(previous) || (current && previous && syncDocumentsDiffer(current, previous))) return false
  }
  if (expectedLocal) {
    const current = (await table.get(normalized.id)) as Record<string, unknown> | undefined
    if (!current || syncDocumentsDiffer(current, expectedLocal)) return false
  }
  if (normalized._deleted) {
    if (entityType === 'domainEvents') {
      console.error('[domain-events] ignoring remote delete for append-only event', normalized.id)
      return false
    }
    if (!(await table.get(normalized.id))) return false
    await table.delete(normalized.id)
    baseline?.delete(normalized.id)
    return true
  } else {
    const payload = { ...normalized } as Record<string, unknown>
    delete payload._deleted
    // RxDB injects collection-internal fields (_meta, _attachments, _rev) into
    // documents that flow through received$. They must not be written to Dexie
    // tables — _meta.lwt changes every cycle, which would defeat recordsEqual
    // and cause an infinite pull/dispatch loop.
    delete payload._meta
    delete payload._attachments
    delete payload._rev
    const existing = (await table.get(normalized.id)) as Record<string, unknown> | undefined
    // Merge into existing so fields the local layer adds on read (e.g. excerpt,
    // wordCount, contentMd defaults) survive a pull that doesn't carry them.
    // Without this, list() normalizes + bulkPuts defaults → next pull sees a
    // false-diff → writes again → fires dispatchSyncDataUpdated → loop.
    // A reconciled snapshot also represents removed fields. Overlaying the
    // old row here would undo a project removal and strand the outgoing edit.
    const merged: Record<string, unknown> = existing && !pending ? { ...existing, ...payload } : payload
    // A Markdown-only diary snapshot must not open the previous rich body.
    if (entityType === 'diaryEntries' && 'contentMd' in payload && !('contentJson' in payload)) delete merged.contentJson
    // A linked contact mirrors these three member fields. JSON omits cleared
    // values, so overlaying them would bring the old contact details back.
    if (entityType === 'lifePeople' && payload.sourceProjectPersonId) {
      for (const key of ['email', 'phone', 'notes']) {
        if (!(key in payload)) delete merged[key]
      }
    }
    // A fallback seed without a photo replaces the uploaded picture. Older
    // snapshots without avatar fields should leave local pictures untouched.
    if (entityType === 'projectPeople') {
      if (payload.avatarSeed && !payload.avatarBlobHash) delete merged.avatarBlobHash
      if (!payload.avatarSyncHash || payload.avatarSyncHash !== merged.avatarBlobHash) delete merged.avatarSyncHash
    }
    // A task pull is a complete snapshot. JSON omits cleared optional dates.
    // Keeping a previous local value would re-arm the timer on the next edit.
    if (entityType === 'tasks') {
      // Older peers do not know the one-way legacy migration marker.
      if (existing?.taskNoteMigratedTo && !payload.taskNoteMigratedTo) merged.taskNoteMigratedTo = existing.taskNoteMigratedTo
      // Task bodies are full snapshots, including the absence of an old
      // Markdown/JSON reference. Do not overlay old text on a blank body.
      for (const key of ['taskNoteContentMd', 'taskNoteContentJson', 'taskNoteBlocks', 'bodyRefs', 'note']) {
        if (!(key in payload)) delete merged[key]
      }
      for (const key of ['projectId', 'startDate', 'endDate', 'dueDate', 'reminderAt', 'reminderFiredAt', 'reminderSnoozedUntil']) {
        if (payload[key] == null) delete merged[key]
      }
    }
    // RxDB can omit undefined properties. A replacement body without an
    // attached CRDT must not keep the old document's collaboration state.
    if (entityType === 'notes' && 'contentMd' in payload) {
      if (!payload.crdtState) delete merged.crdtState
      if (!payload.bodyRefs) delete merged.bodyRefs
      if (existing && existing.contentMd !== payload.contentMd) {
        for (const field of ['excerpt', 'wordCount', 'charCount', 'paragraphCount', 'imageCount', 'fileCount', 'headings']) {
          if (!(field in payload)) delete merged[field]
        }
      }
    }
    if (existing && recordsEqual(existing, merged)) return false
    await table.put(merged)
    if (entityType === 'notes' && expectedLocal) {
      // Keep the resolved note and its retry payload atomic. If uploading the
      // merge fails after this transaction, the next cycle must acknowledge
      // the resolved title and body, without retiring a later independent edit.
      const pending = await db.pendingSyncChanges.where('[entityType+entityId]').equals([entityType, normalized.id]).last()
      if (pending?.id && pending.op === 'upsert' && (!pending.accountId || pending.accountId === cycleAccountId)
        && !syncDocumentsDiffer(pending.payload, expectedLocal)) {
        await db.pendingSyncChanges.update(pending.id, { payload: merged as SyncPayload })
      }
    }
    baseline?.set(normalized.id, merged as SyncDocument)
    if (entityType === 'domainEvents') await runDomainEventProjections(merged as DomainEvent)
    return true
  }
}

// Serialize the pending-check and remote apply against local task transactions.
const writeDexieEntity = (entityType: SyncEntityType, document: SyncDocument, expectedLocal?: SyncDocument, retry?: RemoteChange, tracked = false) => {
  const stores = [
    db.table(SYNC_ENTITY_TABLES[entityType]), db.pendingSyncChanges, db.timelineItems,
    ...(canReconcilePull(entityType) ? [db.syncConflicts] : []),
    ...(tracked ? [db.syncState] : []),
  ]
  return db.transaction('rw', [...new Set(stores)], async () => {
    suppressSyncCapture()
    const changed = await writeDexieEntityUnprotected(entityType, document, expectedLocal, retry)
    if (tracked && !rxdbResetRequested && isCycleAccountCurrent()) {
      // One bad row must not cause a later edit of a successfully applied
      // sibling to be compared against an obsolete recovery baseline.
      const state = await db.syncState.get('cloud-sync')
      const pending = state?.pendingRemoteApplies?.[entityType]
      if (state && pending?.changes && pending.accountId === cycleAccountId && Object.hasOwn(pending.changes, document.id)) {
        delete pending.changes[document.id]
        pending.ids = pending.ids.filter(id => id !== document.id)
        await db.syncState.update('cloud-sync', {
          pendingRemoteApplies: state.pendingRemoteApplies,
          pendingRemoteRecordCount: Math.max(0, state.pendingRemoteRecordCount - 1),
        })
      }
    }
    return changed
  })
}

// RxDB can advance its pull cursor before received$ finishes writing to Dexie.
// Record IDs before returning the page, while a storage failure can still stop
// that cursor. The resolved data stays in the account's RxDB, never in this list.
const trackRemoteApplies = (entityType: SyncEntityType, documents: SyncDocument[] | null, signal?: AbortSignal) =>
  db.transaction('rw', db.syncState, async () => {
    const state = await db.syncState.get('cloud-sync')
    if (signal?.aborted || !state || !cycleAccountId || rxdbResetRequested || !isCycleAccountCurrent()) throw new Error('Sync account changed')
    const pending = { ...state.pendingRemoteApplies }
    const previous = pending[entityType]
    if (previous && previous.accountId !== cycleAccountId) throw new Error('Local recovery belongs to another account')
    if (documents) {
      const ids = new Set(previous?.ids)
      const changes = new Map(Object.entries(previous?.changes ?? {}))
      const baseline = cycleBaselines.get(entityType)
      for (const doc of documents) {
        const base = baseline?.get(doc.id)
        const interrupted = changes.get(doc.id)
        if (interrupted) {
          // Persist the invalidation too. Another failed device write must
          // not revive the old hints for a revision with the same timestamp.
          changes.set(doc.id, { ...interrupted, fields: [] })
        } else if (canReconcilePull(entityType) && base && !ids.has(doc.id)) {
          const fields = changedSyncFields(base, doc, entityType)
          if (fields.length) changes.set(doc.id, { updatedAt: doc.updatedAt, deleted: Boolean(doc._deleted), fields })
        }
        ids.add(doc.id)
      }
      pending[entityType] = {
        accountId: cycleAccountId, ids: [...ids],
        ...(changes.size ? { changes: Object.fromEntries(changes) } : {}),
      }
    } else {
      delete pending[entityType]
    }
    await db.syncState.update('cloud-sync', {
      pendingRemoteApplies: pending,
      pendingRemoteRecordCount: Object.values(pending).reduce((count, item) => count + item.ids.length, 0),
    })
    return Object.keys(pending[entityType]?.changes ?? {})
  })

const seedCollectionFromDexie = async (entityType: SyncEntityType, collection: RxCollection<SyncDocument>) => {
  const recovery = (await db.syncState.get('cloud-sync'))?.pendingRemoteApplies?.[entityType]
  if (recovery && recovery.accountId !== getAuth()?.user?.id) throw new Error('Local recovery belongs to another account')
  const retryIds = new Set(recovery?.ids)
  const rows = await db.table(SYNC_ENTITY_TABLES[entityType]).toArray()
  cycleBaselines.set(entityType, new Map(rows.map(row => [row.id, row])))
  const missingOrStaleRows: SyncDocument[] = []
  for (const row of rows) {
    // A failed local delete must not resurrect the old row over the RxDB tombstone.
    if (retryIds.has(row.id)) continue
    const local = { ...(row as SyncPayload), _deleted: false } as SyncDocument
    const queued = await collection.findOne(local.id).exec()
    if (!queued) {
      missingOrStaleRows.push(local)
      continue
    }
    const queuedData = queued.toJSON() as SyncDocument
    if (queuedData._deleted === true || (queuedData.updatedAt ?? 0) < local.updatedAt) {
      missingOrStaleRows.push(local)
    }
  }
  if (missingOrStaleRows.length > 0) await collection.bulkUpsert(missingOrStaleRows)
  return { retryIds, interrupted: new Map(Object.entries(recovery?.changes ?? {})) }
}

const pullHandler = async (entityType: SyncEntityType, checkpoint: RxdbCheckpoint | undefined, batchSize: number, gate: SyncRequestGate, signal: AbortSignal) => {
  if (!isCycleAccountCurrent()) throw new Error('Sync account changed')
  const response = await syncApi.rxdbPull({
    entityType,
    checkpoint: checkpoint ?? null,
    limit: batchSize,
  }, gate, signal)
  const blobMap = createBlobMap(response.blobs)
  const documents: SyncDocument[] = []
  let invalidDocument = false
  await Promise.all(
    response.documents.map(async (document) => {
      try {
        const decoded = await decodeSyncPayload(entityType, document, blobMap)
        documents.push(normalizeSyncDocument(entityType, {
          ...(decoded as SyncPayload),
          _deleted: document._deleted === true,
          deletedAt: document.deletedAt,
        }, 'pull'))
      } catch (error) {
        invalidDocument = true
        syncValidationErrors.push(`${entityType}: ${extractSyncErrorMessage(error)}`)
      }
    }),
  )
  // Reject the page without advancing its checkpoint. Returning an empty page
  // lets this one-shot replication finish; the cycle reports the validation
  // error below and retries from the original cursor after repair.
  if (invalidDocument) return { documents: [], checkpoint }
  return {
    documents,
    checkpoint: response.checkpoint ?? undefined,
  }
}

const pushHandler = async (entityType: SyncEntityType, rows: Array<RxdbPushRow>, signal: AbortSignal,
  deferred: Map<string, SyncDocument>, accepted: AcceptedPushes, gate: SyncRequestGate) => {
  if (!isCycleAccountCurrent()) throw new Error('Sync account changed')
  // Snapshot operation IDs before the request: a later edit must never be ACKed
  // merely because a previous state of the same record reached the cloud.
  const outbox = (await db.pendingSyncChanges.toArray()).filter(change => change.entityType === entityType)
  const blobMap = new Map<string, Awaited<ReturnType<typeof encodeSyncPayload>>['blobs'][number]>()
  const encodedRows: Array<RxdbPushRow> = await Promise.all(
    rows.map(async (row) => {
      const encodeState = async (state: RxdbPullDocument | null) => {
        if (!state) return null
        const base = normalizeSyncDocument(entityType, state, 'push')
        const isDeleted = base._deleted === true
        const payload = { ...base, _deleted: undefined } as SyncPayload
        if (isDeleted) return { payload, blobs: [] }
        const encoded = await encodeSyncPayload(entityType, payload)
        for (const blob of encoded.blobs) blobMap.set(blob.hash, blob)
        return { payload: encoded.payload, blobs: encoded.blobs }
      }

      const nextState = await encodeState(row.newDocumentState)
      // The prior member document is only a comparison value. Replacing or
      // removing an image should neither require nor resend the old photo.
      const assumedState = entityType === 'projectPeople' && row.assumedMasterState
        ? { payload: row.assumedMasterState }
        : await encodeState(row.assumedMasterState)
      return {
        newDocumentState: {
          ...(nextState?.payload ?? row.newDocumentState),
          _deleted: row.newDocumentState._deleted === true,
        },
        assumedMasterState: assumedState
          ? {
              ...assumedState.payload,
              _deleted: row.assumedMasterState?._deleted === true,
            }
          : null,
      }
    }),
  )

  if (signal.aborted || !isCycleAccountCurrent()) throw new Error('Sync account changed')
  const response = await syncApi.rxdbPush({
    entityType,
    rows: encodedRows,
    blobs: Array.from(blobMap.values()),
  }, gate, signal)
  if (signal.aborted || !isCycleAccountCurrent()) throw new Error('Sync account changed')
  const conflictBlobMap = createBlobMap(response.blobs)
  const conflicts: SyncDocument[] = []
  await Promise.all(
    response.conflicts.map(async (document) => {
      try {
        const decoded = await decodeSyncPayload(entityType, document, conflictBlobMap)
        conflicts.push(normalizeSyncDocument(entityType, {
          ...(decoded as SyncPayload),
          _deleted: document._deleted === true,
          deletedAt: document.deletedAt,
        }, 'conflict'))
      } catch (error) {
        syncValidationErrors.push(`${entityType}: ${extractSyncErrorMessage(error)}`)
      }
    }),
  )

  if (conflicts.length !== response.conflicts.length) throw new Error(`Invalid ${entityType} conflict; outbox retained for retry`)
  for (const row of rows) {
    const conflict = conflicts.find(document => document.id === row.newDocumentState.id)
    if (signal.aborted || !isCycleAccountCurrent()) throw new Error('Sync account changed')
    if (conflict && entityType === 'notes') {
      // A rejected push is not an acknowledgment. Wait for the resolver to
      // persist the merge or recovery copy and for local writes to finish.
      deferred.set(row.newDocumentState.id, row.newDocumentState)
      continue
    }
    if (conflict) {
      const accountId = getAuth()?.user?.id
      if (!accountId) throw new Error('Cannot preserve sync conflict without an account ID')
      await recordSyncConflict(accountId, entityType, row.newDocumentState, conflict)
    } else if (row.assumedMasterState) {
      accepted.set(row.newDocumentState.id, row)
    }
    await acknowledgeOutbox(entityType, row.newDocumentState, outbox)
  }
  return conflicts
}

const acknowledgeOutbox = async (entityType: SyncEntityType, document: SyncDocument, outbox: PendingSyncChange[]) => {
    if (!isCycleAccountCurrent()) throw new Error('Sync account changed')
    const matching = []
    for (const change of outbox.filter(change => change.entityId === document.id)) {
      const original = { ...change.payload, _deleted: change.op === 'delete', ...(change.op === 'delete' ? { deletedAt: change.deletedAt } : {}) }
      let included = !syncDocumentsDiffer(original, document, entityType)
      const source = (change.payload as Record<string, unknown>).crdtState
      const target = (document as Record<string, unknown>).crdtState
      if (!included && entityType === 'notes' && change.op !== 'delete' && !document._deleted && typeof source === 'string' && typeof target === 'string') {
        const { containsNoteCrdtState } = await import('./noteCrdt')
        included = !syncNoteMetadataDiffer(original, document) && containsNoteCrdtState(target, source)
      }
      if (included) matching.push(change)
    }
    const throughId = Math.max(0, ...matching.map(change => change.id ?? 0))
    const ids = outbox.filter(change => change.entityId === document.id && (change.id ?? Infinity) <= throughId).map(change => change.id!)
    await db.pendingSyncChanges.bulkDelete(ids)
}

const syncEntity = async (entityType: SyncEntityType, gate: SyncRequestGate) =>
  withCollection(entityType, async (collection, accepted) => {
    const controller = new AbortController()
    const { retryIds, interrupted } = await seedCollectionFromDexie(entityType, collection)
    const tracked = new Set(interrupted.keys())
    let hasPulls = retryIds.size > 0
    const deferredNotes = new Map<string, SyncDocument>()
    const outboxAtStart = (await db.pendingSyncChanges.toArray()).filter(change => change.entityType === entityType)
    const replication = replicateRxCollection<SyncDocument, RxdbCheckpoint>({
      // v2 starts a fresh pull cursor so existing clients move from device
      // timestamps to the server's monotonic sequence checkpoint.
      replicationIdentifier: `focusgo-${getAccountNamespace()}-${entityType}-server-sequence-v3`,
      collection,
      deletedField: '_deleted',
      // The provider owns cycle lifetime. RxDB's non-live start() waits for
      // first success, so cancel() can queue behind it forever after an HTTP
      // failure. Start live, await in-sync here, and always cancel in finally.
      live: true,
      waitForLeadership: false,
      // Keep retryTime well above the per-cycle timeout so a single failure
      // doesn't trigger an in-cycle retry storm against a 500ing server.
      retryTime: 60_000,
      pull: {
        batchSize: RXDB_SYNC_BATCH_SIZE,
        handler: async (checkpoint: RxdbCheckpoint | undefined, batchSize: number) => {
          const page = await pullHandler(entityType, checkpoint, batchSize, gate, controller.signal)
          if (page.documents.length) {
            const updated = await trackRemoteApplies(entityType, page.documents, controller.signal)
            for (const id of updated) tracked.add(id)
            for (const { id } of page.documents) {
              // A new page can supersede a failed revision, even at an
              // identical device timestamp. Don't trust its old field hints.
              const retry = interrupted.get(id)
              if (retry) interrupted.set(id, { ...retry, fields: [] })
              retryIds.add(id)
            }
            hasPulls = true
          }
          return page
        },
      },
      push: {
        batchSize: RXDB_SYNC_BATCH_SIZE,
        handler: (rows: Array<RxdbPushRow>) => pushHandler(entityType, rows, controller.signal, deferredNotes, accepted, gate),
      },
    } as never)

    const pendingWrites: Promise<boolean>[] = []
    const queueLocalWrite = (document: SyncDocument) => {
      retryIds.delete(document.id)
      const write = writeDexieEntity(entityType, document, undefined, interrupted.get(document.id), tracked.has(document.id))
      // Observe rejection immediately while replication is still running; report it below.
      void write.catch(() => {})
      pendingWrites.push(write)
    }
    const receivedSub = replication.received$.subscribe({ next: queueLocalWrite })
    const sentSub = replication.sent$.subscribe({
      next: () => {
        void buildStatePatch({ lastPushedAt: now() }).catch(() => {})
      },
    })
    let rejectSync: ((reason?: unknown) => void) | null = null
    const errorPromise = new Promise<never>((_, reject) => {
      rejectSync = reject
    })
    const errorSub = replication.error$.subscribe({
      next: (error) => {
        rejectSync?.(error)
      },
    })
    let timeoutId: ReturnType<typeof globalThis.setTimeout> | null = null
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutId = globalThis.setTimeout(() => reject(new Error(`Sync timed out for ${entityType}`)), RXDB_SYNC_TIMEOUT_MS)
    })

    let localWriteFailed = false
    try {
      await Promise.race([
        replication.awaitInSync(),
        errorPromise,
        timeoutPromise,
      ])
      if (retryIds.size) {
        // A crash can happen before or after RxDB commits a page. Let replication
        // catch up first, then use its conflict-resolved value, including tombstones.
        const missing = [...retryIds]
        const documents = await collection.storageInstance.findDocumentsById(missing, true)
        if (documents.length !== missing.length) throw new Error(`Local ${entityType} recovery incomplete`)
        for (const document of documents) queueLocalWrite(document)
      }
      for (const id of new Set(outboxAtStart.map(change => change.entityId))) {
        const confirmed = await collection.findOne(id).exec()
        if (confirmed) await acknowledgeOutbox(entityType, confirmed.toJSON() as SyncDocument, outboxAtStart)
      }
    } finally {
      controller.abort()
      if (timeoutId) globalThis.clearTimeout(timeoutId)
      receivedSub.unsubscribe()
      sentSub.unsubscribe()
      errorSub.unsubscribe()
      // Flush Dexie writes with a safety timeout — guards against db.close() leaving ops hanging.
      // During app reset, do not wait on or issue more Dexie writes because the local DB
      // is being closed and deleted by the settings reset flow.
      let writesTimedOut = false
      let writeTimer: ReturnType<typeof setTimeout> | undefined
      const writeResults = rxdbResetRequested
        ? []
        : await Promise.race([
            Promise.allSettled(pendingWrites),
            new Promise<PromiseSettledResult<boolean>[]>(resolve => { writeTimer = globalThis.setTimeout(() => { writesTimedOut = true; resolve([]) }, 5_000) }),
          ])
      clearTimeout(writeTimer)
      localWriteFailed = writesTimedOut || writeResults.some(result => result.status === 'rejected')
      if (!rxdbResetRequested && writeResults.some((result) => result.status === 'fulfilled' && result.value)) {
        dispatchSyncDataUpdated(entityType)
      }
      if (!rxdbResetRequested && !localWriteFailed && pendingWrites.length > 0) {
        await buildStatePatch({ lastPulledAt: now(), missingBlobPull: false }).catch(() => {})
      }
      await Promise.race([replication.cancel(), timeoutAfter(2_000)])
      cycleBaselines.delete(entityType)
    }
    if (!rxdbResetRequested && localWriteFailed) throw new Error(`Local ${entityType} save failed; cloud confirmation withheld`)
    if (rxdbResetRequested) return
    if (hasPulls) await trackRemoteApplies(entityType, null)
    for (const note of deferredNotes.values()) await acknowledgeOutbox(entityType, note, outboxAtStart)
  })

const handoffPendingSyncChanges = async () => {
  const accountId = getAuth()?.user?.id
  if (!accountId) return
  const recovery = (await db.syncState.get('cloud-sync'))?.pendingRemoteApplies
  if (Object.values(recovery ?? {}).some(item => item.accountId !== accountId)) {
    throw new Error('Local recovery belongs to another account')
  }
  const changes = await pendingForAccount(accountId)
  const latest = new Map(changes.map(change => [`${change.entityType}/${change.entityId}`, change]))
  for (const { id, entityType, op, payload, deletedAt } of latest.values()) {
    // Let the interrupted pull reach Dexie before replacing its fork.
    if (Object.hasOwn(recovery?.[entityType]?.changes ?? {}, payload.id)) continue
    await withCollection(entityType, async (collection) => {
      const current = op === 'upsert' ? await db.table(SYNC_ENTITY_TABLES[entityType]).get(payload.id) : null
      const source = current ?? payload
      const timestamp = deletedAt ?? source.updatedAt
      await collection.upsert({
        ...source,
        updatedAt: timestamp,
        ...(op === 'delete' ? { deletedAt: timestamp } : {}),
        _deleted: op === 'delete',
      })
    })
    await db.pendingSyncChanges.update(id!, { handedOff: true })
  }
}

// Serialize automatic task writes with pulls, including in other tabs.
// The write schedules its own outbox handoff after the transaction commits.
export const runBetweenSyncCycles = runQueued

export const flushPendingSyncChanges = () => runQueued(handoffPendingSyncChanges)

export const ensureRxdbSyncReady = async () =>
  runQueued(async () => {
    await ensureSyncStateReady()
    syncValidationErrors = []
  })

export const runRxdbSyncCycle = async (requestedEntities?: SyncEntityType[], retryTicket?: number) =>
  runQueued(async () => {
    cycleAccountId = getAuth()?.user?.id ?? null
    cycleAccessToken = getAuth()?.accessToken
    await handoffPendingSyncChanges()
    const ready = await ensureSyncStateReady()
    syncValidationErrors = []

    if (!getAuth()?.accessToken) {
      const error = new SyncAuthError()
      await setStatus('error', error.message)
      throw error
    }

    // Check after acquiring the account lock: a different tab may have
    // received a 429 or already completed the scheduled retry while we waited.
    const retryAt = accountRetryAt(ready, cycleAccountId)
    if (retryAt > now()) throw new SyncRateLimitError(retryAt)
    if (retryTicket && (retryTicket !== retryAt || ready.rateLimit?.claimed)) return false
    // Claim a single automatic attempt, even if the next failure is a 5xx.
    // Keep the marker for a full catch-up on the next ordinary cycle.
    if (retryAt && !ready.rateLimit?.claimed) {
      const claimed = await db.transaction('rw', db.syncState, async () => {
        const current = await db.syncState.get('cloud-sync')
        if (!current?.rateLimit || accountRetryAt(current, cycleAccountId) !== retryAt || current.rateLimit.claimed) return false
        await db.syncState.update('cloud-sync', { rateLimit: { ...current.rateLimit, claimed: true } })
        return true
      })
      if (!claimed) return false
    }

    // No remote request can succeed in a known-offline browser. Keep RxDB's local
    // queue intact and let the provider's online event retry it on reconnect.
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const message = 'Sync paused while offline'
      await setStatus('error', message)
      throw new Error(message)
    }

    const owner = cycleAccountId
    let persistedUntil = 0
    const gate: SyncRequestGate = {
      blocked: false, retryAt: 0,
      async onLimit(until) {
        if (!owner || getAuth()?.user?.id !== owner || rxdbResetRequested) return
        // Persist before RxDB wraps the error, including if the tab reloads
        // while the other workers are still draining.
        await buildStatePatch({ status: 'error', lastError: SYNC_RATE_LIMITED, rateLimit: { accountId: owner, retryAt: until } })
        persistedUntil = Math.max(persistedUntil, until)
      },
    }
    await setStatus('syncing')
    const entityErrors: string[] = []
    let authFailed = false

    // Process entities in parallel using a bounded worker pool.
    // Each worker pulls from the shared queue until it is empty, so we never
    // open more than RXDB_SYNC_PARALLEL_LIMIT databases at once while still
    // keeping all workers busy.
    const dirty = (await db.pendingSyncChanges.toArray()).map(change => change.entityType)
    const recovery = (await db.syncState.get('cloud-sync'))?.pendingRemoteApplies
    for (const type of SYNC_ENTITY_TYPES) if (recovery?.[type]) dirty.push(type)
    // A failed pull may not have returned any documents. A change-only
    // cycle cannot establish confirmation for the skipped collections.
    const queue = requestedEntities && !retryAt
      ? [...new Set([...requestedEntities, ...dirty])].filter(entity => SYNC_ENTITY_TYPES.includes(entity))
      : [...SYNC_ENTITY_TYPES]
    const runWorker = async () => {
      while (queue.length > 0) {
        if (rxdbResetRequested || authFailed || gate.blocked) return
        const entityType = queue.shift()
        if (!entityType) return
        try {
          await syncEntity(entityType, gate)
        } catch (error) {
          if (isSyncAuthError(error)) authFailed = true
          else entityErrors.push(`${entityType}: ${extractSyncErrorMessage(error)}`)
        }
      }
    }

    await Promise.all(
      Array.from({ length: Math.min(RXDB_SYNC_PARALLEL_LIMIT, SYNC_ENTITY_TYPES.length) }, runWorker),
    )

    if (rxdbResetRequested) return

    // Retry a failed state write before relying on the durable deadline.
    if (gate.retryAt > persistedUntil) await gate.onLimit(gate.retryAt)
    if (authFailed) {
      const error = new SyncAuthError()
      await setStatus('error', error.message)
      throw error
    }
    if (gate.retryAt) throw new SyncRateLimitError(gate.retryAt)
    const errors = [...new Set([...entityErrors, ...syncValidationErrors])]
    if (errors.length > 0) {
      const message = errors.join('; ')
      await setStatus('error', message)
      throw new Error(message)
    }
    const accountId = getAuth()?.user?.id
    const openConflicts = typeof accountId === 'string' && accountId
      ? await listOpenSyncConflicts(accountId)
      : []
    if (!isCycleAccountCurrent()) throw new Error('Sync account changed')
    // Clear the consumed deadline and update confirmation in one transaction.
    await buildStatePatch(openConflicts.length ? {
      status: 'blocked',
      lastError: `${openConflicts.length} sync conflict${openConflicts.length === 1 ? '' : 's'} need review`,
    } : { status: 'idle', lastError: null }, { retryAt, full: !requestedEntities || !!retryAt })
  })

export const enqueueRxdbSyncChange = async <T extends SyncEntityType>(
  entityType: T,
  op: 'upsert' | 'delete',
  payload: SyncPayload<T>,
  deletedAt?: number | null,
) =>
  runQueued(async () => {
    await ensureSyncStateReady()
    await withCollection(entityType, async (collection) => {
      await seedCollectionFromDexie(entityType, collection)
      const timestamp = deletedAt ?? ('updatedAt' in payload && typeof payload.updatedAt === 'number' ? payload.updatedAt : now())
      await collection.upsert({
        ...(payload as SyncPayload),
        updatedAt: timestamp,
        ...(op === 'delete' ? { deletedAt: timestamp } : {}),
        _deleted: op === 'delete',
      })
    })
  })

export const reseedRxdbFromSnapshot = async (snapshot: { [K in SyncEntityType]: Array<SyncPayload<K>> }) =>
  runQueued(async () => {
    requestRxdbSyncReset()
    try {
      await db.pendingSyncChanges.clear()
      await resetRxdbStorageDatabases()
    } finally {
      rxdbResetRequested = false
    }
    for (const entityType of SYNC_ENTITY_TYPES) {
      await withCollection(entityType, async (collection) => {
        const rows = snapshot[entityType]
        if (rows.length === 0) return
        await collection.bulkUpsert(rows.map((row) => ({ ...row, _deleted: false })))
      })
    }
  })

export const resetRxdbSyncDatabase = async (assertCurrent?: () => void) => {
  // Never switch the cleanup target while waiting in the queue or between collections.
  const namespace = getAccountNamespace()
  assertCurrent?.()
  requestRxdbSyncReset()
  return runQueued(async () => {
    try {
      await resetRxdbStorageDatabases(namespace, assertCurrent)
    } finally {
      rxdbResetRequested = false
    }
  })
}
