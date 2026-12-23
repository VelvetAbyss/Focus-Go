import 'fake-indexeddb/auto'
import { expect, it, vi } from 'vitest'
import { db } from '../db'
import { peopleRepo } from './peopleRepo'
import { projectPeopleRepo } from './projectPeopleRepo'

vi.mock('../sync/rxdb', () => ({ flushPendingSyncChanges: vi.fn().mockResolvedValue(undefined) }))

it('keeps the chosen avatar and clears contact fields in the member and linked contact', async () => {
  const member = await projectPeopleRepo.create({
    projectId: 'bookshop', name: '  Maple  ', roleType: 'reviewer', phone: '555', email: 'maple@example.test',
    note: 'Draft', avatarSeed: 'maple', avatarBlobHash: 'image-ref',
  })
  expect(await db.projectPeople.get(member.id)).toMatchObject({ name: 'Maple', avatarBlobHash: 'image-ref', avatarSeed: 'maple' })
  const linked = () => db.lifePeople.where('sourceProjectPersonId').equals(member.id).toArray()
  const [contact] = await linked()
  expect(contact.email).toBe(member.email)
  await projectPeopleRepo.update(member.id, { phone: '', email: '', note: '', avatarBlobHash: undefined })
  expect(await db.projectPeople.get(member.id)).toMatchObject({ phone: '', email: '', note: '', avatarSeed: 'maple' })
  expect((await db.projectPeople.get(member.id))?.avatarBlobHash).toBeUndefined()
  expect(await linked()).toEqual([expect.objectContaining({ id: contact.id, phone: undefined, email: undefined, notes: undefined })])
  const pending = await db.pendingSyncChanges.filter(row => [member.id, contact.id].includes(row.entityId)).toArray()
  expect(pending.map(row => row.entityType)).toEqual(['projectPeople', 'lifePeople', 'projectPeople', 'lifePeople'])
  expect(pending[2].payload).toMatchObject({ email: '', phone: '', note: '' })
})

it('rolls back member and outbox writes when the linked contact cannot be saved', async () => {
  const count = () => db.pendingSyncChanges.count()
  const before = await count()
  const write = vi.spyOn(db.lifePeople, 'put').mockRejectedValueOnce(new Error('contact write failed'))
  try {
    await expect(projectPeopleRepo.create({ projectId: 'fair', name: 'Taylor', roleType: 'owner' }))
      .rejects.toThrow('contact write failed')
    expect(await projectPeopleRepo.listByProject('fair')).toHaveLength(0)
    expect(await count()).toBe(before)
  } finally { write.mockRestore() }
})

it('lists picker contacts without backfilling or enqueuing writes for unrelated projects', async () => {
  const member = await projectPeopleRepo.create({ projectId: 'museum', name: 'June', roleType: 'reviewer' })
  const before = await db.pendingSyncChanges.count()
  const contacts = await peopleRepo.listForPicker()
  expect(contacts.some(row => row.sourceProjectPersonId === member.id)).toBe(true)
  expect(await db.pendingSyncChanges.count()).toBe(before)
})

it('binds photo sync to the chosen image and clears the marker on local replacement', async () => {
  const member = await projectPeopleRepo.create({
    projectId: 'festival', name: 'Leaf', roleType: 'reviewer', avatarBlobHash: 'local',
  })
  expect(member.avatarSyncHash).toBeUndefined()
  await db.syncBlobCache.put({
    hash: 'local', contentType: 'image/png', compression: 'none', dataBase64: 'AQID',
    byteLength: 3, rawByteLength: 3, createdAt: 1, updatedAt: 1,
  })
  const shared = await projectPeopleRepo.update(member.id, { avatarBlobHash: 'local', avatarSyncHash: 'local' })
  expect(shared?.avatarBlobHash).not.toBe('local')
  expect(shared?.avatarBlobHash).toBe(shared?.avatarSyncHash)
  expect(await db.syncBlobCache.get('local')).toBeDefined()
  expect(await db.syncBlobCache.get('member-photo-local')).toBeDefined()
  const renamed = await projectPeopleRepo.update(member.id, { name: 'June' })
  expect(renamed?.avatarSyncHash).toBe(shared?.avatarSyncHash)
  const replaced = await projectPeopleRepo.update(member.id, { avatarBlobHash: 'new-picture' })
  expect(replaced?.avatarSyncHash).toBeUndefined()
  expect(replaced?.avatarBlobHash).toBe('new-picture')
})
