import type { NoteDraft } from '../../../data/repositories/notesRepo'
import { createUnsavedEditJournal, type UnsavedEdit } from '../../../shared/utils/unsavedEdit'

// Old tabs rewrite the entire shared key. Give each new typing session its
// own key so unrelated writes cannot remove another tab's recovery draft.
const key = 'focusgo.notes.unsavedEdit'
export const isNoteJournal = (name: string) => name === key || name.startsWith(key + ':')
export class PendingNoteEditsError extends Error {
  constructor() { super('Unsaved note edits') }
}
type JournalDraft = NoteDraft & { unassigned?: boolean }
// A shared legacy key can contain both active edits and drafts that have
// lost their source. Never put the latter in another account's archive.
export const noteJournalForBackup = (name: string, value: string, targets: Set<string>) => {
  const belongs = (edit: UnsavedEdit<JournalDraft>) => {
    const base = edit?.patch?.linkedBase
    return edit?.patch && !edit.patch.unassigned && Number.isFinite(edit.at) &&
      (name === key || (base?.draftId && name === key + ':' + base.draftId)) &&
      targets.has(base?.targetCopyId ?? edit.id)
  }
  try {
    const parsed = JSON.parse(value)
    if (belongs(parsed)) return value
    const entries = Object.entries<UnsavedEdit<JournalDraft>>(parsed.edits)
      .filter(([id, edit]) => id === edit?.id && belongs(edit))
    if (entries.length) return JSON.stringify({ version: 2, edits: Object.fromEntries(entries) })
  } catch { /* Unreadable recovery records stay on their original device. */ }
}

const legacy = createUnsavedEditJournal<JournalDraft>(key)
const journalFor = (edit: UnsavedEdit<NoteDraft>) => {
  const draftId = edit.patch.linkedBase?.draftId
  return draftId ? createUnsavedEditJournal<JournalDraft>(key + ':' + draftId) : legacy
}

export const NOTE_DRAFT_CHANGED = 'focusgo:note-draft-changed'
const notify = (writing: boolean) => {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(NOTE_DRAFT_CHANGED, { detail: writing }))
}
// When both storage paths fail, even a recovery copy isn't guaranteed.
// Keep only revision identifiers, never another copy of the user's text.
const unprotected = new Map<string, { at: number; copyId?: string }>()
const slot = (edit: UnsavedEdit<NoteDraft>) => edit.patch.linkedBase?.draftId ?? edit.id

const isNote = (value: unknown): value is { id: string; deletedAt?: unknown } =>
  !!value && typeof value === 'object' && 'id' in value && typeof value.id === 'string'

export const unsavedNoteEdits = {
  list() {
    const edits = legacy.list().filter(edit => !edit.patch.unassigned)
    try {
      for (const name of Object.keys(window.localStorage)) {
        if (!name.startsWith(key + ':')) continue
        for (const edit of createUnsavedEditJournal<JournalDraft>(name).list()) {
          if (!edit.patch.unassigned && name === key + ':' + edit.patch.linkedBase?.draftId) edits.push(edit)
        }
      }
    } catch {
      // Storage may be unavailable. The async IndexedDB write still runs.
    }
    return edits
  },
  assertRestorable(rows: unknown[]) {
    const drafts = unsavedNoteEdits.list()
    if (!drafts.length) return drafts
    const notes = new Map(rows.filter(isNote).map(row => [row.id, row]))
    // Only interrupt for drafts that Notes can replay. Orphan journals
    // stay on the device even when their original can no longer be opened.
    for (const edit of drafts) {
      const base = edit.patch.linkedBase
      const target = notes.get(base?.targetCopyId ?? edit.id)
      if (!target || (!base && target.deletedAt) || (base && notes.has(base.copyId))) continue
      throw new PendingNoteEditsError()
    }
    return drafts
  },
  async beforeRestore(readNotes: () => Promise<unknown[]>, incoming?: unknown[]) {
    if (!unsavedNoteEdits.list().length) return
    const drafts = unsavedNoteEdits.assertRestorable(await readNotes())
    // A matching id in an incoming file does not establish ownership of an
    // orphan draft. Keep the text locally without replaying it onto that row.
    if (!incoming?.length) return
    const incomingIds = new Set(incoming.filter(isNote).map(row => row.id))
    for (const edit of drafts) {
      const target = edit.patch.linkedBase?.targetCopyId ?? edit.id
      if (!incomingIds.has(target)) continue
      if (!journalFor(edit).stash({ ...edit, patch: { ...edit.patch, unassigned: true } })) {
        throw new Error('Could not preserve unassigned note draft')
      }
      notify(false)
    }
  },
  hasUnprotected: () => unprotected.size > 0,
  stash(edit: UnsavedEdit<NoteDraft>) {
    const journal = journalFor(edit)
    const base = edit.patch.linkedBase
    let stored = journal.stash(edit)
    // Inline images may leave enough space for the edit but not a second
    // copy of the original. In that case recovery must keep both versions.
    if (!stored && base && edit.patch.contentMd !== undefined) {
      stored = journal.stash({ ...edit, patch: { ...edit.patch, linkedBase: {
        title: base.title, contentMd: '', draftId: base.draftId, copyId: base.copyId, targetCopyId: base.targetCopyId, unverified: true,
      } } })
    }
    if (stored) unprotected.delete(slot(edit))
    else unprotected.set(slot(edit), { at: edit.at, copyId: base?.copyId })
    notify(true)
    return stored
  },
  acknowledge(edit: UnsavedEdit<NoteDraft>) {
    // Separate tabs can choose the same millisecond for different edits.
    journalFor(edit).clear(edit.id, edit.at, patch => patch.linkedBase?.copyId === edit.patch.linkedBase?.copyId
      || (!patch.linkedBase && edit.patch.linkedBase?.copyId === legacyId(edit)))
    const missing = unprotected.get(slot(edit))
    if (missing?.at === edit.at && missing.copyId === edit.patch.linkedBase?.copyId) unprotected.delete(slot(edit))
    notify(false)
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
