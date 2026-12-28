import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { FocusTimerSnapshot, FocusTimerStatus } from '../../data/models/types'
import { focusRepo } from '../../data/repositories/focusRepo'
import { usePageActivity, useVisibleInterval } from '../../shared/hooks/usePageActivity'
import { getPlatform } from '../../platform'
import { t } from '../../shared/i18n/translator'
import { readFocusCompletionSoundEnabled, readLanguage } from '../../shared/prefs/preferences'
import { playInteractionSound } from '../../shared/sound/interactionSounds'
import { useToast } from '../../shared/ui/toast/toast'
import { readFocusTaskId } from './focusTask'

const FOCUS_TIMER_EVENT = 'focus:timer-updated'
const SESSION_KEY = 'focusgo.timer.sessionId'

const clampDuration = (value: number) => {
  if (!Number.isFinite(value)) return 25
  const stepped = Math.round(value / 5) * 5
  return Math.max(15, Math.min(120, stepped))
}

const clampRemaining = (value: number) => {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.floor(value))
}

const randomSessionId = () => {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

const getOrCreateSessionId = () => {
  const existing = window.sessionStorage.getItem(SESSION_KEY)
  if (existing) return existing
  const next = randomSessionId()
  window.sessionStorage.setItem(SESSION_KEY, next)
  return next
}

// Every mounted timer (sidebar + focus page) notices the end of the same session.
const completingSessions = new Set<string>()
let lastAnnouncedEndsAt: number | null = null

// All controls in this tab share the lock, including ones mounted mid-start.
let startingSession = false
let durationWrite: { minutes: number; saved: Promise<boolean> } | null = null
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
const notify = () => listeners.forEach(listener => listener())
const isStarting = () => startingSession
const pendingMinutes = () => durationWrite?.minutes ?? null
const setStarting = (value: boolean) => {
  startingSession = value
  notify()
}

/** Chime and, when the window isn't in front, a system notification — once per session. */
const announceCompletion = (endsAt: number | undefined) => {
  const key = endsAt ?? Date.now()
  if (lastAnnouncedEndsAt === key) return
  lastAnnouncedEndsAt = key
  // A session that ran out while the app was closed is just recorded, not announced late.
  if (endsAt && Date.now() - endsAt > 2 * 60 * 1000) return
  const language = readLanguage()
  if (readFocusCompletionSoundEnabled()) playInteractionSound('finish')
  const body = t('focus.sessionComplete', language)
  const unseen = document.visibilityState !== 'visible' || !document.hasFocus()
  if (unseen && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      const notification = new Notification('Focus&go', { body, tag: 'focus-session-complete' })
      notification.onclick = () => {
        window.focus()
        notification.close()
      }
      return
    } catch {
      // fall through to the platform notification
    }
  }
  // Desktop: native OS notification (a no-op in the browser build).
  void getPlatform().notify('Focus&go', body)
}

let lastTrayTimer = ''

/** Desktop: the session in the menu bar / tray (a no-op on the web). The shell counts it down itself. */
const showInTray = (snapshot: FocusTimerSnapshot) => {
  const timer = snapshot.status === 'running' && snapshot.endsAt
    ? { endsAt: snapshot.endsAt }
    : snapshot.status === 'paused' && snapshot.remainingSeconds > 0
      ? { pausedSeconds: snapshot.remainingSeconds }
      : null
  const key = JSON.stringify(timer)
  if (key === lastTrayTimer) return
  lastTrayTimer = key
  void getPlatform().setFocusTimer(timer)
}

const buildIdleSnapshot = (durationMinutes: number, sessionId: string): FocusTimerSnapshot => ({
  status: 'idle',
  durationMinutes,
  remainingSeconds: durationMinutes * 60,
  activeSessionId: null,
  sessionId,
})

const deriveRemainingSeconds = (snapshot: FocusTimerSnapshot, now: number) => {
  if (snapshot.status !== 'running' || !snapshot.endsAt) return clampRemaining(snapshot.remainingSeconds)
  return Math.max(0, Math.ceil((snapshot.endsAt - now) / 1000))
}

