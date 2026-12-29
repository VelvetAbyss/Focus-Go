import type { DiaryEntry, NoteItem } from '../../data/models/types'

type EditorCommit = (
  | { kind: 'note'; record: NoteItem }
  | { kind: 'diary'; record: DiaryEntry }
) & { replaces?: string }
type Listener = (commit: EditorCommit) => void

// Local to this tab. Listeners only receive successful writes while mounted.
const listeners = new Set<Listener>()

export function subscribeEditorCommits(listener: Listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function notifyEditorCommit(commit: EditorCommit) {
  for (const listener of listeners) listener(commit)
}
