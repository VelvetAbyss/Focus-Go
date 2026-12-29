import { LOCAL_ACCOUNT_OWNER_KEY } from '../../config/accountOwnership'
import { createId } from '../../shared/utils/ids'
import { getAuth } from '../../store/auth'
import { getNoteListText } from '../../features/notes/model/noteListText'
import { db } from '../db'
import { notesRepo } from '../repositories/notesRepo'
import type { NoteCollection } from '../models/types'
import type { SyncEntityType } from './types'

export type SyncConflictRecord = {
  id: string
  accountId: string
  entityType: SyncEntityType
  entityId: string
  localDocument: Record<string, unknown>
  remoteDocument: Record<string, unknown>
  createdAt: number
  resolvedAt: number | null
  restoredEntityId?: string | null
}

const stripInternalFields = (document: Record<string, unknown>) => {
  const result = { ...document }
  delete result._meta
  delete result._attachments
  delete result._rev
  return result
}

const comparable = (document: Record<string, unknown>, entityType?: SyncEntityType) => {
  const result = stripInternalFields(document)
  delete result.updatedAt
  // Two new devices independently initialize these singletons. Their local
  // creation times do not describe the setting, role or subscription tier.
  if (!result._deleted && (
    (entityType === 'focusSettings' && result.id === 'focus_settings') ||
    (entityType === 'userSubscriptions' && result.id === 'subscription:local-user')
  )) delete result.createdAt
  if (!result._deleted && entityType === 'syncedPreferences' && result.id === 'synced_preferences') {
    delete result.createdAt
    // Completion is a flag. Two devices never finish their first seed at the same millisecond.
    if (typeof result.initialSeedCompletedAt === 'number' && result.initialSeedCompletedAt > 0) result.initialSeedCompletedAt = true
  }
  // Body refs and note statistics are transport/derived representations. The
  // decoded content is authoritative; those fields must not create a conflict.
  if (('taskNoteContentMd' in result || 'taskNoteContentJson' in result) && result.bodyRefs) {
    const refs = { ...result.bodyRefs as Record<string, unknown> }
    delete refs.taskNoteContentMd
    delete refs.taskNoteContentJson
    if (Object.keys(refs).length) result.bodyRefs = refs
    else delete result.bodyRefs
  }
  if ('contentMd' in result || 'contentJson' in result) {
    for (const key of ['bodyRefs', 'excerpt', 'wordCount', 'charCount', 'paragraphCount', 'imageCount', 'fileCount', 'headings', 'backlinks']) delete result[key]
  }
  result._deleted = Boolean(result._deleted)
  // RxDB omits undefined optional fields while Dexie retains explicit nulls.
  // Treat both representations of an active record as the same document.
  if (!result._deleted && result.deletedAt == null) delete result.deletedAt
  return result
}

const stableStringify = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

export const syncDocumentsDiffer = (left: Record<string, unknown>, right: Record<string, unknown>, entityType?: SyncEntityType) =>
  stableStringify(comparable(left, entityType)) !== stableStringify(comparable(right, entityType))

// Different projections of one editor body must move as a unit. In
// particular, a Markdown change cannot retain a peer's old CRDT snapshot.
const noteBody = ['contentMd', 'contentJson', 'crdtState']
const reminder = ['reminderAt', 'reminderFiredAt', 'reminderSnoozedUntil']
const taskBody = ['taskNoteContentMd', 'taskNoteContentJson', 'taskNoteBlocks', 'note']
const projections = ['bodyRefs', 'excerpt', 'headings', 'wordCount', 'paragraphCount', 'charCount', 'fileCount', 'imageCount', 'backlinks']

export const changedSyncFields = (before: Record<string, unknown>, after: Record<string, unknown>, entity: SyncEntityType) => {
  const a = comparable(before, entity)
  const b = comparable(after, entity)
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(key => stableStringify(a[key]) !== stableStringify(b[key]))
}