const normalizeSnapshot = (
  timer: FocusTimerSnapshot | null | undefined,
  fallbackDurationMinutes: number,
  sessionId: string,
  now: number
): FocusTimerSnapshot => {
  const fallbackDuration = clampDuration(fallbackDurationMinutes)
  if (!timer) return buildIdleSnapshot(fallbackDuration, sessionId)

  const durationMinutes = clampDuration(timer.durationMinutes || fallbackDuration)
  const base: FocusTimerSnapshot = {
    ...timer,
    durationMinutes,
    sessionId: timer.sessionId ?? sessionId,
  }

  if (base.status === 'running') {
    if (base.sessionId !== sessionId) {
      return buildIdleSnapshot(durationMinutes, sessionId)
    }
    const remainingSeconds = deriveRemainingSeconds(base, now)
    return {
      ...base,
      remainingSeconds,
      activeSessionId: base.activeSessionId ?? null,
    }
  }

  if (base.status === 'paused' || base.status === 'completed' || base.status === 'idle') {
    return {
      ...base,
      remainingSeconds: clampRemaining(base.remainingSeconds ?? durationMinutes * 60),
      activeSessionId: base.activeSessionId ?? null,
    }
  }

  return buildIdleSnapshot(durationMinutes, sessionId)
}

export type SharedFocusTimerState = {
  status: FocusTimerStatus
  durationMinutes: number
  remainingSeconds: number
  activeSessionId: string | null
  lastCompletedAt?: number
  running: boolean
  starting: boolean
}

type UseSharedFocusTimerOptions = {
  defaultDurationMinutes: number
}

