// @vitest-environment jsdom
import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FocusTimer } from './FocusTimer'

const start = vi.hoisted(() => vi.fn())
vi.mock('../../useSharedFocusTimer', () => ({
  useSharedFocusTimer: () => ({
    state: { status: 'idle', durationMinutes: 25, remainingSeconds: 1500 },
    start,
  }),
}))
vi.mock('../../focusTask', () => ({ useFocusTask: () => null }))
vi.mock('../../../auth/AuthGateContext', () => ({
  useAuthGate: () => ({ requireAuth: (run: () => void) => run() }),
}))
vi.mock('../../../../shared/i18n/useI18n', () => ({
  useI18n: () => ({ language: 'en', t: (key: string) => key }),
}))
vi.mock('../../../../shared/prefs/usePreferences', () => ({
  usePreferences: () => ({ uiAnimationsEnabled: false, focusCompletionSoundEnabled: false }),
}))

beforeEach(() => {
  vi.useFakeTimers()
  start.mockClear()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const begin = () => {
  const view = render(<StrictMode><FocusTimer /></StrictMode>)
  fireEvent.click(screen.getByText('focus.breathe'))
  return view
}

it('shows a static clock when animations are off', () => {
  const { container } = render(<FocusTimer />)
  const digits = container.querySelector('.focus-zip-timer__digits')
  expect(digits?.textContent).toBe('25:00')
  expect(digits?.childElementCount).toBe(0)
})

it('starts precisely once after all three rounds, including in Strict Mode', () => {
  begin()
  act(() => vi.advanceTimersByTime(29_999))
  expect(start).not.toHaveBeenCalled()
  act(() => vi.advanceTimersByTime(1))
  expect(start).toHaveBeenCalledTimes(1)
  expect(start).toHaveBeenCalledWith(25)
})

it.each(['escape', 'cancel', 'leave'])('does not start later after %s near the end of breathing', action => {
  const view = begin()
  act(() => vi.advanceTimersByTime(29_990))
  if (action === 'leave') view.unmount()
  else if (action === 'escape') fireEvent.keyDown(window, { key: 'Escape' })
  else fireEvent.click(screen.getByText('focus.cancelBreathing'))
  act(() => vi.advanceTimersByTime(30_000))
  expect(start).not.toHaveBeenCalled()
})
