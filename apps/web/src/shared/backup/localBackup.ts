import JSZip from 'jszip'
import { isNoteJournal, noteJournalForBackup, unsavedNoteEdits } from '../../features/notes/model/unsavedNoteEdits'
import { canTransferDiaryJournal, isDiaryJournal, unsavedDiaryEdits } from '../../features/diary/unsavedDiaryEdits'
import { collectBlobRefs, createBlobMap, encodeSyncPayload, decodeSyncPayload, encodeBackupBlobBytes } from '../../data/sync/content'
import { SYNC_ENTITY_TABLES } from '../../data/sync/constants'
import { suppressSyncCapture } from '../../data/sync/capture'
import { buildInitialSyncState } from '../../data/sync/repository'
import { accountRetryAt, SYNC_RATE_LIMITED } from '../../data/sync/rateLimit'
import type { SyncEntityType, SyncState, SyncWireBlob } from '../../data/sync/types'
import { PERSONAL_API_KEY_STORAGE_KEYS } from '../integrations/personalApiKeys'
import { LOCAL_ACCOUNT_OWNER_KEY } from '../../config/accountOwnership'
import { getAuth } from '../../store/auth'
import { TABLES } from '../../data/db/schema'

export const LOCAL_BACKUP_FORMAT = 'focus-go-local-backup'
export const LOCAL_BACKUP_V2_FORMAT = 'focus-go-local-backup-v2'
export const LOCAL_BACKUP_SCHEMA_VERSION = 2
export const PROTECTED_STORAGE_KEYS = new Set([
  'auth',
  // Account identity and pending profile uploads must not travel in document backups.
  'focus_go.userProfile.v1',
  'focusgo.accountProfile.v1',
  LOCAL_ACCOUNT_OWNER_KEY,
  'oauth_state',
  'pkce_verifier',
  'focusgo:symbolic-reset',
  ...Object.values(PERSONAL_API_KEY_STORAGE_KEYS),
])

// Account-scoped view preferences stay on this device and never cross backup owners.
const isProtectedStorageKey = (key: string) => PROTECTED_STORAGE_KEYS.has(key) || key.startsWith('focusgo:astrology-selection:')
const keepLocalEntry = (key: string) => isProtectedStorageKey(key) || isDiaryJournal(key) || isNoteJournal(key)

type SerializablePrimitive = string | number | boolean | null
type SerializedBlob = {
  __type: 'blob'
  mimeType: string
  base64: string
}

type SerializableValue =
  | SerializablePrimitive
  | SerializedBlob
  | SerializableValue[]
  | { [key: string]: SerializableValue | undefined }

type LegacyLocalBackupPayload = {
  format: typeof LOCAL_BACKUP_FORMAT
  schemaVersion: number
  createdAt: number
  db: {
    name: string
    version: number
    tables: Record<string, SerializableValue[]>
  }
  localStorage: Record<string, string>
}

type LocalBackupManifest = {
  format: typeof LOCAL_BACKUP_V2_FORMAT
  schemaVersion: number
  createdAt: number
  db: {
    name: string
    version: number
    tables: Record<string, SerializableValue[]>
  }
  blobs: Record<string, Omit<SyncWireBlob, 'hash' | 'dataBase64'>>
}

export type LocalBackupPayload = {
  manifest: LocalBackupManifest
  localStorage: Record<string, string>
  blobs: Record<string, SyncWireBlob>
}

export type ParsedLocalBackup = LocalBackupPayload | LegacyLocalBackupPayload
export class IncompleteBackupError extends Error {
  constructor() { super('Missing backup content') }
}
export type BackupDownload = {
  blob: Blob
  url: string
  fileName: string
}

export type LocalBackupDatabaseAdapter = {
  exportTables: (tableNames: string[]) => Promise<Record<string, unknown[]>>
  replaceTables: (tables: Record<string, unknown[]>) => Promise<void>
}

export type LocalBackupStorageAdapter = {
  readAll: () => Record<string, string>
  replaceAll: (entries: Record<string, string>) => void
}

type TableLike = {
  toArray: () => Promise<unknown[]>
  clear: () => Promise<void>
  bulkPut: (rows: readonly unknown[]) => Promise<unknown>
}

type TableDatabaseLike = {
  table: (name: string) => TableLike
  transaction?: (mode: 'rw', tableNames: string[], work: () => Promise<void>) => Promise<void>
}

