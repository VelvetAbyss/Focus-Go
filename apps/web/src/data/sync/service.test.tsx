// @vitest-environment jsdom
import { act, cleanup, render, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { liveQuery } from 'dexie'
import { SyncProvider, useSyncActions, useSyncStatus } from './service'
import { onPrepareAppUpdate } from '../../shared/runtime/updateLifecycle'
import { SYNC_STATUS_CHANGED_EVENT } from './constants'
import { SYNC_LOCAL_COMMIT_EVENT } from './capture'

const mocks = vi.hoisted(() => ({ cycle: vi.fn(), ready: vi.fn(), stop: vi.fn(), session: vi.fn(), paused: false, token: 'token', account: 'account-a', read: vi.fn(), authListener: (() => {}) as () => void, markStatus: vi.fn().mockResolvedValue({}) }))
vi.mock('dexie', async importOriginal => {
  const actual = await importOriginal<typeof import('dexie')>()
  return { ...actual, liveQuery: vi.fn(actual.liveQuery) }
})
vi.mock('./auth', async importOriginal => ({ ...(await importOriginal<typeof import('./auth')>()), ensureSyncSession: mocks.session, isSyncAuthRequired: () => mocks.paused, useSyncAuthRequired: () => mocks.paused, pauseSyncForAuth: () => { mocks.paused = true } }))
vi.mock('../../store/auth', () => ({ getAuth: () => ({ accessToken: mocks.token, user: { id: mocks.account } }), subscribeAuth: (listener: () => void) => { mocks.authListener = listener; return () => {} }, useIsLoggedIn: () => true, refreshAuthProfile: async () => {} }))
vi.mock('../../shared/hooks/usePageActivity', () => ({ usePageActivity: () => 'visible' }))
vi.mock('../seed', () => ({ seedDatabase: async () => false }))
vi.mock('../db', () => ({ db: { syncState: { get: mocks.read }, localSymbolic: { where: () => ({ equals: () => ({ toArray: async () => [] }) }) }, pendingSyncChanges: { toArray: async () => [] } } }))
vi.mock('./repository', () => ({ syncStateRepo: { markStatus: mocks.markStatus, get: mocks.read, patch: async () => ({}) } }))
vi.mock('./rxdb', () => ({ runRxdbSyncCycle: mocks.cycle, ensureRxdbSyncReady: mocks.ready }))
vi.mock('./stream', () => ({ subscribeSyncStream: () => mocks.stop }))

const commit = () => window.dispatchEvent(new CustomEvent(SYNC_LOCAL_COMMIT_EVENT, { detail: { entityTypes: ['notes'] } }))
const tick = async (milliseconds: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(milliseconds) }) }

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-16T12:00:00Z')); vi.clearAllMocks(); mocks.account = 'account-a'; mocks.read.mockReset().mockResolvedValue({}); mocks.paused = false; mocks.token = 'token'; mocks.session.mockReset().mockResolvedValue(undefined); mocks.cycle.mockReset().mockResolvedValue(undefined); mocks.ready.mockResolvedValue(undefined); localStorage.clear() })
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('sync scheduling', () => {
  it('honors a persisted retry across reload, manual retry, reconnect and token renewal, then drains once', async () => {
    const retryAt = Date.now() + 5_000
    mocks.read.mockResolvedValue({ status: 'error', lastError: 'Sync rate limited (429)', rateLimit: { accountId: 'account-a', retryAt } })
    mocks.cycle.mockImplementation(async () => { mocks.read.mockResolvedValue({}) })
    const save = vi.fn()
    const stop = onPrepareAppUpdate(save)
    try {
      const { result } = renderHook(useSyncActions, { wrapper: SyncProvider })
      await tick(0)
      await act(async () => { await result.current.syncNow() })
      expect(save).toHaveBeenCalledTimes(1)
      act(() => { commit(); window.dispatchEvent(new Event('online')); mocks.token = 'renewed'; mocks.authListener() })
      await tick(4999)
      expect(mocks.session).not.toHaveBeenCalled()
      expect(mocks.cycle).not.toHaveBeenCalled()
      await tick(1)
      expect(mocks.cycle).toHaveBeenCalledTimes(1)
      expect(mocks.cycle.mock.calls[0][0]).toBeUndefined()
      await tick(5000)
      expect(mocks.cycle).toHaveBeenCalledTimes(1)
    } finally { stop() }
  })

  it('uses the deadline even when a concurrent error changed the status text', async () => {
    const retryAt = Date.now() + 5000
    mocks.read.mockResolvedValue({ lastError: 'Sync session expired', rateLimit: { accountId: 'account-a', retryAt } })
    render(<SyncProvider><div /></SyncProvider>)
    await tick(4999)
    expect(mocks.cycle).not.toHaveBeenCalled()
    await tick(1)
    expect(mocks.cycle).toHaveBeenCalledWith(undefined, retryAt)
  })

  it.each(['idle', 'error', 'blocked'])('releases a busy snapshot when another tab finishes with %s', async status => {
    // Our final read caught the next tab holding the lock. Its window event
    // cannot reach us, so only the shared database can settle our controls.
    mocks.read.mockResolvedValue({ status: 'syncing', updatedAt: 10 })
    let notify!: (state: unknown) => void
    const changes = liveQuery<unknown>(() => null)
    changes.subscribe = observer => {
      if (observer && typeof observer === 'object' && observer.next) notify = observer.next
      return { closed: false, unsubscribe: vi.fn() }
    }
    vi.mocked(liveQuery).mockReturnValueOnce(changes)
    const { result } = renderHook(useSyncStatus, { wrapper: SyncProvider })
    await tick(0)
    expect(result.current?.status).toBe('syncing')
    act(() => notify({ status, updatedAt: 9 }))
    expect(result.current?.status).toBe('syncing')
    act(() => notify({ status, updatedAt: 11 }))
    expect(result.current?.status).toBe(status)
    expect(mocks.cycle).toHaveBeenCalledTimes(1)
  })

  it('preserves the retry ticket and local edits while a different tab completes the retry', async () => {
    let finish!: () => void
    mocks.cycle.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve }))
    render(<SyncProvider><div /></SyncProvider>)
    await tick(0)
    const retryAt = Date.now() + 2000
    mocks.read.mockResolvedValue({ rateLimit: { accountId: 'account-a', retryAt } })
    act(() => { window.dispatchEvent(new Event(SYNC_STATUS_CHANGED_EVENT)) })
    await tick(0)
    await tick(1900)
    act(commit)
    await tick(100)
    mocks.read.mockResolvedValue({})
    await act(async () => { finish() })
    await tick(1400)
    expect(mocks.cycle.mock.calls).toEqual([[undefined], [['notes']]])
  })

  it('does not hold another account or arm the old retry after switching accounts', async () => {
    mocks.read.mockResolvedValue({ status: 'error', lastError: 'Sync rate limited (429)', rateLimit: { accountId: 'account-a', retryAt: Date.now() + 12_000 } })
    render(<SyncProvider><div /></SyncProvider>)
    await tick(0)
    expect(mocks.cycle).not.toHaveBeenCalled()
    act(() => { mocks.account = 'account-b'; mocks.authListener() })
    await tick(600)
    expect(mocks.cycle).toHaveBeenCalledTimes(1)
    await tick(13_000)
    expect(mocks.cycle).toHaveBeenCalledTimes(1)
  })

  it('does not keep retrying when sync was disabled during the wait', async () => {
    mocks.read.mockResolvedValue({ status: 'error', lastError: 'Sync rate limited (429)', rateLimit: { accountId: 'account-a', retryAt: Date.now() + 4_000 } })
    const { result } = renderHook(useSyncActions, { wrapper: SyncProvider })
    await tick(0)
    act(() => result.current.setEnabled(false))
    await tick(9000)
    expect(mocks.cycle).not.toHaveBeenCalled()
  })

  it('waits for the last editor save on manual retry, without forcing saves on background cycles', async () => {
    let finish!: () => void
    const save = vi.fn(() => new Promise<void>(resolve => { finish = resolve }))
    const stop = onPrepareAppUpdate(save)
    try {
      const { result } = renderHook(useSyncActions, { wrapper: SyncProvider })
      await tick(0)
      expect(mocks.cycle).toHaveBeenCalledTimes(1)
      expect(save).not.toHaveBeenCalled()
      await act(async () => {
        const pending = result.current.syncNow()
        await Promise.resolve()
        expect(save).toHaveBeenCalledTimes(1)
        expect(mocks.cycle).toHaveBeenCalledTimes(1)
        finish()
        await pending
      })
      expect(mocks.cycle).toHaveBeenCalledTimes(2)
    } finally { stop() }
  })

  it('keeps one manual retry behind a failed in-flight cycle and waits for its draft', async () => {
    let fail!: (error: Error) => void
    mocks.cycle.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject }))
    const save = vi.fn()
    const stop = onPrepareAppUpdate(save)
    try {
      const { result } = renderHook(useSyncActions, { wrapper: SyncProvider })
      await tick(0)
      await act(async () => { await result.current.syncNow(); await result.current.syncNow() })
      expect(save).not.toHaveBeenCalled()
      await act(async () => { fail(new Error('upload interrupted')) })
      await tick(1000)
      expect(save).toHaveBeenCalledTimes(1)
      expect(mocks.cycle).toHaveBeenCalledTimes(2)
    } finally { stop() }
  })

  it('coalesces local commits and syncs only changed entities after the minimum gap', async () => {
    render(<SyncProvider><div /></SyncProvider>)
    await tick(0)
    expect(mocks.cycle).toHaveBeenCalledTimes(1)
    act(() => { for (let i = 0; i < 20; i++) commit() })
    await tick(1000)
    expect(mocks.cycle).toHaveBeenCalledTimes(2)
    expect(mocks.cycle).toHaveBeenLastCalledWith(['notes'])
  })

  it('does not drop edits made while a sync cycle is in flight', async () => {
    let finish: (() => void) | undefined
    mocks.cycle.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve }))
    render(<SyncProvider><div /></SyncProvider>)
    await tick(0)
    act(commit)
    await tick(500)
    expect(mocks.cycle).toHaveBeenCalledTimes(1)
    await act(async () => { finish!() })
    await tick(1000)
    expect(mocks.cycle).toHaveBeenCalledTimes(2)
  })

  it('keeps retry backoff when new edits arrive after an error and cleans up subscriptions', async () => {
    mocks.cycle.mockRejectedValueOnce(new Error('offline'))
    const view = render(<SyncProvider><div /></SyncProvider>)
    await tick(0)
    act(commit)
    await tick(2000)
    expect(mocks.cycle).toHaveBeenCalledTimes(1)
    await tick(28_000)
    expect(mocks.cycle).toHaveBeenCalledTimes(2)
    view.unmount()
    expect(mocks.stop).toHaveBeenCalledOnce()
    act(commit)
    await tick(2000)
    expect(mocks.cycle).toHaveBeenCalledTimes(2)
  })
})


