import { liveQuery } from 'dexie'
import { ensureSyncSession, isSyncAuthError, isSyncAuthRequired, pauseSyncForAuth, useSyncAuthRequired } from './auth'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { getAuth, refreshAuthProfile, subscribeAuth, useIsLoggedIn } from '../../store/auth'
import { dispatchSyncDataUpdated, SYNC_DATA_UPDATED_EVENT, SYNC_STATUS_CHANGED_EVENT, type SyncDataUpdatedDetail } from './constants'
import type { SyncEntityType } from './types'
import { accountRetryAt, SyncRateLimitError } from './rateLimit'
import { syncStateRepo } from './repository'
import type { SyncState } from './types'
import { usePageActivity } from '../../shared/hooks/usePageActivity'
import { seedDatabase } from '../seed'
import { SYNC_LOCAL_COMMIT_EVENT } from './capture'
import { subscribeSyncStream } from './stream'
import { db } from '../db'
import { symbolicNeedsUpload } from './safety'
import { prepareAppUpdate } from '../../shared/runtime/updateLifecycle'

type SyncContextValue = {
  state: SyncState | null
  retryAt: number
  enabled: boolean
  setEnabled: (enabled: boolean) => void
  syncNow: () => Promise<void>
}

const SyncContext = createContext<SyncContextValue | null>(null)
const CLOUD_SYNC_ENABLED_KEY = 'focusgo:cloud-sync-enabled'

const readSyncState = async (setState: (value: SyncState) => void) => {
  setState(await syncStateRepo.get())
}

const readCloudSyncEnabled = () => {
  if (typeof window === 'undefined') return true
  return window.localStorage.getItem(CLOUD_SYNC_ENABLED_KEY) !== '0'
}

const writeCloudSyncEnabled = (enabled: boolean) => {
  if (typeof window === 'undefined') return
  window.localStorage.setItem(CLOUD_SYNC_ENABLED_KEY, enabled ? '1' : '0')
}

const loadRxdbSync = () => import('./rxdb')