export const combineIndependentEdits = (
  entity: 'tasks' | 'notes' | 'diaryEntries', local: Record<string, unknown>, remote: Record<string, unknown>,
  localFields: string[], remoteFields: string[],
) => {
  if (local._deleted || remote._deleted || local.deletedAt || remote.deletedAt) return null
  const bodyKeys = entity === 'diaryEntries' ? ['contentMd', 'contentJson'] : entity === 'notes' ? noteBody : taskBody
  const group = (key: string) => {
    if (bodyKeys.includes(key)) return 'body'
    if (entity === 'tasks' && reminder.includes(key)) return 'reminder'
    return key
  }
  const ours = new Set(localFields.map(group))
  const theirs = new Set(remoteFields.map(group))
  const different = changedSyncFields(local, remote, entity)
  // A missing baseline, two different edits of one field or an unfamiliar
  // field needs a recoverable conflict, never a guessed winner.
  if (different.some(key => ours.has(group(key)) === theirs.has(group(key)))) return null
  const result = stripInternalFields(remote)
  const keys = different.filter(key => ours.has(group(key)))
  if (ours.has('body')) keys.push(...bodyKeys, ...(entity === 'notes' ? projections : []))
  for (const key of keys) {
    if (Object.hasOwn(local, key)) result[key] = local[key]
    else delete result[key]
  }
  if (entity === 'tasks' && local.taskNoteMigratedTo && !remote.taskNoteMigratedTo) {
    result.taskNoteMigratedTo = local.taskNoteMigratedTo
  }
  if (entity === 'tasks' && ours.has('body') && result.bodyRefs) {
    // Preserve unrelated references. The encoder rebuilds just the body.
    const refs = { ...result.bodyRefs as Record<string, unknown> }
    delete refs.taskNoteContentMd
    delete refs.taskNoteContentJson
    if (Object.keys(refs).length) result.bodyRefs = refs
    else delete result.bodyRefs
  }
  result.updatedAt = Math.max(Number(local.updatedAt), Number(remote.updatedAt)) + 1
  return result
}

// The editor derives an untitled note's title from its body. Only collapse a
// title difference if both versions match that rule in the same language.
export const generatedTitleLanguage = (
  left: Record<string, unknown>, right: Record<string, unknown>, base?: Record<string, unknown>,
) => {
  // The linked-note panel also accepts independent renames, even to an H1.
  // Without a common baseline there is no safe way to exclude a rename.
  if (!base || left.title === right.title || left.contentMd === right.contentMd) return
  if ([left, right].some(value => value.title !== base.title && value.contentMd === base.contentMd)) return
  const matches = (value: Record<string, unknown>, language: 'zh' | 'en') =>
    typeof value.contentMd === 'string' && typeof value.title === 'string' &&
    value.title === getNoteListText({ title: '', contentMd: value.contentMd, excerpt: '' }, language).title
  return (['en', 'zh'] as const).find(language => matches(left, language) && matches(right, language))
}

// CRDT inclusion can confirm a merged body, but cannot confirm unrelated
// note metadata such as tags or pinning that has never reached the server.
export const syncNoteMetadataDiffer = (left: Record<string, unknown>, right: Record<string, unknown>, generated = false) => {
  const metadata = (value: Record<string, unknown>) => ({
    ...value, title: generated ? undefined : value.title, contentMd: '', contentJson: null, crdtState: undefined,
  })
  return syncDocumentsDiffer(metadata(left), metadata(right))
}

export const recordSyncConflict = async (
  accountId: string,
  entityType: SyncEntityType,
  localDocument: Record<string, unknown>,
  remoteDocument: Record<string, unknown>,
) => {
  const local = stripInternalFields(localDocument)
  const remote = stripInternalFields(remoteDocument)
  if (!syncDocumentsDiffer(local, remote, entityType)) return false
  const entityId = String(local.id)
  const existing = await db.syncConflicts
    .where('accountId').equals(accountId)
    .filter((item) => item.entityType === entityType && item.entityId === entityId && item.resolvedAt === null)
    .toArray()
  if (existing.some((item) => stableStringify(item.localDocument) === stableStringify(local)
    && stableStringify(item.remoteDocument) === stableStringify(remote))) return false
  await db.syncConflicts.add({
    id: crypto.randomUUID(),
    accountId,
    entityType,
    entityId,
    localDocument: local,
    remoteDocument: remote,
    createdAt: Date.now(),
    resolvedAt: null,
  })
  return true
}