type StorageLike = Pick<Storage, 'length' | 'key' | 'getItem' | 'removeItem' | 'setItem'>

export class EditorChangedDuringRestoreError extends Error {
  constructor() { super('Editors changed after the safety backup') }
}

// Kept only for the duration of a restore. The ZIP uses transport versions
// of notes, so compare the original rows, including edits with equal timestamps.
export type EditorSnapshot = Map<string, unknown[]>

type ExportOptions = {
  editorSnapshot?: EditorSnapshot
  db: LocalBackupDatabaseAdapter
  storage: LocalBackupStorageAdapter
  tableNames: string[]
  dbName: string
  dbVersion: number
  createdAt?: number
}

type ImportOptions = {
  db: LocalBackupDatabaseAdapter
  storage: LocalBackupStorageAdapter
  tableNames: string[]
  isCurrent?: () => boolean
  assertAccount?: () => void
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Blob)

const isSerializedBlob = (value: unknown): value is SerializedBlob =>
  isPlainObject(value) &&
  value.__type === 'blob' &&
  typeof value.mimeType === 'string' &&
  typeof value.base64 === 'string'

const bytesToBase64 = (bytes: Uint8Array) => {
  let binary = ''
  for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index])
  return btoa(binary)
}

const base64ToBytes = (base64: string) => {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

const serializeValue = async (value: unknown): Promise<SerializableValue> => {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value
  }

  if (value instanceof Blob) {
    const bytes = new Uint8Array(await value.arrayBuffer())
    return {
      __type: 'blob',
      mimeType: value.type,
      base64: bytesToBase64(bytes),
    }
  }

  if (Array.isArray(value)) {
    return Promise.all(value.map((item) => serializeValue(item)))
  }

  if (isPlainObject(value)) {
    const entries = await Promise.all(
      Object.entries(value).map(async ([key, nested]) => [key, await serializeValue(nested)] as const),
    )
    return Object.fromEntries(entries)
  }

  return String(value)
}

const deserializeValue = (value: unknown): unknown => {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value
  }

  if (Array.isArray(value)) {
    return value.map((item) => deserializeValue(item))
  }

  if (isSerializedBlob(value)) {
    return new Blob([base64ToBytes(value.base64)], { type: value.mimeType })
  }

  if (isPlainObject(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, nested]) => [key, deserializeValue(nested)]))
  }

  return value
}

const transientTables = new Set(['sync_state', 'sync_blob_cache'])
const tableToEntityType = new Map<string, SyncEntityType>(
  Object.entries(SYNC_ENTITY_TABLES).map(([entityType, tableName]) => [tableName, entityType as SyncEntityType]),
)

const isLegacyPayload = (value: unknown): value is LegacyLocalBackupPayload =>
  isPlainObject(value) &&
  value.format === LOCAL_BACKUP_FORMAT &&
  isPlainObject(value.db) &&
  isPlainObject(value.localStorage) &&
  isPlainObject(value.db.tables)

const isV2Manifest = (value: unknown): value is LocalBackupManifest =>
  isPlainObject(value) &&
  value.format === LOCAL_BACKUP_V2_FORMAT &&
  isPlainObject(value.db) &&
  isPlainObject(value.db.tables) &&
  isPlainObject(value.blobs)

export const exportLocalBackup = (options: ExportOptions) => captureBackup(options, true)

