import type { NoteItem } from '../../../data/models/types'
import { createUnsavedEditJournal } from '../../../shared/utils/unsavedEdit'

// A note opened from a task and the full editor share one recovery entry.
export const unsavedNoteEdits = createUnsavedEditJournal<Partial<NoteItem>>('focusgo.notes.unsavedEdit')
