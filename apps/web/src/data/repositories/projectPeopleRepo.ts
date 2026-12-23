import { db } from '../db'
import type { LifePerson, ProjectPerson } from '../models/types'
import { enqueueSyncOperationInBackground, requestSyncHandoff } from '../sync/repository'
import { touch, withBase } from './base'

export type ProjectPersonCreateInput = {
  projectId: string
  name: string
  roleType: ProjectPerson['roleType']
  phone?: string
  email?: string
  note?: string
  avatarBlobHash?: string
  avatarSyncHash?: string
  avatarSeed?: string
}

const deriveInitials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('')

const roleTypeToGroup = (roleType: ProjectPerson['roleType']): LifePerson['group'] =>
  roleType === 'external' ? 'Community' : 'Work'

const roleTypeLabel = (roleType: ProjectPerson['roleType']) =>
  roleType.charAt(0).toUpperCase() + roleType.slice(1)

const syncProjectPersonToLife = async (person: ProjectPerson) => {
  const project = await db.projects.get(person.projectId)
  const existing = await db.lifePeople.where('sourceProjectPersonId').equals(person.id).first()
  const payload = {
    name: person.name,
    group: roleTypeToGroup(person.roleType),
    category: project?.title ?? 'Project',
    role: roleTypeLabel(person.roleType),
    notes: person.note?.trim() || undefined,
    email: person.email?.trim() || undefined,
    phone: person.phone?.trim() || undefined,
    avatarInitials: deriveInitials(person.name) || 'NA',
    sourceProjectId: person.projectId,
    sourceProjectPersonId: person.id,
  } satisfies Omit<LifePerson, 'id' | 'createdAt' | 'updatedAt'>
  await db.lifePeople.put(existing ? touch({ ...existing, ...payload }) : withBase(payload))
}

// Keep synced bytes separate from device-only references to the same photo.
// Otherwise sharing one member's picture would also reveal another's on pull.
const preparePhoto = async <T extends Partial<ProjectPerson>>(input: T): Promise<T> => {
  const hash = input.avatarBlobHash
  if (!hash || input.avatarSyncHash !== hash || hash.startsWith('member-photo-')) return input
  const photo = await db.syncBlobCache.get(hash)
  if (!photo) throw new Error('Missing project member photo')
  const shared = `member-photo-${hash}`
  await db.syncBlobCache.put({ ...photo, hash: shared })
  return { ...input, avatarBlobHash: shared, avatarSyncHash: shared }
}

// Sync capture writes both outbox entries in this transaction. A failed contact
// write must not leave a member behind that a retry would add a second time.
const saveMember = async <T extends ProjectPerson | null>(write: () => Promise<T>) => {
  const saved = await db.transaction('rw', db.projects, db.projectPeople, db.lifePeople, db.syncBlobCache, async () => {
    const member = await write()
    if (member) await syncProjectPersonToLife(member)
    return member
  })
  if (saved) requestSyncHandoff()
  return saved
}

export const projectPeopleRepo = {
  async listByProject(projectId: string) {
    return db.projectPeople.where('projectId').equals(projectId).sortBy('createdAt')
  },
  async create(data: ProjectPersonCreateInput) {
    const person = withBase({
      projectId: data.projectId,
      name: data.name.trim(),
      roleType: data.roleType,
      phone: data.phone?.trim() ?? '',
      email: data.email?.trim() ?? '',
      note: data.note?.trim() ?? '',
      avatarBlobHash: data.avatarBlobHash,
      avatarSyncHash: data.avatarSyncHash === data.avatarBlobHash ? data.avatarSyncHash : undefined,
      avatarSeed: data.avatarSeed,
    } satisfies Omit<ProjectPerson, 'id' | 'createdAt' | 'updatedAt'>)
    return saveMember(async () => {
      const saved = await preparePhoto(person)
      await db.projectPeople.add(saved)
      return saved
    })
  },
  async update(id: string, patch: Partial<Omit<ProjectPerson, 'id' | 'createdAt' | 'updatedAt' | 'projectId'>>) {
    return saveMember(async () => {
      const current = await db.projectPeople.get(id)
      if (!current) return null
      const next = touch({
        ...current,
        ...await preparePhoto(patch),
        name: typeof patch.name === 'string' ? patch.name.trim() : current.name,
        phone: typeof patch.phone === 'string' ? patch.phone.trim() : current.phone,
        email: typeof patch.email === 'string' ? patch.email.trim() : current.email,
        note: typeof patch.note === 'string' ? patch.note.trim() : current.note,
      })
      if (next.avatarSyncHash !== next.avatarBlobHash) delete next.avatarSyncHash
      await db.projectPeople.put(next)
      return next
    })
  },
  async remove(id: string) {
    const current = await db.projectPeople.get(id)
    await db.projectPeople.delete(id)
    if (current) {
      const deletedAt = Date.now()
      enqueueSyncOperationInBackground('projectPeople', 'delete', { id: current.id, updatedAt: deletedAt, projectId: current.projectId }, deletedAt)
    }
    const linked = await db.lifePeople.where('sourceProjectPersonId').equals(id).first()
    if (linked) {
      const deletedAt = Date.now()
      await db.lifePeople.delete(linked.id)
      enqueueSyncOperationInBackground('lifePeople', 'delete', { id: linked.id, updatedAt: deletedAt, sourceProjectPersonId: id }, deletedAt)
    }
  },
}
