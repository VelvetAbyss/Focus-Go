// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const hydrate = vi.hoisted(() => vi.fn())
vi.mock('../data/repositories/syncedPreferencesRepo', () => ({ syncedPreferencesRepo: { hydrateLocalFromDb: hydrate } }))
vi.mock('../shared/prefs/usePreferences', () => ({ usePreferences: () => ({ language: 'en' }) }))
vi.mock('../shared/i18n/translator', () => ({ loadLanguage: async () => {} }))
vi.mock('../shared/theme/theme', () => ({ applyTheme: vi.fn(), resolveInitialTheme: () => 'light' }))
vi.mock('../shared/ui/loading/BrandLoader', () => ({ default: () => <span>Loading</span> }))
vi.mock('../shared/utils/motionVisibility', () => ({ installMotionVisibilityController: vi.fn() }))

beforeEach(() => { vi.resetModules(); vi.useFakeTimers() })
afterEach(() => { cleanup(); vi.useRealTimers() })

it('releases the shell immediately when translations and settings are ready', async () => {
  hydrate.mockResolvedValueOnce(undefined)
  const { default: Gate } = await import('./AppBootGate')
  await act(async () => { render(<Gate>Workspace</Gate>) })
  expect(screen.getByText('Workspace')).toBeVisible()
  expect(screen.queryByText('Loading')).toBeNull()
})

it('shows feedback for a slow read and lets the app start even if the read stalls', async () => {
  hydrate.mockReturnValueOnce(new Promise(() => {}))
  const { default: Gate } = await import('./AppBootGate')
  render(<Gate>Workspace</Gate>)
  expect(screen.queryByText('Loading')).toBeNull()
  await act(() => vi.advanceTimersByTimeAsync(150))
  expect(screen.getByText('Loading')).toBeVisible()
  await act(() => vi.advanceTimersByTimeAsync(3850))
  expect(screen.getByText('Workspace')).toBeVisible()
  expect(screen.queryByText('Loading')).toBeNull()
})
