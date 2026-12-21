import type { NoteCreateInput, NoteUpdateInput } from '@focus-go/core'
import { db } from '../db'
import { dbService } from '../services/dbService'

// Kept in the local recovery journal only. Never persist this metadata
// on the note itself or send it to sync.
export type NoteDraft = NoteUpdateInput & {
  linkedBase?: { title: string; contentMd: string; copyId: string; targetCopyId?: string }
}

const updateNote = (id: string, draft: NoteDraft) => {
  const { linkedBase, ...patch } = draft
  if (!linkedBase) return dbService.notes.update(id, patch)
  return db.transaction('rw', [db.notes, db.domainEvents, db.pendingSyncChanges], async () => {
    const existingCopy = await db.notes.get(linkedBase.copyId)
    const current = await db.notes.get(linkedBase.targetCopyId ?? id)
    const title = patch.title ?? linkedBase.title
    const contentMd = patch.contentMd ?? linkedBase.contentMd
    // A reload can interrupt the journal acknowledgement after the copy
    // committed. Replaying that same edit must never create another copy.
    if (existingCopy && existingCopy.title === title && existingCopy.contentMd === contentMd && !existingCopy.deletedAt) {
      return existingCopy
    }
    if (!current || existingCopy) return undefined
    // Replaying a committed edit must not change timestamps or enqueue a
    // second event. Rich editor patches still need their normal codec.
    if (!current.deletedAt && Object.keys(patch).every(key =>
      (key === 'title' || key === 'contentMd') && patch[key] === current[key],
    )) return current
    const divergent = current.deletedAt
      || (patch.title !== undefined && current.title !== linkedBase.title && current.title !== title)
      || (patch.contentMd !== undefined && current.contentMd !== linkedBase.contentMd && current.contentMd !== contentMd)
    if (!divergent) return dbService.notes.update(current.id, patch)
    // Keep the remote edit or trash state. The local text remains accessible
    // in the notebook without silently restoring a deleted task link.
    return dbService.notes.create({ id: linkedBase.copyId, title, contentMd, collection: 'all-notes' })
  })
}

// IndexedDB is the source of truth. A second list cache could be overwritten
// by a read that started before a save and finished after it.
export const notesRepo = {
  list: () => dbService.notes.list(),
  listTrash: () => dbService.notes.listTrash(),
  create: (data?: NoteCreateInput) => dbService.notes.create(data),
  update: updateNote,
  softDelete: (id: string) => dbService.notes.softDelete(id),
  restore: (id: string) => dbService.notes.restore(id),
  hardDelete: (id: string) => dbService.notes.hardDelete(id),
}
