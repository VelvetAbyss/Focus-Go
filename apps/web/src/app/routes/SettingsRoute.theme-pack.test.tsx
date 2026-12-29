// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SettingsRoute from './SettingsRoute'
import { THEME_BEFORE_MODE_TOGGLE_EVENT, clearThemePackPreview, getThemePalette } from '../../shared/theme/themePack'
import { applyTheme, writeStoredThemePreference } from '../../shared/theme/theme'

const syncMocks = vi.hoisted(() => ({ expired: false, retryAt: 0, message: '', sync: vi.fn() }))
vi.mock('../../data/sync/auth', () => ({ useSyncAuthRequired: () => syncMocks.expired }))
vi.mock('../../data/sync/service', () => ({
  useSyncActions: () => ({ retryAt: syncMocks.retryAt, enabled: true, setEnabled: vi.fn(), syncNow: syncMocks.sync }),
  useSyncStatus: () => syncMocks.expired || syncMocks.retryAt || syncMocks.message
    ? { status: 'error', lastError: syncMocks.message || 'internal error repeated', lastSyncedAt: null }
    : null,
}))
vi.mock('../layout/LoginModal', () => ({ default: () => <div role="dialog" aria-label="Reauthenticate" /> }))

const mockDashboardGet = vi.fn()
const mockDashboardUpsert = vi.fn()

vi.mock('../../data/repositories/syncedPreferencesRepo', async (original) => {
  const actual = await original<typeof import('../../data/repositories/syncedPreferencesRepo')>()
  return { ...actual, syncedPreferencesRepo: { ...actual.syncedPreferencesRepo, persistFromLocal: vi.fn().mockResolvedValue(null) } }
})

vi.mock('../../data/repositories/dashboardRepo', () => ({
  dashboardRepo: {
    get: (...args: unknown[]) => mockDashboardGet(...args),
    upsert: (...args: unknown[]) => mockDashboardUpsert(...args),
  },
}))

vi.mock('../../data/sync/conflicts', () => ({ listSyncConflicts: async () => [], markSyncConflictReviewed: vi.fn(), restoreSyncConflictAsCopy: vi.fn() }))

vi.mock('../../data/db', () => ({
  db: {
    delete: vi.fn(),
  },
}))

vi.mock('../../shared/prefs/usePreferences', () => ({
  usePreferences: () => ({
    language: 'en',
    setLanguage: vi.fn(),
    uiAnimationsEnabled: true,
    setUiAnimationsEnabled: vi.fn(),
    numberAnimationsEnabled: true,
    setNumberAnimationsEnabled: vi.fn(),
    defaultCurrency: 'USD',
    setDefaultCurrency: vi.fn(),
    weatherAutoLocationEnabled: true,
    setWeatherAutoLocationEnabled: vi.fn(),
    weatherManualCity: '',
    setWeatherManualCity: vi.fn(),
    weatherTemperatureUnit: 'celsius',
    setWeatherTemperatureUnit: vi.fn(),
    focusCompletionSoundEnabled: true,
    setFocusCompletionSoundEnabled: vi.fn(),
    neteaseExperimentalPlaybackEnabled: false,
    setNeteaseExperimentalPlaybackEnabled: vi.fn(),
    neteaseExperimentalPlaybackConfirmed: false,
    setNeteaseExperimentalPlaybackConfirmed: vi.fn(),
    taskReminderEnabled: true,
    setTaskReminderEnabled: vi.fn(),
    taskReminderLeadMinutes: 10,
    setTaskReminderLeadMinutes: vi.fn(),
  }),
}))

vi.mock('../../shared/i18n/useI18n', () => ({
  useI18n: () => ({
    t: (key: string) => key,
    language: 'en' as const,
  }),
}))

vi.mock('../../features/premium/PremiumProvider', () => ({
  usePremiumGate: () => ({
    isPremium: false,
    canUse: () => ({ allowed: true }),
    openUpgradeModal: vi.fn(),
    guard: vi.fn(async (_key: unknown, action: () => void) => { action(); return true }),
  }),
}))