const captureBackup = async (options: ExportOptions, retry: boolean): Promise<LocalBackupPayload> => {
  const { db, storage, tableNames, dbName, dbVersion, createdAt = Date.now() } = options
  const owner = getAuth()?.user?.id
  const before = storage.readAll()
  const rawTables = await db.exportTables(tableNames.filter((name) => !transientTables.has(name)))
  const blobMap = new Map<string, SyncWireBlob>()

  const serializedEntries = await Promise.all(
    Object.entries(rawTables).map(async ([tableName, rows]) => {
      const entityType = tableToEntityType.get(tableName)
      const serializedRows = await Promise.all(
        rows.map(async (row) => {
          // A previously restored task can still carry transport references
          // after its note was cleared. Rebuild them from today's content.
          const source = entityType === 'tasks' && isPlainObject(row) && 'bodyRefs' in row
            ? Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'bodyRefs'))
            : row
          const encoded = entityType ? await encodeSyncPayload(entityType, source as never) : { payload: row, blobs: [] }
          for (const blob of encoded.blobs) blobMap.set(blob.hash, blob)
          return serializeValue(encoded.payload)
        }),
      )
      return [tableName, serializedRows] as const
    }),
  )

  const after = storage.readAll()
  if (getAuth()?.user?.id !== owner || before[LOCAL_ACCOUNT_OWNER_KEY] !== after[LOCAL_ACCOUNT_OWNER_KEY]) {
    throw new Error('Account changed during backup')
  }
  // A second tab can commit an edit and remove its journal while the old
  // database rows are being encoded. Read the entire snapshot again once.
  const keys = new Set([...Object.keys(before), ...Object.keys(after)])
  if ([...keys].some(key => (isNoteJournal(key) || isDiaryJournal(key)) && before[key] !== after[key])) {
    if (retry) return captureBackup(options, false)
    throw new Error('Edits changed during backup')
  }
  if (options.editorSnapshot) {
    for (const name of [TABLES.notes, TABLES.diaryEntries, TABLES.tasks, TABLES.taskNoteLinks]) {
      if (rawTables[name]) options.editorSnapshot.set(name, rawTables[name])
    }
  }
  const targets = new Set((rawTables[TABLES.notes] ?? []).flatMap(row =>
    isPlainObject(row) && typeof row.id === 'string' ? [row.id] : []))
  const localStorage = Object.fromEntries(Object.entries(after).flatMap(([key, value]) => {
    if (isProtectedStorageKey(key) || !canTransferDiaryJournal(key, value)) return []
    const entry = isNoteJournal(key) ? noteJournalForBackup(key, value, targets) : value
    return entry === undefined ? [] : [[key, entry]]
  }))

  const backup: LocalBackupPayload = {
    manifest: {
      format: LOCAL_BACKUP_V2_FORMAT,
      schemaVersion: LOCAL_BACKUP_SCHEMA_VERSION,
      createdAt,
      db: {
        name: dbName,
        version: dbVersion,
        tables: Object.fromEntries(serializedEntries),
      },
      blobs: Object.fromEntries(
        Array.from(blobMap.values()).map((blob) => [
          blob.hash,
          {
            contentType: blob.contentType,
            compression: blob.compression,
            rawByteLength: blob.rawByteLength,
            byteLength: blob.byteLength,
          },
        ]),
      ),
    },
    localStorage,
    blobs: Object.fromEntries(Array.from(blobMap.values()).map((blob) => [blob.hash, blob])),
  }
  // This also protects the automatic safety copy made before replacement.
  validateBackup(backup, tableNames)
  return backup
}

// Validate both the preview and the actual import. Unknown tables may come from
// newer versions, but an unrecognised file must never turn into a blank restore.
export const validateBackup = (payload: ParsedLocalBackup, tableNames: string[]) => {
  const legacy = isLegacyPayload(payload)
  if (!legacy && (!isPlainObject(payload) || !isV2Manifest(payload.manifest) ||
    payload.manifest.schemaVersion !== LOCAL_BACKUP_SCHEMA_VERSION ||
    !isPlainObject(payload.localStorage) || !isPlainObject(payload.blobs))) {
    throw new Error('Invalid backup file')
  }
  const tables = legacy ? payload.db.tables : payload.manifest.db.tables
  const known = new Set(tableNames.filter(name => !transientTables.has(name)))
  const names = Object.keys(tables).filter(name => known.has(name))
  // Conflict history and private records are merged, not a snapshot of the
  // replaceable tables. A file containing only those would clear the workspace.
  const replacesData = (name: string) =>
    name !== TABLES.pendingSyncChanges && name !== TABLES.syncConflicts && name !== TABLES.localSymbolic
  if (known.size && !names.some(name => name !== TABLES.pendingSyncChanges)) throw new Error('Invalid backup file')
  if ([...known].some(replacesData) && !names.some(replacesData)) throw new Error('Invalid backup file')
  if (Object.values(payload.localStorage).some(value => typeof value !== 'string')) throw new Error('Invalid backup file')
  for (const name of names) {
    const rows = tables[name]
    if (!Array.isArray(rows)) throw new Error('Invalid backup file')
    const entityType = tableToEntityType.get(name)
    const ids = new Set<string | number>()
    for (const row of rows) {
      if (!isPlainObject(row) || !('id' in row)) throw new Error('Invalid backup file')
      const id = row.id
      if ((typeof id !== 'string' || !id.trim()) && (entityType || typeof id !== 'number' || !Number.isFinite(id))) {
        throw new Error('Invalid backup file')
      }
      if (ids.has(id)) throw new Error('Invalid backup file')
      ids.add(id)
      if (name === TABLES.tripAttachments) {
        if (!isSerializedBlob(row.blob)) throw new IncompleteBackupError()
        let size: number
        try {
          size = atob(row.blob.base64).length
        } catch {
          throw new IncompleteBackupError()
        }
        if (row.size !== undefined && row.size !== size) throw new IncompleteBackupError()
      }
      if (!legacy && entityType) {
        for (const ref of collectBlobRefs(entityType, row)) {
          if (payload.blobs[ref]?.hash !== ref) throw new IncompleteBackupError()
        }
      }
    }
  }
}

