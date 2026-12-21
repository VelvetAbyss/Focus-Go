// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOCAL_ACCOUNT_OWNER_KEY } from '../../config/accountOwnership'
import { ensureRichDoc, richDocToMarkdown } from '../../features/notes/model/richTextCodec'
import { setAuth } from '../../store/auth'
import { db } from '../db'
import { listOpenSyncConflicts, recordSyncConflict } from './conflicts'
import { diaryConflictPreview, diaryRecoverySide, restoreDiaryConflictAsCopy } from './diaryConflict'

const original = {
  id: 'entry', dateKey: '2026-12-10', entryAt: 1797868800000, createdAt: 100, updatedAt: 200,
  contentMd: 'Cloud version', tags: ['Travel'],
  weatherSnapshot: { weatherCode: '2', condition: 'Cloudy', capturedAt: 100, temperatureMin: 0 },
}
const local = {
  ...original, contentMd: 'Local version', deletedAt: 500, expiredAt: 600,
  contentJson: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Local version' }] }] },
}
const conflict = async (left: Record<string, unknown> = local, right: Record<string, unknown> = original) => {
  await recordSyncConflict('a', 'diaryEntries', left, right)
  return (await listOpenSyncConflicts('a'))[0]
}
const save = (id: string) => restoreDiaryConflictAsCopy('a', id, 'local')