export const listOpenSyncConflicts = (accountId: string) =>
  db.syncConflicts.where('accountId').equals(accountId)
    .filter((item) => item.resolvedAt === null)
    .toArray()
    .then((items) => items.sort((left, right) => right.createdAt - left.createdAt))

export const listSyncConflicts = (accountId: string) =>
  db.syncConflicts.where('accountId').equals(accountId).toArray()
    .then((items) => items.sort((left, right) => right.createdAt - left.createdAt))

export const isConflictAccount = (accountId: string) => {
  try {
    return !!accountId && getAuth()?.user?.id === accountId && localStorage.getItem(LOCAL_ACCOUNT_OWNER_KEY) === accountId
  } catch { return false }
}

export const markSyncConflictReviewed = (accountId: string, id: string) =>
  db.transaction('rw', db.syncConflicts, async () => {
    const item = await db.syncConflicts.get(id)
    if (!item || item.accountId !== accountId || !isConflictAccount(accountId)) return false
    const updated = await db.syncConflicts.update(id, { resolvedAt: Date.now() })
    if (!updated || !isConflictAccount(accountId)) throw new Error('Account or conflict changed')
    return true
  })

const noteCollections: NoteCollection[] = ['all-notes', 'work', 'personal', 'ideas']

/** Keep the cloud winner intact; recovery creates a separate note with a new ID. */
export const restoreNoteConflictAsCopy = (accountId: string, id: string, fallbackTitle: string, suffix: string) =>
  db.transaction('rw', [db.syncConflicts, db.notes, db.domainEvents, db.pendingSyncChanges, db.syncState], async () => {
    const item = await db.syncConflicts.get(id)
    if (!item || item.accountId !== accountId || !isConflictAccount(accountId) || item.entityType !== 'notes') {
      throw new Error('Conflict copy is unavailable for this account')
    }
    // The write lock serializes retries across tabs. Older clients could write the
    // deterministic copy before recording its ID on the conflict.
    const legacyId = `recovered-${item.id}`
    const previous = await db.notes.get(item.restoredEntityId ?? legacyId)
    const reusable = previous && !previous.deletedAt && previous.id !== item.entityId
    if (reusable && item.restoredEntityId) return previous.id
    const source = item.localDocument
    if (source._deleted === true) throw new Error('A deleted note has no local content to restore')
    const title = typeof source.title === 'string' && source.title.trim() ? source.title.trim() : fallbackTitle
    const collection = noteCollections.includes(source.collection as NoteCollection)
      ? source.collection as NoteCollection
      : 'all-notes'
    const contentJson = source.contentJson && typeof source.contentJson === 'object' && !Array.isArray(source.contentJson)
      ? source.contentJson as Record<string, unknown>
      : null
    if (typeof source.contentMd !== 'string' && !contentJson) {
      throw new Error('Conflict copy has no readable note body')
    }
    // Never untrash a user's edits or reuse a tombstoned ID.
    const needsFreshId = item.restoredEntityId || previous || legacyId === item.entityId
    const recoveryId = reusable ? previous.id : needsFreshId ? createId() : legacyId
    if (!reusable) {
      await notesRepo.create({
        id: recoveryId,
        title: `${title} ${suffix}`,
        contentMd: typeof source.contentMd === 'string' ? source.contentMd : '',
        contentJson,
        collection,
        tags: Array.isArray(source.tags) ? source.tags.filter((tag): tag is string => typeof tag === 'string') : [],
        pinned: false,
      })
    }
    const updated = await db.syncConflicts.update(id, { restoredEntityId: recoveryId, resolvedAt: Date.now() })
    if (!updated || !isConflictAccount(accountId)) throw new Error('Note account or conflict changed')
    return recoveryId
  })