const parseBackupFile = async (file: File): Promise<ParsedLocalBackup> => {
  if (file.name.toLowerCase().endsWith('.json')) {
    const parsed = JSON.parse(await file.text()) as unknown
    if (!isLegacyPayload(parsed)) throw new Error('Invalid backup file')
    return parsed
  }

  const zip = await JSZip.loadAsync(await file.arrayBuffer(), { checkCRC32: true })
  const manifestText = await zip.file('manifest.json')?.async('string')
  const localStorageText = await zip.file('localStorage/settings.json')?.async('string')
  if (!manifestText || !localStorageText) throw new Error('Invalid backup file')
  const manifest = JSON.parse(manifestText) as unknown
  const localStorage = JSON.parse(localStorageText) as unknown
  if (!isV2Manifest(manifest) || !isPlainObject(localStorage) || Object.values(localStorage).some(value => typeof value !== 'string')) throw new Error('Invalid backup file')

  const blobs: Record<string, SyncWireBlob> = {}
  for (const [hash, meta] of Object.entries(manifest.blobs)) {
    const bytes = await zip.file(`blobs/${hash}.bin`)?.async('uint8array')
    if (!bytes || !meta || bytes.byteLength !== meta.byteLength) throw new IncompleteBackupError()
    blobs[hash] = {
      hash,
      contentType: meta.contentType,
      compression: meta.compression,
      rawByteLength: meta.rawByteLength,
      byteLength: meta.byteLength,
      dataBase64: bytesToBase64(bytes),
    }
  }

  return {
    manifest,
    localStorage: localStorage as Record<string, string>,
    blobs,
  }
}

export const readBackupFile = async (file: File, tableNames: string[] = Object.values(TABLES)) => {
  const payload = await parseBackupFile(file)
  validateBackup(payload, tableNames)
  return payload
}

export const importLocalBackup = async (payload: ParsedLocalBackup, { db, storage, tableNames, isCurrent, assertAccount }: ImportOptions) => {
  validateBackup(payload, tableNames)
  const owner = getAuth()?.user?.id
  if (tableNames.includes(TABLES.diaryEntries)) {
    await unsavedDiaryEdits.beforeRestore(async () => {
      const current = await db.exportTables([TABLES.diaryEntries])
      return new Set((current[TABLES.diaryEntries] ?? []).flatMap(row =>
        isPlainObject(row) && typeof row.id === 'string' ? [row.id] : []))
    })
  }
  const replace = async (tables: Record<string, unknown[]>) => {
    if (isCurrent && !isCurrent()) throw new Error('Restore cancelled')
    if (tableNames.includes(TABLES.notes)) {
      await unsavedNoteEdits.beforeRestore(
        async () => (await db.exportTables([TABLES.notes]))[TABLES.notes] ?? [], tables[TABLES.notes],
      )
    }
    if (getAuth()?.user?.id !== owner || (isCurrent && !isCurrent())) throw new Error('Restore cancelled')
    await db.replaceTables(tables)
    if (getAuth()?.user?.id !== owner) throw new Error('Account changed during restore')
  }

  if (isLegacyPayload(payload)) {
    const knownTables = new Set(tableNames)
    await replace(Object.fromEntries(
      Object.entries(payload.db.tables)
        .filter(([tableName, rows]) => knownTables.has(tableName) && Array.isArray(rows))
        .map(([tableName, rows]) => [tableName, rows.map((row: unknown) => deserializeValue(row))]),
    ))
  } else {
    const knownTables = new Set(tableNames.filter((name) => !transientTables.has(name)))
    const blobMap = createBlobMap(Object.values(payload.blobs))
    const restoredEntries = await Promise.all(
      Object.entries(payload.manifest.db.tables)
        .filter(([tableName, rows]) => knownTables.has(tableName) && Array.isArray(rows))
        .map(async ([tableName, rows]) => {
          const entityType = tableToEntityType.get(tableName)
          const nextRows = await Promise.all(
            rows.map(async (row) => {
              const deserialized = deserializeValue(row)
              if (!entityType) return deserialized
              return decodeSyncPayload(entityType, deserialized as Record<string, unknown>, blobMap)
            }),
          )
          return [tableName, nextRows] as const
        }),
    )

    await replace(Object.fromEntries(restoredEntries))
  }

  const currentStorageEntries = storage.readAll()
  const protectedStorageEntries = Object.fromEntries(
    Object.entries(currentStorageEntries).filter(([key, value]) => keepLocalEntry(key) && typeof value === 'string'),
  ) as Record<string, string>
  // A peer may have claimed the device while IndexedDB was committing.
  // Closing the view alone should not prevent completing a committed restore.
  assertAccount?.()
  storage.replaceAll({
    ...Object.fromEntries(Object.entries(payload.localStorage).filter(([key, value]) => !isProtectedStorageKey(key) && typeof value === 'string' && canTransferDiaryJournal(key, value))),
    ...protectedStorageEntries,
  })
}

