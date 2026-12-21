// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FocusTimerSnapshot } from '../../data/models/types'

const mocks = vi.hoisted(() => ({
  get: vi.fn(), update: vi.fn(), start: vi.fn(), complete: vi.fn(), play: vi.fn(),
  soundEnabled: vi.fn(), toast: vi.fn(), ticks: new Set<() => void>(),
}))
vi.mock('../../data/services/dbService', () => ({
  dbService: {},
  withFocusStartTransaction: (write: () => Promise<unknown>) => write(),
}))
vi.mock('../../data/repositories/focusRepo', async importOriginal => {
  const { focusRepo } = await importOriginal<typeof import('../../data/repositories/focusRepo')>()
  return { focusRepo: {
    ...focusRepo, get: mocks.get, updateTimer: mocks.update, startSession: mocks.start, completeSession: mocks.complete,
  } }
})
vi.mock('../../shared/sound/interactionSounds', () => ({ playInteractionSound: mocks.play }))
vi.mock('../../shared/prefs/preferences', () => ({ readFocusCompletionSoundEnabled: mocks.soundEnabled, readLanguage: () => 'en' }))
vi.mock('../../shared/i18n/translator', () => ({ t: (key: string) => key }))
vi.mock('../../shared/ui/toast/toast', () => ({ useToast: () => ({ push: mocks.toast }) }))
vi.mock('../../platform', () => ({ getPlatform: () => ({ notify: vi.fn(), setFocusTimer: vi.fn() }) }))
vi.mock('./focusTask', () => ({ readFocusTaskId: () => undefined }))
vi.mock('../../shared/hooks/usePageActivity', async () => {
  const { useEffect } = await import('react')
  return {
    usePageActivity: () => 'visible',
    useVisibleInterval: (tick: () => void, _interval: number, options: { enabled: boolean }) => {
      useEffect(() => {
        if (!options.enabled) return
        mocks.ticks.add(tick)
        return () => { mocks.ticks.delete(tick) }
      }, [tick, options.enabled])
    },
  }
})
import { useSharedFocusTimer } from './useSharedFocusTimer'

let timer: FocusTimerSnapshot | undefined
let date = 1_800_000_000_000
beforeEach(() => {
  vi.clearAllMocks()
  mocks.ticks.clear()
  sessionStorage.clear()
  timer = undefined
  date += 10_000_000
  vi.spyOn(Date, 'now').mockImplementation(() => date)
  mocks.get.mockImplementation(async () => ({ focusMinutes: 25, timer }))
  mocks.update.mockImplementation(async (next: FocusTimerSnapshot) => { timer = next })
  mocks.start.mockResolvedValue({ id: 'session-1' })
  mocks.complete.mockResolvedValue(undefined)
  mocks.soundEnabled.mockReturnValue(true)
})
afterEach(() => vi.restoreAllMocks())
const mount = async () => {
  const hook = renderHook(() => useSharedFocusTimer({ defaultDurationMinutes: 25 }))
  await act(async () => {})
  return hook
}
const finish = async () => {
  date += 25 * 60 * 1000 + 1
  await act(async () => { for (const tick of mocks.ticks) tick() })
}