describe('recovering a diary conflict', () => {
  beforeEach(async () => {
    await db.delete({ disableAutoOpen: false })
    await db.open()
    localStorage.setItem(LOCAL_ACCOUNT_OWNER_KEY, 'a')
    setAuth({ user: { id: 'a' } })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    setAuth(null)
    localStorage.clear()
    await db.delete({ disableAutoOpen: false })
  })

  it('creates one active entry, event and outbox item even with two simultaneous saves', async () => {
    await db.diaryEntries.add(original)
    await db.pendingSyncChanges.clear()
    const item = await conflict({ ...local, tags: ['Travel', 4], extra: 'not a user field' })
    const [first, second] = await Promise.all([save(item.id), save(item.id)])
    expect(first).toEqual(second)
    expect(first).not.toBe(original.id)
    expect(await db.diaryEntries.get(original.id)).toEqual(original)
    const copy = await db.diaryEntries.get(first)
    expect(copy).toEqual({ ...local, id: first, deletedAt: null, expiredAt: null, createdAt: expect.any(Number), updatedAt: expect.any(Number) })
    expect(copy!.createdAt).toBeGreaterThan(original.createdAt)
    expect(await db.domainEvents.where('dedupeKey').equals('diary.created:' + first).count()).toBe(1)
    expect((await db.pendingSyncChanges.toArray()).filter(row => row.entityType === 'diaryEntries'))
      .toMatchObject([{ entityId: first, accountId: 'a', op: 'upsert' }])
    expect(await listOpenSyncConflicts('a')).toHaveLength(0)
    expect(await db.syncConflicts.get(item.id)).toMatchObject({ ...item, restoredEntityId: first, resolvedAt: expect.any(Number) })
    await db.diaryEntries.update(first, { contentMd: 'Later edit' })
    expect(await save(item.id)).toBe(first)
    expect((await db.diaryEntries.get(first))?.contentMd).toBe('Later edit')
    await db.diaryEntries.update(first, { deletedAt: 1000 })
    const replacement = await save(item.id)
    expect(replacement).not.toEqual(first)
    expect((await db.diaryEntries.get(first))?.deletedAt).toBe(1000)
    expect(await save(item.id)).toEqual(replacement)
  })

  it('rolls back the copy, event and outbox on a late failure and allows retry', async () => {
    const item = await conflict()
    vi.spyOn(db.syncConflicts, 'update').mockRejectedValueOnce(new Error('Disk full'))
    await expect(save(item.id)).rejects.toThrow('Disk full')
    expect(await db.diaryEntries.count()).toBe(0)
    expect(await db.pendingSyncChanges.count()).toBe(0)
    expect(await db.domainEvents.count()).toBe(0)
    expect(await listOpenSyncConflicts('a')).toEqual([item])
    await save(item.id)
    expect(await db.diaryEntries.count()).toBe(1)
  })

  it('rejects a foreign account and a stale tab before and during the write', async () => {
    const item = await conflict()
    await expect(restoreDiaryConflictAsCopy('b', item.id, 'local')).rejects.toThrow()
    setAuth({ user: { id: 'b' } })
    await expect(save(item.id)).rejects.toThrow()
    setAuth({ user: { id: 'a' } })
    localStorage.removeItem(LOCAL_ACCOUNT_OWNER_KEY)
    await expect(save(item.id)).rejects.toThrow()
    localStorage.setItem(LOCAL_ACCOUNT_OWNER_KEY, 'a')
    const update = db.syncConflicts.update.bind(db.syncConflicts)
    vi.spyOn(db.syncConflicts, 'update').mockImplementationOnce((...args) => {
      const count = update(...args)
      localStorage.setItem(LOCAL_ACCOUNT_OWNER_KEY, 'b')
      return count
    })
    await expect(save(item.id)).rejects.toThrow()
    expect(await db.pendingSyncChanges.count()).toBe(0)
    expect(await db.diaryEntries.count()).toBe(0)
    expect(await listOpenSyncConflicts('a')).toEqual([item])
  })

  it('can save the surviving cloud snapshot after a permanent local delete', async () => {
    const item = await conflict({ ...local, _deleted: true }, { ...original, entryAt: undefined })
    expect(diaryRecoverySide(item)).toBe('remote')
    await expect(save(item.id)).rejects.toThrow()
    const id = await restoreDiaryConflictAsCopy('a', item.id, 'remote')
    expect(await db.diaryEntries.get(id)).toMatchObject({ contentMd: original.contentMd, entryAt: original.updatedAt })
    expect(await db.diaryEntries.get(original.id)).toBeUndefined()
  })

  it('keeps raw rich-only images including caption and size, without decoding them in previews', async () => {
    const attrs = { src: 'data:image/png;base64,AAAA', width: 250, caption: 'Lake' }
    const contentJson = { type: 'doc', content: [{ type: 'image', attrs }] }
    const item = await conflict({ ...original, contentMd: undefined, contentJson }, { id: original.id, _deleted: true })
    expect(diaryConflictPreview(item.localDocument, '[Image]')).toBe('[Image] Lake')
    expect(await db.diaryEntries.get(await save(item.id))).toMatchObject({ contentJson, contentMd: expect.stringContaining(attrs.src) })
  })

  it('makes a rich-only text entry searchable and counts it as a diary entry', async () => {
    const item = await conflict({ ...local, contentMd: undefined })
    expect(diaryConflictPreview(item.localDocument, '[Image]')).toBe('Local version')
    expect(await db.diaryEntries.get(await save(item.id))).toMatchObject({ contentJson: local.contentJson, contentMd: local.contentMd })
  })

  it('keeps legacy Markdown images through editor conversion and omits their bytes in previews', async () => {
    const src = 'data:image/png;base64,' + 'A'.repeat(9000)
    const contentMd = 'First\n\n![Lake](' + src + ')\n\nLast'
    const item = await conflict({ ...original, contentMd })
    expect(diaryConflictPreview(item.localDocument, '[Image]')).toBe('First\n\n[Image]\n\nLast')
    const copy = await db.diaryEntries.get(await save(item.id))
    expect(copy!.contentMd).toBe(contentMd)
    expect(richDocToMarkdown(ensureRichDoc(copy!.contentJson, copy!.contentMd, { allowInlineImages: true }))).toContain(src)
  })

  it.each([
    { ...local, _deleted: true },
    { ...local, dateKey: '2026-02-30' },
    { ...original, contentMd: '', bodyRefs: { contentMd: 'unresolved' } },
    { ...original, contentMd: '', contentJson: { type: 'doc', content: [{ type: 'paragraph' }] } },
  ])('keeps an unrecoverable conflict open', async source => {
    const item = await conflict(source, { id: original.id, _deleted: true })
    expect(diaryRecoverySide(item)).toBeNull()
    await expect(save(item.id)).rejects.toThrow()
    expect(await listOpenSyncConflicts('a')).toEqual([item])
  })
})
