import type { DiaryEntry } from '../../data/models/types'
import { LOCAL_ACCOUNT_OWNER_KEY } from '../../config/accountOwnership'
import { createUnsavedEditJournal, type UnsavedEdit } from '../../shared/utils/unsavedEdit'

export type DiaryEditGuard = {
  base: DiaryEntry
  owner: string | null | undefined
  draftId?: string
  copyId: string
  unverified?: boolean
}
type Patch = Pick<DiaryEntry, 'contentMd' | 'contentJson'> & { guard?: DiaryEditGuard; unassigned?: boolean }
export type DiaryEdit = UnsavedEdit<Patch>

export const diaryOwner = () => {
  try { return typeof localStorage === 'undefined' ? null : localStorage.getItem(LOCAL_ACCOUNT_OWNER_KEY) }
  catch { return undefined }
}
export const DIARY_DRAFT_CHANGED = 'focusgo:diary-draft-changed'
const notify = () => window.dispatchEvent(new Event(DIARY_DRAFT_CHANGED))
const key = 'focusgo.diary.unsavedEdit'
const legacy = createUnsavedEditJournal<Patch>(key)
const journal = (edit: DiaryEdit) => {
  const slot = edit.patch.guard?.draftId
  return slot ? createUnsavedEditJournal<Patch>(key + ':' + slot) : legacy
}

export const isDiaryJournal = (name: string) => name === key || name.startsWith(key + ':')

const belongsToSlot = (name: string, edit: DiaryEdit) => {
  const { guard, contentMd } = edit.patch
  if (!guard || !guard.draftId || !guard.base || !guard.copyId?.startsWith('diary-copy-')) return false
  const { base } = guard
  return name === key + ':' + guard.draftId && typeof contentMd === 'string'
    && (guard.owner === null || typeof guard.owner === 'string')
    && (base.id === edit.id || base.id?.startsWith('diary-copy-')) && base.id !== guard.copyId
    && typeof base.contentMd === 'string' && typeof base.dateKey === 'string'
    && Number.isFinite(base.entryAt) && Array.isArray(base.tags)
}

// An outgoing account's interrupted edits must not travel in another
// account's backup. Old unscoped journals stay on the original device.
export const canTransferDiaryJournal = (name: string, value: string) => {
  if (!isDiaryJournal(name)) return true
  if (name === key) return false
  try {
    const entries = Object.values(JSON.parse(value).edits) as DiaryEdit[]
    return entries.length === 1 && entries[0].patch.guard?.owner === diaryOwner()
      && belongsToSlot(name, entries[0])
  } catch { return false }
}

export const unsavedDiaryEdits = {
  list(allOwners = false) {
    const edits = legacy.list().filter(edit =>
      !edit.patch.unassigned && !edit.patch.guard && typeof edit.patch.contentMd === 'string')
    try {
      const owner = diaryOwner()
      for (const name of Object.keys(window.localStorage)) {
        if (!name.startsWith(key + ':')) continue
        for (const edit of createUnsavedEditJournal<Patch>(name).list()) {
          const guard = edit.patch.guard
          if (!guard || !belongsToSlot(name, edit)) continue
          if (allOwners || owner === guard.owner) edits.push(edit)
        }
      }
    } catch { /* Storage disabled. The editor still attempts an IndexedDB write. */ }
    return edits
  },
  // An unscoped legacy draft with no original must not acquire a new
  // owner just because a restored backup happens to contain the same id.
  async beforeRestore(currentIds: () => Promise<Set<string>>) {
    if (!legacy.list().length) return
    const ids = await currentIds()
    for (const edit of legacy.list()) {
      if (ids.has(edit.id) || edit.patch.unassigned) continue
      if (!legacy.stash({ ...edit, patch: { ...edit.patch, unassigned: true } })) {
        throw new Error('Could not preserve unassigned diary draft')
      }
    }
  },
  stash(edit: DiaryEdit) {
    const store = journal(edit)
    if (store.stash(edit)) {
      notify()
      return true
    }
    const guard = edit.patch.guard
    if (!guard) return false
    // A large inline image can leave room for one copy but not two.
    // Without the original body recovery must never replace a live row.
    const saved = store.stash({ ...edit, patch: { ...edit.patch, guard: {
      ...guard, base: { ...guard.base, contentMd: '', contentJson: null }, unverified: true,
    } } })
    if (saved) notify()
    return saved
  },
  acknowledge(edit: DiaryEdit) {
    journal(edit).clear(edit.id, edit.at, patch => patch.guard?.copyId === edit.patch.guard?.copyId)
    notify()
  },
}
