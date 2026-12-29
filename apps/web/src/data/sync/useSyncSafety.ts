import { DIARY_DRAFT_CHANGED, isDiaryJournal, unsavedDiaryEdits } from '../../features/diary/unsavedDiaryEdits'
import { NOTE_DRAFT_CHANGED, isNoteJournal, unsavedNoteEdits } from '../../features/notes/model/unsavedNoteEdits'
import { db } from '../db'
import { liveQuery } from 'dexie'
import { useEffect, useState } from 'react'
import { readSyncSafety, type SyncSafety } from './safety'

type NoteDraftState = 'saving' | 'pending' | 'unprotected' | null

// A note isn't in the outbox until its local write succeeds. Suppress the
// previous cloud check immediately, but let the editors' normal 250–280ms
// debounce complete quietly before checking a potentially large journal.
const useNoteDraftState = () => {
  const [draft, setDraft] = useState<NoteDraftState>(null)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    let settleAt = 0
    let subscription: { unsubscribe: () => void } | undefined
    const inspect = () => {
      if (unsavedNoteEdits.hasUnprotected()) return setDraft('unprotected')
      const targets = unsavedNoteEdits.list().map(edit => edit.patch.linkedBase?.targetCopyId ?? edit.id)
      if (!targets.length) return setDraft(null)
      // Orphan journals stay on this device. Only check keys in the active
      // workspace and re-evaluate if a target is restored or removed.
      subscription = liveQuery(() => db.notes.where(':id').anyOf(targets).count()).subscribe({
        next: count => setDraft(count ? 'pending' : null),
        error: () => setDraft('unprotected'),
      })
    }
    const refresh = (writing: boolean) => {
      clearTimeout(timer)
      subscription?.unsubscribe()
      if (writing) {
        settleAt = Date.now() + 550
        setDraft(previous => previous ?? 'saving')
      }
      // An acknowledgement from one tab must not turn a second editor's
      // normal debounce into an alert.
      timer = setTimeout(inspect, Math.max(0, settleAt - Date.now()))
    }
    const local = (event: Event) => refresh((event as CustomEvent<boolean>).detail)
    const peer = (event: StorageEvent) => {
      if (event.key === null || isNoteJournal(event.key)) refresh(event.newValue !== null)
    }
    inspect()
    window.addEventListener(NOTE_DRAFT_CHANGED, local)
    window.addEventListener('storage', peer)
    return () => {
      clearTimeout(timer)
      subscription?.unsubscribe()
      window.removeEventListener(NOTE_DRAFT_CHANGED, local)
      window.removeEventListener('storage', peer)
    }
  }, [])
  return draft
}

export const useSyncSafety = () => {
  const noteDraft = useNoteDraftState()
  const [safety, setSafety] = useState<SyncSafety | null>(null)
  const [failed, setFailed] = useState(false)
  const [online, setOnline] = useState(() => navigator.onLine)
  const [now, setNow] = useState(Date.now)
  const [diaryPending, setDiaryPending] = useState(() => unsavedDiaryEdits.list().some(edit => !!edit.patch.guard))
  useEffect(() => {
    // Do not flash an alert for the short handoff to a normal local write.
    let timer: ReturnType<typeof setTimeout>
    const refresh = () => {
      clearTimeout(timer)
      timer = setTimeout(() => setDiaryPending(unsavedDiaryEdits.list().some(edit => !!edit.patch.guard)), 150)
    }
    const onStorage = (event: StorageEvent) => { if (!event.key || isDiaryJournal(event.key)) refresh() }
    window.addEventListener('storage', onStorage)
    window.addEventListener(DIARY_DRAFT_CHANGED, refresh)
    return () => {
      window.removeEventListener('storage', onStorage)
      window.removeEventListener(DIARY_DRAFT_CHANGED, refresh)
      clearTimeout(timer)
    }
  }, [])
  useEffect(() => {
    let subscription: { unsubscribe: () => void } | undefined
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    const watch = () => { subscription = liveQuery(() => readSyncSafety()).subscribe({
      next: value => { setSafety(value); setFailed(false) },
      error: () => { setSafety(null); setFailed(true); retryTimer = setTimeout(watch, 5000) },
    }) }
    watch()
    const onNetwork = () => setOnline(navigator.onLine)
    window.addEventListener('online', onNetwork)
    window.addEventListener('offline', onNetwork)
    const timer = window.setInterval(() => setNow(Date.now()), 10_000)
    return () => {
      subscription?.unsubscribe()
      clearTimeout(retryTimer)
      window.removeEventListener('online', onNetwork)
      window.removeEventListener('offline', onNetwork)
      clearInterval(timer)
    }
  }, [])
  return { safety, failed, online, now, diaryPending, noteDraft }
}