export const SyncProvider = ({ children }: { children: ReactNode }) => {
  const isLoggedIn = useIsLoggedIn()
  const authRequired = useSyncAuthRequired()
  const [state, setState] = useState<SyncState | null>(null)
  const [enabled, setEnabledState] = useState(readCloudSyncEnabled)
  const runningRef = useRef(false)
  const queuedEntitiesRef = useRef(new Set<SyncEntityType>())
  const fullSyncRequestedRef = useRef(false)
  const manualRequestedRef = useRef(false)
  const pendingRetryRef = useRef<number | undefined>(undefined)
  const changeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const syncNowRef = useRef<(trigger: string, entities?: SyncEntityType[], retryTicket?: number) => Promise<void>>(async () => {})
  const queueSync = useCallback((entities?: SyncEntityType[], delay = 500) => {
    if (!entities) fullSyncRequestedRef.current = true
    else entities.forEach(entity => queuedEntitiesRef.current.add(entity))
    if (changeTimerRef.current) return
    changeTimerRef.current = setTimeout(() => {
      changeTimerRef.current = undefined
      const requested = fullSyncRequestedRef.current ? undefined : [...queuedEntitiesRef.current]
      fullSyncRequestedRef.current = false
      queuedEntitiesRef.current.clear()
      void syncNowRef.current('change', requested)
    }, delay)
  }, [])
  const pageActivity = usePageActivity()

  const refreshState = useCallback(async () => {
    await readSyncState(setState)
  }, [])

  const setEnabled = useCallback((nextEnabled: boolean) => {
    writeCloudSyncEnabled(nextEnabled)
    setEnabledState(nextEnabled)
  }, [])

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === CLOUD_SYNC_ENABLED_KEY) setEnabledState(readCloudSyncEnabled())
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  const lastSyncEndedAtRef = useRef(0)
  const consecutiveErrorsRef = useRef(0)
  const syncNow = useCallback(async (trigger: string = 'manual', entities?: SyncEntityType[], retryTicket?: number) => {
    if (!enabled || !isLoggedIn || isSyncAuthRequired()) return
    if (runningRef.current) {
      if (trigger === 'manual') manualRequestedRef.current = true
      else if (retryTicket) pendingRetryRef.current = retryTicket
      else if (trigger === 'change' || trigger === 'online') {
        if (!entities) fullSyncRequestedRef.current = true
        else entities.forEach(entity => queuedEntitiesRef.current.add(entity))
      }
      return
    }
    // Cycle gate. Manual syncs and reconnects bypass; everything else waits:
    //  - 10s minimum between successful cycles
    //  - exponential backoff after errors (30s, 60s, 120s, ..., capped 5min)
    //    so a 500ing server doesn't get hammered every 30s.
    const sinceLast = Date.now() - lastSyncEndedAtRef.current
    const errorBackoffMs = consecutiveErrorsRef.current === 0
      ? 0
      : Math.min(30_000 * 2 ** (consecutiveErrorsRef.current - 1), 300_000)
    const minGapMs = Math.max(trigger === 'change' ? 1000 : 10_000, errorBackoffMs)
    if (!retryTicket && trigger !== 'manual' && trigger !== 'online' && sinceLast < minGapMs) {
      console.info('[sync] skipping', trigger, 'sinceLast', sinceLast, 'ms', 'errors', consecutiveErrorsRef.current, 'gap', minGapMs)
      if (trigger === 'change') queueSync(entities, minGapMs - sinceLast)
      return
    }
    const startedAt = Date.now()
    console.info('[sync] cycle start', { trigger })
    runningRef.current = true
    let attempted = false
    let cycleError: unknown = null
    let attemptedToken = getAuth()?.accessToken
    try {
      // A manual retry can beat the editor debounce. Wait for the current
      // draft to reach local storage before taking the outbox snapshot.
      if (trigger === 'manual') await prepareAppUpdate()
      // Reconnects, other tabs and manual retries share the server's
      // deadline. Do not refresh credentials or hold a lock while waiting.
      const saved = await syncStateRepo.get()
      const deadline = accountRetryAt(saved, getAuth()?.user?.id)
      if (deadline > Date.now() || (retryTicket && deadline !== retryTicket)) return
      const ticket = retryTicket ?? (deadline && !saved.rateLimit?.claimed ? deadline : undefined)
      if (retryTicket && saved.rateLimit?.claimed) return
      attempted = true
      const { runRxdbSyncCycle } = await loadRxdbSync()
      await ensureSyncSession()
      attemptedToken = getAuth()?.accessToken
      const runAuthenticatedCycle = async (renewed = false) => {
        const result = ticket && !renewed ? await runRxdbSyncCycle(undefined, ticket) : await runRxdbSyncCycle(entities)
        if (result === false) {
          dispatchSyncDataUpdated('all')
          if (trigger === 'change') queueSync(entities)
          return false
        }
        const accountId = getAuth()?.user?.id
        if (accountId) {
          const symbolic = await db.localSymbolic.where('ownerId').equals(accountId).toArray()
          if (symbolic.some(symbolicNeedsUpload)) {
            const { syncSymbolicNow } = await import('../../features/symbolic/sync')
            await syncSymbolicNow(accountId)
          }
        }
      }
      try {
        if (await runAuthenticatedCycle() === false) return
      } catch (error) {
        if (!isSyncAuthError(error)) throw error
        await ensureSyncSession(true)
        attemptedToken = getAuth()?.accessToken
        if (await runAuthenticatedCycle(true) === false) return
      }
      await refreshAuthProfile()
      consecutiveErrorsRef.current = 0
    } catch (error) {
      cycleError = error
      if (error instanceof SyncRateLimitError) {
        // Replication has already persisted the deadline. The ordinary 30s
        // error delay could overshoot a short server-provided interval.
        consecutiveErrorsRef.current = 0
        return
      }
      consecutiveErrorsRef.current += 1
      if (getAuth()?.accessToken === attemptedToken) {
        if (isSyncAuthError(error)) pauseSyncForAuth()
        await syncStateRepo.markStatus('error', error instanceof Error ? error.message : String(error)).catch(() => {})
      }
    } finally {
      runningRef.current = false
      if (attempted || cycleError) lastSyncEndedAtRef.current = Date.now()
      console.info('[sync] cycle end', {
        trigger,
        durationMs: Date.now() - startedAt,
        error: cycleError instanceof Error ? cycleError.message : cycleError,
        consecutiveErrors: consecutiveErrorsRef.current,
      })
      await refreshState()
      if (manualRequestedRef.current) {
        manualRequestedRef.current = false
        void syncNowRef.current('manual')
      } else if (pendingRetryRef.current) {
        const pending = pendingRetryRef.current
        pendingRetryRef.current = undefined
        void syncNowRef.current('rate-limit', undefined, pending)
      } else if (fullSyncRequestedRef.current || queuedEntitiesRef.current.size) {
        queueSync(fullSyncRequestedRef.current ? undefined : [...queuedEntitiesRef.current])
      }
    }
  }, [enabled, isLoggedIn, refreshState, queueSync])

  useEffect(() => { syncNowRef.current = syncNow }, [syncNow])

  const deadline = accountRetryAt(state, getAuth()?.user?.id)
  const retryAt = enabled && !authRequired && isLoggedIn && deadline > Date.now() ? deadline : 0
  useEffect(() => {
    if (!enabled || !isLoggedIn || authRequired || !deadline || state?.rateLimit?.claimed) return
    let timer: ReturnType<typeof setTimeout>
    const retry = () => {
      const remaining = deadline - Date.now()
      if (remaining > 0) {
        timer = setTimeout(retry, Math.min(remaining, 2_147_483_647))
        return
      }
      // Leave the local edit queue intact. Another tab can consume this
      // ticket before its owner gets the lock.
      void syncNowRef.current('rate-limit', undefined, deadline)
    }
    timer = setTimeout(retry, Math.min(2_147_483_647, Math.max(0, deadline - Date.now())))
    return () => clearTimeout(timer)
  }, [enabled, isLoggedIn, authRequired, deadline, state?.rateLimit?.claimed])

  // Window events only cover this tab. Observe the deadline across tabs
  // without opening a write transaction inside a Dexie live query.
  useEffect(() => {
    if (!enabled || !isLoggedIn) return
    let previous = 0
    const subscription = liveQuery(() => db.syncState.get('cloud-sync')).subscribe({
      next: value => {
        const accountId = getAuth()?.user?.id
        const current = accountRetryAt(value, accountId)
        if (current || previous) {
          setState(value ?? null)
          if (previous && !current && !runningRef.current && value?.cloudConfirmedAccountId === accountId) {
            dispatchSyncDataUpdated('all')
          }
        } else if (value && value.status !== 'syncing') {
          // Our final read can overlap another tab acquiring the sync lock.
          // Only settle that busy snapshot. Other tabs' intermediate writes
          // must not start a local cycle or refresh an active editor.
          setState(prior => prior?.status === 'syncing' && value.updatedAt >= prior.updatedAt ? value : prior)
        }
        previous = current
      },
      error: () => { void refreshState() },
    })
    return () => subscription.unsubscribe()
  }, [enabled, isLoggedIn, refreshState])

  useEffect(() => {
    let token = getAuth()?.accessToken
    let accountId = getAuth()?.user?.id
    return subscribeAuth(() => {
      const auth = getAuth()
      if (auth?.accessToken === token && auth?.user?.id === accountId) return
      manualRequestedRef.current = false
      if (accountId !== auth?.user?.id) pendingRetryRef.current = undefined
      token = auth?.accessToken
      accountId = auth?.user?.id
      if (token && !isSyncAuthRequired()) {
        consecutiveErrorsRef.current = 0
        lastSyncEndedAtRef.current = 0
        queueSync()
      }
    })
  }, [queueSync])


  useEffect(() => {
    if (!enabled || !isLoggedIn) return
    const queuedEntities = queuedEntitiesRef.current
    const onCommit = (event: Event) => {
      const entities = (event as CustomEvent<{ entityTypes: SyncEntityType[] }>).detail?.entityTypes
      queueSync(entities)
      void db.pendingSyncChanges.toArray().then(entries => syncStateRepo.patch({
        pendingEntityPush: entries.length > 0,
        pendingLocalRecordCount: new Set(entries.map(entry => `${entry.entityType}/${entry.entityId}`)).size,
      })).catch(error => console.error('[sync] pending status refresh failed', error))
    }
    window.addEventListener(SYNC_LOCAL_COMMIT_EVENT, onCommit)
    return () => {
      window.removeEventListener(SYNC_LOCAL_COMMIT_EVENT, onCommit)
      clearTimeout(changeTimerRef.current)
      changeTimerRef.current = undefined
      pendingRetryRef.current = undefined
      queuedEntities.clear()
      fullSyncRequestedRef.current = false
    }
  }, [enabled, isLoggedIn, queueSync])

  useEffect(() => {
    if (!enabled || !isLoggedIn || authRequired || pageActivity !== 'visible') return
    return subscribeSyncStream(entities => queueSync(entities))
  }, [enabled, isLoggedIn, authRequired, pageActivity, queueSync])

  const initialize = useCallback(async () => {
    if (!enabled || !isLoggedIn || runningRef.current) return
    runningRef.current = true
    try {
      const { ensureRxdbSyncReady } = await loadRxdbSync()
      await ensureRxdbSyncReady()
    } catch (error) {
      await syncStateRepo.markStatus('error', error instanceof Error ? error.message : String(error)).catch(() => {})
      return
    } finally {
      runningRef.current = false
      await refreshState()
    }
    const manual = manualRequestedRef.current
    manualRequestedRef.current = false
    await syncNow(manual ? 'manual' : 'initialize')
    const seeded = await seedDatabase()
    if (seeded) {
      dispatchSyncDataUpdated('all')
      await syncNow('post-seed')
    }
  }, [enabled, isLoggedIn, refreshState, syncNow])

  useEffect(() => {
    void refreshState()
  }, [refreshState])

  useEffect(() => {
    if (!enabled || !isLoggedIn) return
    void initialize()
  }, [enabled, initialize, isLoggedIn])

  useEffect(() => {
    const statusListener = () => {
      void refreshState()
    }
    window.addEventListener(SYNC_STATUS_CHANGED_EVENT, statusListener)
    return () => {
      window.removeEventListener(SYNC_STATUS_CHANGED_EVENT, statusListener)
    }
  }, [refreshState])

  useEffect(() => {
    if (!enabled || !isLoggedIn || pageActivity !== 'visible') return
    const intervalId = window.setInterval(() => {
      void syncNow('interval')
    }, 30_000)
    return () => window.clearInterval(intervalId)
  }, [enabled, isLoggedIn, pageActivity, syncNow])

  useEffect(() => {
    if (!enabled || !isLoggedIn) return
    const handleOnline = () => void syncNow('online')
    window.addEventListener('online', handleOnline)
    return () => {
      window.removeEventListener('online', handleOnline)
    }
  }, [enabled, isLoggedIn, syncNow])

  useEffect(() => {
    if (!enabled || !isLoggedIn || pageActivity !== 'visible') return
    void syncNow('page-visible')
  }, [enabled, isLoggedIn, pageActivity, syncNow])

  const value = useMemo<SyncContextValue>(
    () => ({
      state,
      retryAt,
      enabled,
      setEnabled,
      syncNow: () => syncNow('manual'),
    }),
    [enabled, setEnabled, state, syncNow, retryAt],
  )

  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export const useSyncDataRefresh = (callback: () => void, topics?: SyncEntityType[]) => {
  const callbackRef = useRef(callback)
  useEffect(() => { callbackRef.current = callback })

  // Serialize topics for stable dep comparison (callers may pass inline arrays)
  const topicsKey = topics?.join(',') ?? ''

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<SyncDataUpdatedDetail>).detail
      const topic = detail?.topic
      // 'all' (seed/full sync) always triggers everyone; no filter = subscribe to all
      if (!topics?.length || !topic || topic === 'all' || topics.includes(topic as SyncEntityType)) {
        callbackRef.current()
      }
    }
    window.addEventListener(SYNC_DATA_UPDATED_EVENT, handler)
    return () => window.removeEventListener(SYNC_DATA_UPDATED_EVENT, handler)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topicsKey])
}

// eslint-disable-next-line react-refresh/only-export-components
export const useSyncStatus = () => {
  const context = useContext(SyncContext)
  return context?.state ?? null
}

// eslint-disable-next-line react-refresh/only-export-components
export const useSyncActions = () => {
  const context = useContext(SyncContext)
  if (!context) {
    return {
      retryAt: 0,
      enabled: true,
      setEnabled: () => {},
      syncNow: async () => {},
    }
  }
  return {
    enabled: context.enabled,
    retryAt: context.retryAt,
    setEnabled: context.setEnabled,
    syncNow: context.syncNow,
  }
}
