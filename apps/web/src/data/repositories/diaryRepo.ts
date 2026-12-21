import type { DiaryEntry } from '../models/types'
import { dbService, withDiarySnapshot } from '../services/dbService'
import { stableStringify } from '../sync/content'
import { diaryOwner, type DiaryEditGuard } from '../../features/diary/unsavedDiaryEdits'

const sameBody = (a: DiaryEntry, b: DiaryEntry) => a.contentMd === b.contentMd
  && stableStringify(a.contentJson ?? null) === stableStringify(b.contentJson ?? null)

// The check and write share one transaction with sync capture. A tab
// finishing an old edit cannot overwrite a peer or revive a deleted row.
const saveDraft = (entry: DiaryEntry, guard: DiaryEditGuard, replay: boolean) =>
  withDiarySnapshot(guard.base.id, guard.copyId, async (current, copy, incoming, committed) => {
    const { base, copyId, owner } = guard
    if (owner === undefined || owner !== diaryOwner()) throw new Error('Diary account changed')
    // A copy id belongs to one specific revision. Another tab may already
    // have edited or deleted that copy after its transaction committed.
    if (copy) {
      if (!copy.deletedAt && !copy.expiredAt && ((replay && committed) || sameBody(copy, entry))) return copy
      if (replay && committed) return undefined
      throw new Error('Recovered diary entry changed')
    }
    if (committed && replay) return undefined
    const body = { contentMd: entry.contentMd, contentJson: entry.contentJson ?? null }
    if (current && !current.deletedAt && !current.expiredAt && !incoming) {
      if (sameBody(current, entry)) return current
      if (!guard.unverified && sameBody(current, base)) return dbService.diary.update({ ...current, ...body })
    }
    // The deterministic id makes replay after a committed but unacknowledged
    // save idempotent. Only copy user fields, never draft or delete metadata.
    const recovered = {
      id: copyId, dateKey: base.dateKey, entryAt: base.entryAt, tags: base.tags,
      weatherSnapshot: base.weatherSnapshot ?? null, deletedAt: null, expiredAt: null, ...body,
    }
    return dbService.diary.add(recovered)
  })

export const diaryRepo = {
  async list() {
    return dbService.diary.list()
  },
  async listActive() {
    return dbService.diary.listActive()
  },
  /** @deprecated Use listByDate for multi-entry-per-day support */
  async getByDate(dateKey: string) {
    return dbService.diary.getByDate(dateKey)
  },
  async listByDate(dateKey: string) {
    return dbService.diary.listByDate(dateKey)
  },
  async listByRange(dateFrom: string, dateTo: string, options: { includeDeleted?: boolean } = {}) {
    return dbService.diary.listByRange(dateFrom, dateTo, options)
  },
  async listTrash() {
    return dbService.diary.listTrash()
  },
  async softDeleteByDate(dateKey: string) {
    return dbService.diary.softDeleteByDate(dateKey)
  },
  async softDeleteById(id: string) {
    return dbService.diary.softDeleteById(id)
  },
  async discardIfBlank(id: string, owner: DiaryEditGuard['owner']) {
    return withDiarySnapshot(id, null, async (current, _, incoming) => {
      if (owner === undefined || owner !== diaryOwner() || !current || incoming || current.deletedAt || current.expiredAt
        || current.contentMd.trim() || current.contentJson) return null
      return dbService.diary.softDeleteById(id)
    })
  },
  async restoreByDate(dateKey: string) {
    return dbService.diary.restoreByDate(dateKey)
  },
  async restoreById(id: string) {
    return dbService.diary.restoreById(id)
  },
  async markExpiredOlderThan(days = 30) {
    return dbService.diary.markExpiredOlderThan(days)
  },
  async hardDeleteByDate(dateKey: string) {
    return dbService.diary.hardDeleteByDate(dateKey)
  },
  async hardDeleteById(id: string) {
    return dbService.diary.hardDeleteById(id)
  },
  async add(data: Omit<DiaryEntry, 'id' | 'createdAt' | 'updatedAt'>) {
    return dbService.diary.add(data)
  },
  async replay(entry: DiaryEntry, guard: DiaryEditGuard) {
    return saveDraft(entry, guard, true)
  },
  async update(entry: DiaryEntry, guard?: DiaryEditGuard) {
    if (!guard) return dbService.diary.update(entry)
    const saved = await saveDraft(entry, guard, false)
    if (!saved) throw new Error('Diary entry unavailable')
    return saved
  },
}