export const createBackupDownload = async (payload: LocalBackupPayload): Promise<BackupDownload> => {
  const zip = new JSZip()
  zip.file('manifest.json', JSON.stringify(payload.manifest, null, 2))
  zip.file('localStorage/settings.json', JSON.stringify(payload.localStorage, null, 2))
  for (const blob of Object.values(payload.blobs)) {
    const bytes = await encodeBackupBlobBytes(blob)
    if (bytes.byteLength !== payload.manifest.blobs[blob.hash]?.byteLength) throw new IncompleteBackupError()
    zip.file(`blobs/${blob.hash}.bin`, bytes)
  }
  const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE', streamFiles: true })
  const url = URL.createObjectURL(blob)
  const stamp = new Date(payload.manifest.createdAt).toISOString().replace(/[:.]/g, '-')
  return {
    blob,
    url,
    fileName: `focus-go-backup-${stamp}.zip`,
  }
}

export const downloadBackupFile = (download: BackupDownload) => {
  const link = document.createElement('a')
  link.href = download.url
  link.download = download.fileName
  try {
    link.click()
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(download.url), 60000)
  }
}

// Reviewed conflicts remain on a shared device after an account switch.
// Both snapshots may contain the complete text of a private document.
const belongsToConflictOwner = (row: unknown, owner: string): row is Record<string, unknown> =>
  owner !== 'guest' && isPlainObject(row) && row.accountId === owner && typeof row.id === 'string'

