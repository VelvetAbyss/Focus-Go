// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '../db'
import '../events/timelineProjection'
import type { DiaryEntry } from '../models/types'
import { diaryRepo } from './diaryRepo'
import { LOCAL_ACCOUNT_OWNER_KEY } from '../../config/accountOwnership'
import { clearLocalUserData, syncStateRepo } from '../sync/repository'

const entry: DiaryEntry = {
  id: 'source', createdAt: 100, updatedAt: 101, entryAt: 102, dateKey: '2026-12-20',
  contentMd: 'First', contentJson: { type: 'doc', content: [] }, tags: ['Sun'],
  weatherSnapshot: { weatherCode: '2', condition: 'Cloudy', capturedAt: 100 },
}
const draft = { ...entry, contentMd: 'New text', contentJson: { type: 'doc', content: [{ type: 'paragraph' }] } }
const guard = { base: entry, copyId: 'diary-copy-test', draftId: 'local', owner: null }
const save = () => diaryRepo.update(draft, guard)

beforeEach(async () => {
  localStorage.clear()
  await db.delete({ disableAutoOpen: false })
  await db.open()
  await db.diaryEntries.add(entry)
  await db.pendingSyncChanges.clear()
})
afterEach(async () => {
  vi.restoreAllMocks()
  localStorage.clear()
  await db.delete({ disableAutoOpen: false })
})

describe('diary editing against the version that was shown', () => {
  it.each(['removed', 'deleted', 'modified', 'rich-only'])('keeps a %s original and replays the draft only once', async mode => {
    if (mode === 'removed') await db.diaryEntries.delete(entry.id)
    else await db.diaryEntries.update(entry.id, mode === 'deleted' ? { deletedAt: 110 } :
      mode === 'modified' ? { contentMd: 'Changed elsewhere' } : { contentJson: { type: 'doc', content: [{ type: 'heading' }] } })
    const before = await db.diaryEntries.get(entry.id)
    const [a, b] = await Promise.all([save(), save()])
    expect(await db.diaryEntries.get(entry.id)).toEqual(before)
    expect(a).toEqual(b)
    expect(a).toMatchObject({ id: guard.copyId, dateKey: entry.dateKey, entryAt: entry.entryAt, tags: entry.tags,
      weatherSnapshot: entry.weatherSnapshot, contentMd: 'New text', contentJson: draft.contentJson })
    expect(a.deletedAt).toBeFalsy()
    expect(a.expiredAt).toBeFalsy()
    expect(await db.diaryEntries.count()).toBe(before ? 2 : 1)
    const queued = (await db.pendingSyncChanges.toArray()).filter(x => x.entityId === guard.copyId)
    expect(queued).toHaveLength(1)
    expect(queued[0].payload).not.toHaveProperty('base')
    expect((await db.domainEvents.toArray()).filter(e => e.dedupeKey === 'diary.created:' + guard.copyId)).toHaveLength(1)
    await vi.waitFor(async () => expect(await db.timelineItems.count()).toBe(1))
  })
  it('retains tags and weather changed after opening while accepting a body edit', async () => {
    await db.diaryEntries.update(entry.id, { tags: ['Fresh'], weatherSnapshot: null, contentJson: { content: [], type: 'doc' } })
    expect(await save()).toMatchObject({ id: entry.id, tags: ['Fresh'], weatherSnapshot: null, contentMd: 'New text' })
    expect(await save()).toEqual(await db.diaryEntries.get(entry.id))
    expect(await db.diaryEntries.count()).toBe(1)
  })
  it('will not overwrite another account after the editor opens', async () => {
    localStorage.setItem(LOCAL_ACCOUNT_OWNER_KEY, 'other')
    await expect(save()).rejects.toThrow()
    expect(await db.diaryEntries.toArray()).toEqual([entry])
    expect(await db.pendingSyncChanges.count()).toBe(0)
  })
  it('keeps a draft independent of a pending remote replacement', async () => {
    await syncStateRepo.patch({ pendingRemoteApplies: { diaryEntries: { ids: [entry.id], accountId: 'a' } } })
    expect((await save()).id).toBe(guard.copyId)
    expect(await db.diaryEntries.get(entry.id)).toEqual(entry)
  })
  it('rechecks a blank draft atomically before discarding it', async () => {
    expect(await diaryRepo.discardIfBlank(entry.id, null)).toBeFalsy()
    expect(await db.pendingSyncChanges.count()).toBe(0)
    await db.diaryEntries.put({ ...entry, contentMd: '', contentJson: null })
    expect(await diaryRepo.discardIfBlank(entry.id, null)).toBeTruthy()
    expect((await db.diaryEntries.get(entry.id))?.deletedAt).toBeTruthy()
    expect(await diaryRepo.discardIfBlank(entry.id, null)).toBeFalsy()
    expect((await diaryRepo.restoreById(entry.id))?.deletedAt).toBeNull()
  })

  it.each(['modified', 'deleted', 'removed'])('does not replay an acknowledged copy after it is %s', async mode => {
    await db.diaryEntries.delete(entry.id)
    await save()
    if (mode === 'removed') await db.diaryEntries.delete(guard.copyId)
    else await db.diaryEntries.update(guard.copyId, mode === 'deleted' ? { deletedAt: 112 } : { contentMd: 'Later' })
    const before = await db.diaryEntries.toArray()
    await diaryRepo.replay(draft, guard)
    expect(await db.diaryEntries.toArray()).toEqual(before)
  })

  it('blocks destructive removal while a browser draft is the only surviving copy', async () => {
    await db.diaryEntries.clear()
    await db.pendingSyncChanges.clear()
    const edit = { id: entry.id, patch: { contentMd: 'Not yet saved', guard }, at: Date.now() }
    localStorage.setItem('focusgo.diary.unsavedEdit:local', JSON.stringify(edit))
    await expect(clearLocalUserData(true)).rejects.toThrow('local_data_not_cloud_confirmed')
  })
})
