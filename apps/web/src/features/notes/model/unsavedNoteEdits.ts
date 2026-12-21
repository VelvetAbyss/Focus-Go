import type { NoteDraft } from '../../../data/repositories/notesRepo'
import { createUnsavedEditJournal } from '../../../shared/utils/unsavedEdit'

// A note opened from a task and the full editor share one recovery entry.
export const unsavedNoteEdits = createUnsavedEditJournal<NoteDraft>('focusgo.notes.unsavedEdit')