describe('sync failures are visible even before replication starts', () => {
  it('persists account/outbox errors rather than leaving an idle status', async () => {
    mocks.cycle.mockRejectedValue(new Error('Sync outbox belongs to another account'))
    render(<SyncProvider><div /></SyncProvider>)
    await tick(0)
    expect(mocks.markStatus).toHaveBeenCalledWith('error', 'Sync outbox belongs to another account')
  })
  it('handles initialization errors without starting a sync or dropping data', async () => {
    mocks.ready.mockRejectedValueOnce(new Error('IndexedDB unavailable'))
    render(<SyncProvider><div /></SyncProvider>)
    await tick(0)
    expect(mocks.markStatus).toHaveBeenCalledWith('error', 'IndexedDB unavailable')
  })
})
describe('expired sync session', () => {
  it('stops periodic, reconnect and edit retries until a new login, then resumes', async () => {
    const { SyncAuthError } = await import('./auth')
    mocks.session.mockRejectedValueOnce(new SyncAuthError())
    render(<SyncProvider><div /></SyncProvider>)
    await tick(0)
    expect(mocks.paused).toBe(true)
    act(() => { commit(); window.dispatchEvent(new Event('online')) })
    await tick(600_000)
    expect(mocks.cycle).not.toHaveBeenCalled()
    expect(mocks.session).toHaveBeenCalledTimes(1)
    act(() => { mocks.paused = false; mocks.token = 'new-token'; mocks.authListener() })
    await tick(1000)
    expect(mocks.cycle).toHaveBeenCalledTimes(1)
  })

  it('recovers a rejected session once, and stops when the retried cycle is still unauthorized', async () => {
    const { SyncAuthError } = await import('./auth')
    mocks.cycle.mockRejectedValue(new SyncAuthError())
    render(<SyncProvider><div /></SyncProvider>)
    await tick(0)
    expect(mocks.session.mock.calls).toEqual([[], [true]])
    expect(mocks.cycle).toHaveBeenCalledTimes(2)
    expect(mocks.paused).toBe(true)
  })
})
