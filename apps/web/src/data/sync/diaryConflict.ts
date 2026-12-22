import Dexie from 'dexie'
import { diaryDisplayText } from '../../features/diary/diaryText'
import { diaryOwner } from '../../features/diary/unsavedDiaryEdits'
import { toDateKey } from '../../shared/utils/time'
import { getAuth } from '../../store/auth'
import { db } from '../db'
import type { WeatherSnapshot } from '../models/types'
import { diaryRepo } from '../repositories/diaryRepo'
import type { SyncConflictRecord } from './conflicts'

type Snapshot = Record<string, unknown>
const isObject = (value: unknown): value is Snapshot => !!value && typeof value === 'object' && !Array.isArray(value)
const validTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(new Date(value).getTime())

export const isDiaryAccount = (accountId: string) =>
  !!accountId && diaryOwner() === accountId && getAuth()?.user?.id === accountId

export const diaryConflictDate = (doc: Snapshot) => {
  const dateKey = doc.dateKey
  const entryAt = [doc.entryAt, doc.updatedAt, doc.createdAt].find(validTime)
  if (typeof dateKey !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || entryAt === undefined) return
  const date = new Date(dateKey + 'T12:00:00')
  if (Number.isFinite(date.getTime()) && toDateKey(date) === dateKey) return { dateKey, entryAt }
}

// Keep previews as plain text. Rich-only entries can contain an image and no text.
const richText = (node: unknown, image: string): string => {
  if (!isObject(node)) return ''
  if (node.type === 'text' && typeof node.text === 'string') return node.text
  if (node.type === 'hardBreak') return '\n'
  if (node.type === 'image' && isObject(node.attrs) && typeof node.attrs.src === 'string' && node.attrs.src) {
    return typeof node.attrs.caption === 'string' ? image + ' ' + node.attrs.caption : image
  }
  return Array.isArray(node.content) ? node.content.map(child => richText(child, image)).join(node.type === 'doc' ? '\n' : '') : ''
}

const richDoc = (doc: Snapshot) =>
  isObject(doc.contentJson) && doc.contentJson.type === 'doc' && Array.isArray(doc.contentJson.content)
    ? doc.contentJson : null

export const diaryConflictPreview = (doc: Snapshot, image: string) => {
  if (doc._deleted === true) return ''
  const markdown = typeof doc.contentMd === 'string' ? doc.contentMd : ''
  const text = markdown.trim() ? markdown : richText(richDoc(doc), image)
  return diaryDisplayText(text.replace(/!\[[^\]\n]*\]\(data:image\/[^)]*\)/gi, image)
    .replace(/data:image\/[^\s"')>]+/gi, image))
}

const canRecover = (doc: Snapshot) => doc._deleted !== true && !!diaryConflictDate(doc) &&
  ((typeof doc.contentMd === 'string' && !!doc.contentMd.trim()) || !!richText(richDoc(doc), 'image').trim())

// Normally the cloud version is already the active entry. After a local
// permanent delete the remote snapshot may be the only surviving body.
export const diaryRecoverySide = (item: SyncConflictRecord) => {
  if (item.entityType !== 'diaryEntries') return null
  if (canRecover(item.localDocument)) return 'local'
  if (canRecover(item.remoteDocument)) return 'remote'
  return null
}

const weather = (value: unknown): WeatherSnapshot | null => {
  if (!isObject(value) || typeof value.weatherCode !== 'string' || typeof value.condition !== 'string'
    || !validTime(value.capturedAt)) return null
  return {
    weatherCode: value.weatherCode, condition: value.condition, capturedAt: value.capturedAt,
    ...(typeof value.locationName === 'string' && { locationName: value.locationName }),
    ...(typeof value.temperatureMin === 'number' && { temperatureMin: value.temperatureMin }),
    ...(typeof value.temperatureMax === 'number' && { temperatureMax: value.temperatureMax }),
  }
}

export const restoreDiaryConflictAsCopy = (accountId: string, id: string, side: 'local' | 'remote') =>
  db.transaction('rw', [db.syncConflicts, db.diaryEntries, db.domainEvents, db.pendingSyncChanges, db.syncState], async () => {
    const item = await db.syncConflicts.get(id)
    if (!item || item.accountId !== accountId || !isDiaryAccount(accountId) || diaryRecoverySide(item) !== side) {
      throw new Error('Diary conflict unavailable')
    }
    const source = side === 'local' ? item.localDocument : item.remoteDocument
    const date = diaryConflictDate(source)
    if (!date || source.id !== item.entityId) throw new Error('Invalid diary snapshot')

    // Re-read under the write lock so concurrent clicks return the same
    // entry, including if the user has since edited it in another tab.
    if (item.restoredEntityId) {
      const copy = await db.diaryEntries.get(item.restoredEntityId)
      if (copy && !copy.deletedAt && !copy.expiredAt) return copy.id
    }
    const json = richDoc(source)
    const contentJson = json && richText(json, 'image').trim() ? json : null
    let contentMd = typeof source.contentMd === 'string' ? source.contentMd : ''
    if (!contentMd.trim() && contentJson) {
      // Diary search, the timeline and statistics all read the Markdown projection.
      const codec = await Dexie.waitFor(import('../../features/notes/model/richTextCodec'))
      contentMd = codec.richDocToMarkdown(contentJson)
      if (!contentMd.trim()) throw new Error('Could not read diary document')
    }
    const copy = await diaryRepo.add({
      ...date, deletedAt: null, expiredAt: null,
      contentMd, contentJson,
      tags: Array.isArray(source.tags) ? source.tags.filter((tag): tag is string => typeof tag === 'string') : [],
      weatherSnapshot: weather(source.weatherSnapshot),
    })
    const updated = await db.syncConflicts.update(id, { restoredEntityId: copy.id, resolvedAt: Date.now() })
    if (!updated || !isDiaryAccount(accountId)) throw new Error('Diary account or conflict changed')
    return copy.id
  })
