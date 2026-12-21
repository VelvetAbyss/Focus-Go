import type { NoteDraft } from '../../../data/repositories/notesRepo'
import { createUnsavedEditJournal, type UnsavedEdit } from '../../../shared/utils/unsavedEdit'

// Old tabs rewrite the entire shared key. Give each new typing session its
// own key so unrelated writes cannot remove another tab's recovery draft.
const key = 'focusgo.notes.unsavedEdit'
const legacy = createUnsavedEditJournal<NoteDraft>(key)
const journalFor = (edit: UnsavedEdit<NoteDraft>) => {
  const draftId = edit.patch.linkedBase?.draftId
  return draftId ? createUnsavedEditJournal<NoteDraft>(key + ':' + draftId) : legacy
}

export const unsavedNoteEdits = {
  list() {
    const edits = legacy.list()
    try {
      for (const name of Object.keys(window.localStorage)) {
        if (!name.startsWith(key + ':')) continue
        for (const edit of createUnsavedEditJournal<NoteDraft>(name).list()) {
          if (name === key + ':' + edit.patch.linkedBase?.draftId) edits.push(edit)
        }
      }
    } catch {
      // Storage may be unavailable. The async IndexedDB write still runs.
    }
    return edits
  },
  stash(edit: UnsavedEdit<NoteDraft>) {
    const journal = journalFor(edit)
    if (journal.stash(edit)) return true
    // Inline images may leave enough space for the edit but not a second
    // copy of the original. In that case recovery must keep both versions.
    const base = edit.patch.linkedBase
    if (!base || edit.patch.contentMd === undefined) return false
    return journal.stash({ ...edit, patch: { ...edit.patch, linkedBase: {
      title: base.title, contentMd: '', draftId: base.draftId, copyId: base.copyId, targetCopyId: base.targetCopyId, unverified: true,
    } } })
  },
  acknowledge(edit: UnsavedEdit<NoteDraft>) {
    // Separate tabs can choose the same millisecond for different edits.
    journalFor(edit).clear(edit.id, edit.at, patch => patch.linkedBase?.copyId === edit.patch.linkedBase?.copyId
      || (!patch.linkedBase && edit.patch.linkedBase?.copyId === legacyId(edit)))
  },
}

const legacyId = (edit: UnsavedEdit<NoteDraft>) => 'recovered-' + edit.id + '-' + edit.at

// A wall clock cannot establish which text a legacy editor actually saw.
export const recoveryDraft = (edit: UnsavedEdit<NoteDraft>, source: { title: string; contentMd: string }): NoteDraft =>
  edit.patch.linkedBase ? edit.patch : {
    ...edit.patch, linkedBase: {
      title: source.title, contentMd: source.contentMd, copyId: legacyId(edit), unverified: true,
    },
  }