describe('shared focus audio', () => {
  it('keeps initialization and external refresh silent; actions each sound once', async () => {
    const { result } = await mount()
    expect(mocks.play).not.toHaveBeenCalled()
    await act(async () => { window.dispatchEvent(new Event('focus:timer-updated')) })
    expect(mocks.play).not.toHaveBeenCalled()
    await act(() => result.current.start(25))
    await act(() => result.current.pause())
    await act(() => result.current.resume())
    await act(() => result.current.reset())
    await act(() => result.current.reset())
    expect(mocks.play.mock.calls.map(([cue]) => cue)).toEqual(['start', 'pause', 'resume', 'reset'])
  })
  it('creates only one session when both controls start at once', async () => {
    const first = await mount()
    const second = await mount()
    await act(async () => { await Promise.all([first.result.current.start(25), second.result.current.start(25)]) })
    expect(mocks.start).toHaveBeenCalledTimes(1)
    expect(mocks.update).toHaveBeenCalledTimes(1)
    expect(second.result.current.state.status).toBe('running')
  })
  it('locks even controls mounted during a slow save, then shows the actual remaining time', async () => {
    const first = await mount()
    let release!: () => void
    mocks.update.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve }))
    let pending!: Promise<void>
    await act(async () => { pending = first.result.current.start(25) })
    const second = await mount()
    expect(first.result.current.state).toMatchObject({ starting: true, running: false })
    expect(second.result.current.state.starting).toBe(true)
    await act(async () => {
      await second.result.current.setDuration(90)
      await second.result.current.start(90)
      await second.result.current.reset()
      await second.result.current.resume()
    })
    expect(mocks.update).toHaveBeenCalledTimes(1)
    expect(mocks.start).toHaveBeenCalledTimes(1)
    expect(mocks.play).not.toHaveBeenCalled()
    date += 3000
    await act(async () => { release(); await pending })
    for (const hook of [first, second]) {
      expect(hook.result.current.state).toMatchObject({ starting: false, running: true, remainingSeconds: 1497 })
    }
    expect(mocks.play).toHaveBeenCalledExactlyOnceWith('start')
  })
  it('announces completion only once with two mounted timers', async () => {
    const first = await mount()
    const second = await mount()
    await act(() => first.result.current.start(25))
    mocks.update.mockClear()
    mocks.play.mockClear()
    await finish()
    expect(mocks.play).toHaveBeenCalledExactlyOnceWith('finish')
    expect(mocks.complete).toHaveBeenCalledExactlyOnceWith('session-1', { actualMinutes: 25 })
    expect(mocks.update).toHaveBeenCalledTimes(1)
    for (const hook of [first, second]) {
      expect(hook.result.current.state).toMatchObject({ status: 'completed', remainingSeconds: 0 })
    }
  })
  it('starts with the last selected duration after slower writes from either control', async () => {
    const page = await mount()
    const sidebar = await mount()
    let release!: () => void
    mocks.update.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve }))
    let pending!: Promise<void>
    await act(async () => {
      void page.result.current.setDuration(15)
      void sidebar.result.current.setDuration(50)
      pending = page.result.current.start(25)
    })
    for (const hook of [page, sidebar]) {
      expect(hook.result.current.state).toMatchObject({ starting: true, durationMinutes: 50, remainingSeconds: 3000 })
    }
    expect(mocks.start).not.toHaveBeenCalled()
    await act(async () => { release(); await pending })
    expect(mocks.start).toHaveBeenCalledExactlyOnceWith({ plannedMinutes: 50, taskId: undefined })
    expect(timer).toMatchObject({ status: 'running', durationMinutes: 50 })
  })
  it('restores the prior duration if saving a changed mode fails during start', async () => {
    const { result } = await mount()
    mocks.update.mockRejectedValueOnce(new Error('storage unavailable'))
    await act(async () => { await Promise.all([result.current.setDuration(50), result.current.start(25)]) })
    expect(result.current.state).toMatchObject({ starting: false, durationMinutes: 25, running: false })
    expect(mocks.toast).toHaveBeenCalledTimes(1)
    expect(mocks.start).not.toHaveBeenCalled()
  })
  it('never overwrites a running timer while reading it in this or another tab', async () => {
    timer = { status: 'running', sessionId: 'original', activeSessionId: 'work', durationMinutes: 25, remainingSeconds: 1500, endsAt: date + 45000 }
    const other = await mount()
    expect(other.result.current.state.status).toBe('idle')
    sessionStorage.setItem('focusgo.timer.sessionId', 'original')
    const original = await mount()
    expect(original.result.current.state).toMatchObject({ status: 'running', remainingSeconds: 45 })
    expect(mocks.update).not.toHaveBeenCalled()
  })
  it('preserves the original deadline and paused remainder until reset', async () => {
    const { result } = await mount()
    await act(() => result.current.start(25))
    date += 17000
    await act(() => result.current.setDuration(90))
    expect(result.current.state.durationMinutes).toBe(25)
    await act(() => result.current.pause())
    await act(() => result.current.setDuration(50))
    expect(result.current.state).toMatchObject({ status: 'paused', durationMinutes: 25, remainingSeconds: 1483 })
    await act(() => result.current.reset())
    await act(() => result.current.setDuration(50))
    expect(result.current.state.remainingSeconds).toBe(3000)
  })
  it('honors the separate completion sound preference', async () => {
    const { result } = await mount()
    mocks.soundEnabled.mockReturnValue(false)
    await act(() => result.current.start(25))
    mocks.play.mockClear()
    await finish()
    expect(mocks.play).not.toHaveBeenCalled()
  })
  it('does not replay a long expired session', async () => {
    const { result } = await mount()
    await act(() => result.current.start(25))
    mocks.play.mockClear()
    date += 3 * 60 * 1000
    await finish()
    expect(mocks.play).not.toHaveBeenCalled()
  })
  it.each(['start', 'update'] as const)('reports a failed %s and unlocks without a success sound', async step => {
    const { result } = await mount()
    mocks[step].mockRejectedValueOnce(new Error('storage unavailable'))
    await act(() => result.current.start(25))
    expect(result.current.state).toMatchObject({ starting: false, running: false })
    expect(mocks.toast).toHaveBeenCalledExactlyOnceWith({ variant: 'error', message: 'focus.startFailed' })
    expect(mocks.play).not.toHaveBeenCalled()
    await act(() => result.current.start(25))
    expect(result.current.state.running).toBe(true)
  })
})
