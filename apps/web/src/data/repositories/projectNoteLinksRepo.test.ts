import 'fake-indexeddb/auto'
import { expect, it, vi } from 'vitest'
import { db } from '../db'
import { createDexieDatabaseService } from '../services/DexieDatabaseService'
import { projectNoteLinksRepo } from './projectNoteLinksRepo'
import { projectTagName } from './projectsRepo'

// Inspect the actual transactional outbox before the background worker drains it.
vi.mock('../sync/rxdb', () => ({ flushPendingSyncChanges: vi.fn().mockResolvedValue(undefined) }))

it('unlinks only this project, once, even if the project is reopened', async () => {
  const { notes } = createDexieDatabaseService()
  const note = await notes.create({
    title: 'Draft', contentMd: 'Keep my text', tags: [projectTagName('first'), 'draft', projectTagName('second')],
  })
  const [first] = await projectNoteLinksRepo.listByProject('first')
  await projectNoteLinksRepo.listByProject('second')
  const previous = await db.notes.get(note.id)
  const changes = () => db.pendingSyncChanges.filter(row =>
    row.entityType === 'notes' && row.entityId === note.id ||
    row.entityType === 'projectNoteLinks' && row.entityId === first.link.id,
  ).toArray()
  const before = await changes()
  await projectNoteLinksRepo.remove('first', note.id)
  expect(await projectNoteLinksRepo.listByProject('first')).toEqual([])
  const saved = await db.notes.get(note.id)
  expect(saved).toEqual({ ...previous, tags: ['draft', projectTagName('second')], updatedAt: expect.any(Number) })
  expect(saved!.updatedAt).toBeGreaterThan(previous!.updatedAt)
  expect((await projectNoteLinksRepo.listByProject('second')).map(({ note }) => note.id)).toEqual([note.id])
  await projectNoteLinksRepo.remove('first', note.id)
  const pending = (await changes()).slice(before.length)
  expect(pending.map(row => [row.entityType, row.op])).toEqual([['projectNoteLinks', 'delete'], ['notes', 'upsert']])
  expect(pending[0].deletedAt).toBeGreaterThan(first.link.updatedAt)
  expect(pending[1].payload).toEqual(saved)
})