export const useSharedFocusTimer = ({ defaultDurationMinutes }: UseSharedFocusTimerOptions) => {
  const pageActivity = usePageActivity()
  const toast = useToast()
  const starting = useSyncExternalStore(subscribe, isStarting, isStarting)
  const pendingDuration = useSyncExternalStore(subscribe, pendingMinutes, pendingMinutes)
  const sessionIdRef = useRef<string | null>(null)
  const revisionRef = useRef(0)
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [snapshot, setSnapshot] = useState<FocusTimerSnapshot>(() => ({
    status: 'idle',
    durationMinutes: clampDuration(defaultDurationMinutes),
    remainingSeconds: clampDuration(defaultDurationMinutes) * 60,
    activeSessionId: null,
  }))
  const snapshotRef = useRef(snapshot)

  useEffect(() => {
    snapshotRef.current = snapshot
  }, [snapshot])

  const applySnapshot = useCallback((next: FocusTimerSnapshot) => {
    revisionRef.current += 1
    snapshotRef.current = next
    setSnapshot(next)
    setLoadState('ready')
    showInTray(next)
  }, [])

  const persistSnapshot = useCallback(async (snapshot: FocusTimerSnapshot, taskId?: string) => {
    let next = snapshot
    if (snapshot.status === 'running' && !snapshot.activeSessionId) {
      next = await focusRepo.startTimer(snapshot, taskId ?? readFocusTaskId())
    } else {
      await focusRepo.updateTimer(snapshot)
    }
    // Share the durable snapshot directly, without N more reads from mounted timers.
    const detail = next.status === 'running'
      ? { ...next, remainingSeconds: deriveRemainingSeconds(next, Date.now()) }
      : next
    window.dispatchEvent(new CustomEvent(FOCUS_TIMER_EVENT, { detail }))
  }, [])

  const loadFromStorage = useCallback(async () => {
    const revision = ++revisionRef.current
    const sessionId = sessionIdRef.current ?? getOrCreateSessionId()
    sessionIdRef.current = sessionId
    setLoadState(current => current === 'failed' ? 'loading' : current)
    try {
      const settings = await focusRepo.get()
      if (revision !== revisionRef.current) return
      // This tab's idle view and derived seconds must never replace another tab's timer.
      applySnapshot(normalizeSnapshot(settings?.timer, settings?.focusMinutes ?? defaultDurationMinutes, sessionId, Date.now()))
    } catch {
      if (revision === revisionRef.current) setLoadState('failed')
    }
  }, [applySnapshot, defaultDurationMinutes])

  const completeIfNeeded = useCallback(async () => {
    const current = snapshotRef.current
    if (current.status !== 'running') return
    const remaining = deriveRemainingSeconds(current, Date.now())
    if (remaining > 0) return

    const key = current.activeSessionId ?? String(current.endsAt)
    if (completingSessions.has(key)) return
    completingSessions.add(key)
    try {
      if (current.activeSessionId) {
        await focusRepo.completeSession(current.activeSessionId, {
          actualMinutes: current.durationMinutes,
        })
      }
      const finishedAt = Date.now()
      const next: FocusTimerSnapshot = {
        ...current,
        status: 'completed',
        remainingSeconds: 0,
        activeSessionId: null,
        endsAt: undefined,
        startedAt: undefined,
        pausedAt: finishedAt,
        lastCompletedAt: finishedAt,
        sessionId: sessionIdRef.current ?? current.sessionId,
      }
      await persistSnapshot(next)
      announceCompletion(current.endsAt)
    } finally {
      completingSessions.delete(key)
    }
  }, [persistSnapshot])

  useEffect(() => {
    void loadFromStorage()
  }, [loadFromStorage])

  useEffect(() => {
    const onExternalUpdate = (event: Event) => {
      const next = (event as CustomEvent<FocusTimerSnapshot>).detail
      if (next?.status) applySnapshot(next)
      else void loadFromStorage()
    }
    window.addEventListener(FOCUS_TIMER_EVENT, onExternalUpdate)
    return () => window.removeEventListener(FOCUS_TIMER_EVENT, onExternalUpdate)
  }, [applySnapshot, loadFromStorage])

  const tick = useCallback(() => {
    const current = snapshotRef.current
    const nextRemaining = deriveRemainingSeconds(current, Date.now())
    setSnapshot((prev) => {
      if (prev.status !== 'running') return prev
      if (prev.remainingSeconds === nextRemaining) return prev
      return { ...prev, remainingSeconds: nextRemaining }
    })
    if (nextRemaining <= 0) {
      void completeIfNeeded()
    }
  }, [completeIfNeeded])

  useVisibleInterval(tick, 1000, {
    enabled: snapshot.status === 'running',
    runOnVisible: true,
  })

  useEffect(() => {
    if (snapshot.status !== 'running' || pageActivity === 'visible') return
    const remainingMs = Math.max(0, deriveRemainingSeconds(snapshot, Date.now()) * 1000)
    const timeout = window.setTimeout(() => {
      void completeIfNeeded()
    }, remainingMs + 50)
    return () => window.clearTimeout(timeout)
  }, [completeIfNeeded, pageActivity, snapshot])

  const startForTask = useCallback(async (durationMinutes: number, taskId?: string) => {
    if (startingSession || snapshotRef.current.status === 'running' || snapshotRef.current.status === 'paused') return
    setStarting(true)
    try {
      const sessionId = sessionIdRef.current ?? getOrCreateSessionId()
      sessionIdRef.current = sessionId
      // A slower idle write must never land after the running snapshot.
      const selection = durationWrite
      const normalizedDuration = selection?.minutes ?? clampDuration(durationMinutes)
      const now = Date.now()
      if (selection && !await selection.saved) return false
      const endsAt = now + normalizedDuration * 60 * 1000
      const next: FocusTimerSnapshot = {
        status: 'running',
        durationMinutes: normalizedDuration,
        remainingSeconds: normalizedDuration * 60,
        startedAt: now,
        endsAt,
        pausedAt: undefined,
        activeSessionId: snapshotRef.current.activeSessionId ?? null,
        sessionId,
        lastCompletedAt: snapshotRef.current.lastCompletedAt,
      }
      await persistSnapshot(next, taskId)
    } catch {
      toast.push({ variant: 'error', message: t('focus.startFailed', readLanguage()) })
      return
    } finally {
      setStarting(false)
    }
    playInteractionSound('start')
    return true
  }, [persistSnapshot, toast])

  const start = useCallback(async (minutes: number) => { await startForTask(minutes) }, [startForTask])

  const pause = useCallback(async () => {
    const current = snapshotRef.current
    if (current.status !== 'running') return
    const now = Date.now()
    const remainingSeconds = deriveRemainingSeconds(current, now)
    const next: FocusTimerSnapshot = {
      ...current,
      status: 'paused',
      remainingSeconds,
      pausedAt: now,
      endsAt: undefined,
      sessionId: sessionIdRef.current ?? current.sessionId,
    }
    await persistSnapshot(next)
    playInteractionSound('pause')
  }, [persistSnapshot])

  const resume = useCallback(async () => {
    const current = snapshotRef.current
    if (startingSession || current.status !== 'paused') return
    const now = Date.now()
    const sessionId = sessionIdRef.current ?? getOrCreateSessionId()
    sessionIdRef.current = sessionId
    const targetDuration = clampDuration(current.durationMinutes || defaultDurationMinutes)
    const resumeSeconds = Math.max(1, current.remainingSeconds)
    const next: FocusTimerSnapshot = {
      ...current,
      status: 'running',
      durationMinutes: targetDuration,
      remainingSeconds: resumeSeconds,
      startedAt: now,
      endsAt: now + resumeSeconds * 1000,
      pausedAt: undefined,
      sessionId,
    }
    await persistSnapshot(next)
    playInteractionSound('resume')
  }, [defaultDurationMinutes, persistSnapshot])

  const reset = useCallback(async () => {
    if (startingSession) return
    const current = snapshotRef.current
    const sessionId = sessionIdRef.current ?? getOrCreateSessionId()
    sessionIdRef.current = sessionId
    const targetDuration = clampDuration(current.durationMinutes || defaultDurationMinutes)
    const next = buildIdleSnapshot(targetDuration, sessionId)
    await persistSnapshot(next)
    if (current.status !== 'idle') playInteractionSound('reset')
  }, [defaultDurationMinutes, persistSnapshot])

  const setDuration = useCallback(async (minutes: number) => {
    const current = snapshotRef.current
    if (startingSession || current.status === 'running' || current.status === 'paused') return
    const durationMinutes = clampDuration(minutes)
    const next: FocusTimerSnapshot = {
      ...current,
      durationMinutes,
      status: 'idle',
      remainingSeconds: durationMinutes * 60,
      sessionId: sessionIdRef.current ?? current.sessionId,
    }
    // Show the latest selection immediately in both controls, saving in click order.
    const previous = durationWrite
    const save = async () => {
      if (previous) await previous.saved
      try {
        await persistSnapshot(next)
        return true
      } catch {
        toast.push({ variant: 'error', message: t('focus.durationFailed', readLanguage()) })
        return false
      }
    }
    const write = { minutes: durationMinutes, saved: save() }
    durationWrite = write
    notify()
    await write.saved
    if (durationWrite === write) {
      durationWrite = null
      notify()
    }
  }, [persistSnapshot, toast])

  const state = useMemo<SharedFocusTimerState>(() => ({
    status: pendingDuration === null ? snapshot.status : 'idle',
    durationMinutes: pendingDuration ?? snapshot.durationMinutes,
    remainingSeconds: pendingDuration === null ? snapshot.remainingSeconds : pendingDuration * 60,
    activeSessionId: snapshot.activeSessionId ?? null,
    lastCompletedAt: snapshot.lastCompletedAt,
    running: snapshot.status === 'running',
    starting,
  }), [snapshot, starting, pendingDuration])

  return {
    state,
    loadState,
    start,
    startForTask,
    pause,
    resume,
    reset,
    setDuration,
    reload: loadFromStorage,
  }
}