export const createTableDatabaseAdapter = (
  database: TableDatabaseLike,
  tableNames: string[],
  restore?: { isCurrent: () => boolean; editors: EditorSnapshot },
): LocalBackupDatabaseAdapter => ({
  async exportTables(names) {
    const owner = getAuth()?.user?.id || 'guest'
    const localOwner = typeof localStorage === 'undefined' ? null : localStorage.getItem(LOCAL_ACCOUNT_OWNER_KEY)
    if (localOwner && localOwner !== owner) throw new Error('Account changed during backup')
    const entries = await Promise.all(
      names.map(async (name) => {
        const rows = await database.table(name).toArray()
        if (name === TABLES.syncConflicts) return [name, rows.filter(row => belongsToConflictOwner(row, owner))] as const
        return [name, name === TABLES.localSymbolic ? rows.filter(row => isPlainObject(row) && row.ownerId === owner && row.kind !== 'sync-meta').map(row => {
          return Object.fromEntries(Object.entries(row as Record<string, unknown>).filter(([key]) => !['revision', 'dirty', 'operationId', 'pending', 'conflict'].includes(key)))
        }) : rows] as const
      }),
    )
    if (owner !== (getAuth()?.user?.id || 'guest')) throw new Error('Account changed during backup')
    return Object.fromEntries(entries)
  },
  async replaceTables(tables) {
    const owner = getAuth()?.user?.id || 'guest'
    const symbolicRows = tables[TABLES.localSymbolic]
    let replacement: unknown[] | null = null
    if (symbolicRows !== undefined) {
      const { validSymbolicRecord } = await import('../../features/symbolic/validation')
      // Reject foreign-account or corrupt private records before clearing any tables.
      if (symbolicRows.some(row => !validSymbolicRecord(row) || row.ownerId !== owner)) throw new Error('Backup contains incompatible private records')
      replacement = symbolicRows
    }
    // Resolve modules before opening the transaction. Awaiting an import inside
    // a Dexie transaction can let IndexedDB commit before the remaining writes.
    const privateStore = replacement?.length ? await import('../../features/symbolic/storage') : null
    const assertOwner = () => {
      if (owner !== (getAuth()?.user?.id || 'guest') || (restore && !restore.isCurrent())) {
        throw new Error('Account changed during restore')
      }
    }
    // A second tab can still journal input while its IndexedDB write is
    // blocked by our transaction. Check against the original note IDs,
    // including once after the last write while rollback is still possible.
    const assertDrafts = () => {
      const originals = restore?.editors.get(TABLES.notes)
      if (originals) unsavedNoteEdits.assertRestorable(originals)
    }
    const replace = async () => {
      assertOwner()
      // Another tab may have written and cleared a draft during ZIP creation.
      // Compare in the same read/write transaction as the first destructive write.
      if (restore) {
        for (const [name, before] of restore.editors) {
          const rows = await database.table(name).toArray()
          if (rows.length !== before.length || rows.some((row, i) => JSON.stringify(row) !== JSON.stringify(before[i]))) {
            throw new EditorChangedDuringRestoreError()
          }
        }
        assertOwner()
        assertDrafts()
      }
      for (const name of tableNames) {
        if (name === TABLES.localSymbolic) continue
        const table = database.table(name)
        if (name === TABLES.syncConflicts) {
          // Older archives may contain multiple accounts. Only bring in
          // missing records, leaving local review state and other owners intact.
          const rows = tables[name]
          if (!rows?.length || owner === 'guest') continue
          const ids = new Set((await table.toArray()).filter(isPlainObject).map(row => row.id))
          const incoming = rows.filter(row => belongsToConflictOwner(row, owner) && !ids.has(row.id))
          if (incoming.length) await table.bulkPut(incoming)
          continue
        }
        if (name === TABLES.syncState) {
          // Never import another device's confirmations or bypass this
          // account's active retry window while replacing the local data.
          const fresh = buildInitialSyncState()
          const current = (await table.toArray()).find(row => isPlainObject(row) && row.id === fresh.id)
          const retryAt = accountRetryAt(current as SyncState | undefined, owner)
          if (owner !== 'guest' && retryAt > Date.now()) {
            fresh.rateLimit = { accountId: owner, retryAt }
            fresh.status = 'error'
            fresh.lastError = SYNC_RATE_LIMITED
          }
          await table.clear()
          await table.bulkPut([fresh])
          continue
        }
        await table.clear()
        const rows = tables[name]
        if (rows?.length) await table.bulkPut(rows)
      }
      if (privateStore && replacement) {
        const table = database.table(TABLES.localSymbolic)
        const current = await table.toArray()
        const merged = privateStore.prepareSymbolicRestore(
          replacement as import('../../data/models/types').LocalSymbolicRecord[],
          current.filter(row => isPlainObject(row) && row.ownerId === owner) as import('../../data/models/types').LocalSymbolicRecord[],
          owner,
        )
        if (merged.length) await table.bulkPut(merged)
      }
      assertOwner()
      assertDrafts()
    }
    if (database.transaction && tableNames.length) {
      await database.transaction('rw', tableNames, async () => {
        // Restore the saved outbox, never enqueue the intermediate local clears
        // as user deletions. Restamping runs in a separate transaction.
        suppressSyncCapture()
        await replace()
      })
    } else await replace()
    privateStore?.signalSymbolicChange()
  },
})

export const createBrowserStorageAdapter = (storage: StorageLike): LocalBackupStorageAdapter => ({
  readAll() {
    const entries: Record<string, string> = {}
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index)
      if (!key) continue
      const value = storage.getItem(key)
      if (value !== null) entries[key] = value
    }
    return entries
  },
  replaceAll(entries) {
    // A quota error halfway through a restore must not erase the only
    // surviving copy of an edit, or the account it belongs to.
    for (let i = storage.length - 1; i >= 0; i--) {
      const key = storage.key(i)
      if (key && !keepLocalEntry(key) && !Object.hasOwn(entries, key)) storage.removeItem(key)
    }
    for (const [key, value] of Object.entries(entries)) {
      if (keepLocalEntry(key) && storage.getItem(key) !== null) continue
      storage.setItem(key, value)
    }
  },
})