vi.mock('../../shared/ui/toast/toast', () => ({
  useToast: () => ({ push: vi.fn() }),
}))

vi.mock('../../shared/discovery/useDiscoveryHint', () => ({
  useDiscoveryReset: () => vi.fn(),
}))

const renderRoute = () =>
  render(
    <MemoryRouter>
      <SettingsRoute />
    </MemoryRouter>,
  )

const chooseThemePack = async (optionText: string) => {
  const user = userEvent.setup()
  await screen.findByText('settings.theme.light')
  await user.click(screen.getByRole('combobox', { name: 'settings.themePack.title' }))
  await user.click(await screen.findByRole('option', { name: optionText }))
}

describe('SettingsRoute theme pack preview', () => {
  beforeEach(() => {
    syncMocks.expired = false
    syncMocks.message = ''
    window.localStorage.clear()
    applyTheme('light')
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    if (!HTMLElement.prototype.hasPointerCapture) {
      HTMLElement.prototype.hasPointerCapture = () => false
    }
    if (!HTMLElement.prototype.setPointerCapture) {
      HTMLElement.prototype.setPointerCapture = () => {}
    }
    if (!HTMLElement.prototype.releasePointerCapture) {
      HTMLElement.prototype.releasePointerCapture = () => {}
    }
    if (!Element.prototype.scrollIntoView) {
      Element.prototype.scrollIntoView = () => {}
    }
    mockDashboardGet.mockResolvedValue({
      items: [],
      themeOverride: 'light',
    })
    mockDashboardUpsert.mockResolvedValue(null)
    clearThemePackPreview()
  })

  afterEach(() => {
    cleanup()
    clearThemePackPreview()
    vi.clearAllMocks()
  })

  it.each([
    ['notes: 云空间已满 / Cloud storage limit reached (200 / 200 bytes)', 'quota'],
    ['tasks: Sync request failed: 413', 'content'],
    ['notes: 同步内容过大 / Sync record too large (private-id)', 'content'],
    ['Sync paused while offline', 'network'],
    ['Sync request blocked by browser or network: https://private.example', 'network'],
    ['Local save is still pending', 'pending'],
    ['unknown: private-id; tasks: Sync request failed: 405', 'fallback'],
  ])('offers safe sync guidance for %s', async (message, hint) => {
    const { setAuth } = await import('../../store/auth')
    setAuth({ accessToken: 'failure-test', user: { id: 'same-account' } })
    syncMocks.message = message
    const user = userEvent.setup()
    renderRoute()
    try {
      await user.click(screen.getByRole('tab', { name: /settings.module.data.title/ }))
      const summary = await screen.findByText('settings.data.sync.issue.details')
      await user.click(summary)
      expect(screen.getByText(`settings.data.sync.issue.${hint}`)).toBeVisible()
      expect(document.body.textContent).not.toMatch(/private-id|private.example|Sync request failed|HTTP 405/)
    } finally { setAuth(null) }
  })

  it('shows the next retry time instead of repeated server errors while rate limited', async () => {
    const { setAuth } = await import('../../store/auth')
    setAuth({ accessToken: 'retry-test', user: { id: 'same-account' } })
    syncMocks.retryAt = Date.now() + 60_000
    const user = userEvent.setup()
    renderRoute()
    try {
      await user.click(screen.getByRole('tab', { name: /settings.module.data.title/ }))
      await waitFor(() => expect(screen.getByText(/retry automatically at/)).toBeVisible())
      expect(screen.getByRole('button', { name: 'settings.data.sync.action' })).toBeDisabled()
      expect(screen.queryByText('settings.data.sync.issue.details')).not.toBeInTheDocument()
    } finally { syncMocks.retryAt = 0; setAuth(null) }
  })

  it('replaces repeated auth errors with a safe re-login action', async () => {
    const { setAuth } = await import('../../store/auth')
    setAuth({ accessToken: 'expired-test', user: { id: 'same-account' } })
    syncMocks.expired = true
    const user = userEvent.setup()
    renderRoute()
    try {
      await user.click(screen.getByRole('tab', { name: /settings.module.data.title/ }))
      await waitFor(() => expect(screen.getByText('settings.data.sync.authRequired')).toBeVisible())
      expect(screen.getByText('settings.data.sync.authStatus')).toBeVisible()
      expect(screen.queryByText('internal error repeated')).not.toBeInTheDocument()
      expect(screen.queryByText('settings.data.sync.issue.details')).not.toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'settings.data.sync.signInAgain' }))
      expect(await screen.findByRole('dialog', { name: 'Reauthenticate' })).toBeVisible()
      expect(syncMocks.sync).not.toHaveBeenCalled()
    } finally { setAuth(null) }
  })

  it('previews selected theme pack immediately and does not persist it', async () => {
    renderRoute()
    await chooseThemePack('settings.themePack.option.b')

    const palette = getThemePalette('theme-b', 'light')
    await waitFor(() => {
      expect(document.documentElement.style.getPropertyValue('--bg')).toBe(palette.bg)
    })
    expect(mockDashboardUpsert).not.toHaveBeenCalled()
  })

  it('cancels preview and clears inline theme variables', async () => {
    const user = userEvent.setup()
    renderRoute()
    await chooseThemePack('settings.themePack.option.c')
    await user.click(screen.getByRole('button', { name: 'settings.themePack.cancelPreview' }))

    await waitFor(() => {
      expect(document.documentElement.style.getPropertyValue('--bg')).toBe('')
    })
  })

  it('clears preview on mode-toggle event and on route unmount', async () => {
    const { unmount } = renderRoute()
    await chooseThemePack('settings.themePack.option.b')
    const palette = getThemePalette('theme-b', 'light')
    await waitFor(() => {
      expect(document.documentElement.style.getPropertyValue('--bg')).toBe(palette.bg)
    })

    window.dispatchEvent(new CustomEvent(THEME_BEFORE_MODE_TOGGLE_EVENT))
    await waitFor(() => {
      expect(document.documentElement.style.getPropertyValue('--bg')).toBe('')
    })

    await chooseThemePack('settings.themePack.option.b')
    unmount()

    expect(document.documentElement.style.getPropertyValue('--bg')).toBe('')
  })

  it('mirrors an explicit sidebar choice even when the final colour stays the same', async () => {
    writeStoredThemePreference('system')
    renderRoute()
    await screen.findByText('settings.theme.system')
    act(() => {
      writeStoredThemePreference('light')
      window.dispatchEvent(new Event(THEME_BEFORE_MODE_TOGGLE_EVENT))
      applyTheme('light')
    })
    await screen.findByText('settings.theme.light')
    expect(screen.queryByText('settings.theme.system')).not.toBeInTheDocument()
  })

  it('does not overwrite a later sidebar choice when the dashboard mirror saves slowly', async () => {
    const user = userEvent.setup()
    let finishSave!: (value: null) => void
    mockDashboardUpsert.mockReturnValue(new Promise<null>((resolve) => { finishSave = resolve }))
    renderRoute()
    const current = await screen.findByText('settings.theme.light')
    await user.click(current.closest('button')!)
    await user.click(await screen.findByRole('option', { name: 'settings.theme.dark' }))
    await waitFor(() => expect(mockDashboardUpsert).toHaveBeenCalled())
    expect(document.documentElement.dataset.theme).toBe('dark')
    await act(async () => {
      writeStoredThemePreference('light')
      applyTheme('light')
      finishSave(null)
    })
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(localStorage.getItem('focusgo.theme')).toBe('light')
  })

  it('stores a personal integration key locally when the user saves it', async () => {
    const user = userEvent.setup()
    renderRoute()

    await user.click(screen.getByRole('tab', { name: /settings\.module\.integrations\.title/ }))
    const input = await screen.findByLabelText('settings.integrations.tmdb.title')
    await user.type(input, 'my-tmdb-key')
    await user.click(screen.getAllByRole('button', { name: 'settings.integrations.save' })[0])

    expect(window.localStorage.getItem('focusgo.personal-api-key.tmdb')).toBe('my-tmdb-key')
  })
})
