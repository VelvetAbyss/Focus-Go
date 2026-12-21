import Dexie from 'dexie'
import type { NoteCreateInput, NoteUpdateInput } from '@focus-go/core'
import { getNoteListText } from '../../features/notes/model/noteListText'
import { db } from '../db'
import { stableStringify } from '../sync/content'
import { dbService } from '../services/dbService'

// Kept in the local recovery journal only. Never persist this metadata
// on the note itself or send it to sync.
export type NoteDraft = NoteUpdateInput & {
  linkedBase?: {
    title: string
    contentMd: string
    contentJson?: Record<string, unknown> | null
    copyId: string
    draftId?: string
    targetCopyId?: string
    unverified?: boolean
  }
}

// Sync canonicalizes JSON key order. IndexedDB and older rows also differ
// on whether an absent rich document is null or undefined.
const sameDocument = (a: NoteDraft['contentJson'], b: NoteDraft['contentJson']) =>
  a === b || stableStringify(a ?? null) === stableStringify(b ?? null)

const updateNote = (id: string, draft: NoteDraft) => {
  const { linkedBase, ...patch } = draft
  if (!linkedBase) return dbService.notes.update(id, patch)
  return db.transaction('rw', [db.notes, db.domainEvents, db.pendingSyncChanges], async () => {
    const existingCopy = await db.notes.get(linkedBase.copyId)
    const current = await db.notes.get(linkedBase.targetCopyId ?? id)
    const title = patch.title ?? linkedBase.title
    const contentMd = patch.contentMd ?? linkedBase.contentMd
    // The same revision can be replayed by another tab after commit but
    // before its journal acknowledgement. Never overwrite a changed copy.
    const editor = patch.editorMode === 'document'
    const sameBody = (note: NonNullable<typeof current>) => note.contentMd === contentMd && (
      !editor || (note.crdtState === patch.crdtState && sameDocument(note.contentJson, patch.contentJson))
    )
    if (existingCopy && existingCopy.title === title && sameBody(existingCopy) && !existingCopy.deletedAt) return existingCopy
    if (!current || existingCopy) return undefined

    // The rich editor sends the whole document, including its last displayed
    // title. A task-panel rename must survive a body-only edit.
    const autoTitle = editor && (['en', 'zh'] as const).find(language =>
      title === getNoteListText({ title: '', contentMd, excerpt: '' }, language).title)
    const bothGenerated = autoTitle && current.contentMd !== linkedBase.contentMd && current.title === getNoteListText({
      title: '', contentMd: current.contentMd, excerpt: '',
    }, autoTitle).title
    if (editor && !bothGenerated && current.title !== linkedBase.title && (title === linkedBase.title || autoTitle)) {
      delete patch.title
    }
    const titleConflict = !bothGenerated && patch.title !== undefined && current.title !== linkedBase.title && current.title !== title
    const titleMatches = bothGenerated || patch.title === undefined || current.title === title
    if (!current.deletedAt && titleMatches && (
      (editor && sameBody(current)) ||
      Object.keys(patch).every(key => (key === 'title' || key === 'contentMd') && patch[key] === current[key])
    )) return current

    const changedBody = patch.contentMd !== undefined && !sameBody(current) && (
      current.contentMd !== linkedBase.contentMd ||
      (linkedBase.contentJson !== undefined && !sameDocument(current.contentJson, linkedBase.contentJson))
    )
    if (!current.deletedAt && !titleConflict && !linkedBase.unverified) {
      if (!changedBody) return dbService.notes.update(current.id, patch)
      // Only compatible Yjs histories can merge. A task-panel replacement
      // clears the old history, so the stale editor needs a separate copy.
      if (patch.crdtState && current.crdtState) {
        const { containsNoteCrdtState, mergeNoteCrdt } = await Dexie.waitFor(import('../sync/noteCrdt'))
        if (mergeNoteCrdt({ ...current }, { ...patch })) {
          if (titleMatches && containsNoteCrdtState(current.crdtState, patch.crdtState)) return current
          return dbService.notes.update(current.id, patch)
        }
      }
    }
    // Keep the current note and its task link intact. Save formatting and
    // the editor history together so a second reload remains editable.
    const keepBody = patch.contentMd === undefined && current.contentMd === contentMd
    return dbService.notes.create({
      id: linkedBase.copyId, title, contentMd, collection: current.collection, tags: current.tags,
      contentJson: keepBody ? current.contentJson : patch.contentJson,
      crdtState: keepBody ? current.crdtState : patch.crdtState,
    })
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
