// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const getMock = vi.fn()
const locale = vi.hoisted(() => ({ language: 'en' }))

const labs = vi.hoisted(() => ({ ready: true, catalog: [] as { featureKey: string; state: string }[] }))
vi.mock('../labs/LabsContext', () => ({ useLabs: () => labs }))
vi.mock('../../shared/i18n/useI18n', () => ({
  useI18n: () => ({
    language: locale.language,
    t: (key: string) =>
      ({
        'dashboard.page': 'Dashboard',
        'dashboard.manageVisibility': 'Manage widgets visibility',
        'dashboard.manageWidgets': 'Manage widgets',
        'dashboard.hideWidget': 'Hide widget',
        'dashboard.toggleVisibility': 'Toggle {{name}}',
        'dashboard.editLayout': 'Edit layout',
        'dashboard.done': 'Done',
        'tasks.cancel': 'Cancel',
      }[key] ?? key),
  }),
}))

vi.mock('./AdaptiveDashboardGrid', () => ({
  default: ({ layout, cards }: { layout: { key: string }[]; cards: { id: string; render: () => React.ReactNode }[] }) => <div>{layout.map(item => <div key={item.key}>{cards.find(card => card.id === item.key)?.render()}</div>)}</div>,
}))

vi.mock('react-grid-layout', () => ({
  GridLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  useContainerWidth: () => ({ width: 1200, containerRef: { current: null }, mounted: true }),
}))

vi.mock('../../hooks/use-is-breakpoint', () => ({
  useIsBreakpoint: () => false,
}))

vi.mock('./hanging-notes/HangingNotes', () => ({ default: () => <div data-testid="hanging-notes" /> }))

vi.mock('./DashboardHeader', () => ({
  default: ({
    onToggleLayoutEdit,
    onToggleWidgetsPanel,
    page,
    onSetPage,
  }: {
    onToggleLayoutEdit: () => void
    onToggleWidgetsPanel: () => void
    page: 'main' | 'life' | 'news'
    onSetPage: (page: 'main' | 'life' | 'news') => void
  }) => (
    <div>
      <button type="button" aria-pressed={page === 'main'} onClick={() => onSetPage('main')}>Focus</button>
      <button type="button" aria-pressed={page === 'life'} onClick={() => onSetPage('life')}>Life</button>
      <button type="button" aria-pressed={page === 'news'} onClick={() => onSetPage('news')}>News</button>
      <button type="button" onClick={onToggleLayoutEdit}>Edit layout</button>
      <button type="button" aria-controls="dashboard-widgets" onClick={onToggleWidgetsPanel}>Manage widgets</button>
    </div>
  ),
}))

vi.mock('./layoutSyncAdapter', () => ({
  syncDashboardLayout: vi.fn(),
}))

vi.mock('../../data/repositories/dashboardRepo', () => ({
  dashboardRepo: {
    get: (...args: unknown[]) => getMock(...args),
    upsert: vi.fn(),
  },
}))

vi.mock('../../data/repositories/syncedPreferencesRepo', () => ({
  SYNCED_PREFERENCES_UPDATED_EVENT: 'synced-preferences-updated',
  syncedPreferencesRepo: {
    persistFromLocal: vi.fn(),
  },
}))

vi.mock('./registry', () => ({
  getDashboardCards: () => [
    { id: 'translation', title: 'Translate', defaultVisible: false, defaultSize: { w: 4, h: 9 }, render: () => <div>Translation card</div> },
    {
      id: 'tasks',
      title: 'Tasks',
      defaultVisible: true,
      defaultSize: { w: 4, h: 4 },
      render: () => <div>Tasks card</div>,
    },
    { id:'bazi', title:'BaZi', featureKey:'bazi', defaultVisible:false, defaultSize:{w:4,h:4}, render:()=> <div>BaZi widget</div> },
  ],
}))

vi.mock('../life/LifeDashboard', () => ({
  default: () => <div>Life dashboard</div>,
}))

vi.mock('../news/NewsDashboard', () => ({
  default: () => <div>News dashboard</div>,
}))


vi.mock('../premium/PremiumProvider', () => ({
  usePremiumGate: () => ({
    isPremium: false,
    canUse: () => ({ allowed: true }),
    openUpgradeModal: vi.fn(),
    guard: vi.fn(async (_key: unknown, action: () => void) => { action(); return true }),
  }),
}))

import DashboardPage from './DashboardPage'
import { dashboardRepo } from '../../data/repositories/dashboardRepo'

const renderDashboard = (initialEntries = ['/']) =>
  render(
    <MemoryRouter initialEntries={initialEntries}>
      <Routes>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/tasks" element={<div>Tasks route</div>} />
      </Routes>
    </MemoryRouter>,
  )

describe('DashboardPage onboarding', () => {
  beforeEach(() => {
    labs.catalog = []
    window.localStorage.clear()
    window.sessionStorage.clear()
    getMock.mockReset()
    getMock.mockResolvedValue({
      items: [{ key: 'tasks', x: 0, y: 0, w: 4, h: 4 }],
      hiddenCardIds: [],
      themeOverride: null,
    })
  })

  afterEach(() => {
    locale.language = 'en'
    cleanup()
  })

  it('does not rewrite the layout when a linked widget is already visible', async () => {
    labs.catalog = [{ featureKey: 'bazi', state: 'installed' }]
    getMock.mockResolvedValue({
      items: [{ key: 'tasks', x: 0, y: 0, w: 4, h: 4 }, { key: 'bazi', x: 4, y: 0, w: 4, h: 4 }],
      hiddenCardIds: [],
      layoutVersion: 1,
    })
    vi.mocked(dashboardRepo.upsert).mockClear()
    renderDashboard(['/?symbolicWidget=bazi'])
    expect(await screen.findByText('BaZi widget')).toBeInTheDocument()
    expect(dashboardRepo.upsert).not.toHaveBeenCalled()
    expect(getMock).toHaveBeenCalledTimes(1)
  })

  it('only offers translation in widget management after Labs installation', async () => {
    const { unmount } = renderDashboard()
    await screen.findByText('Tasks card')
    fireEvent.click(screen.getByRole('button', { name: 'Edit layout' }))
    fireEvent.click(screen.getByRole('button', { name: 'Manage widgets' }))
    expect(screen.queryByText('Translate')).toBeNull()
    unmount()
    labs.catalog = [{ featureKey: 'translation', state: 'installed' }]
    window.localStorage.setItem('workbench.dashboard.layoutLocked', 'true')
    renderDashboard()
    await screen.findByText('Tasks card')
    expect(screen.queryByText('Translation card')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Edit layout' }))
    fireEvent.click(screen.getByRole('button', { name: 'Manage widgets' }))
    expect(await screen.findByText('Translate')).toBeInTheDocument()
  })

  it('renders stored dashboard cards', async () => {
    renderDashboard()

    await waitFor(() => expect(screen.getByText('Tasks card')).toBeInTheDocument())
    expect(screen.getByRole('main', { name: 'Dashboard' })).toBeInTheDocument()
  })

  it('shows widget visibility panel when widgets panel is enabled in layout edit mode', async () => {
    renderDashboard()

    await waitFor(() => expect(screen.getByText('Tasks card')).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Edit layout' }))
    fireEvent.click(screen.getByRole('button', { name: 'Manage widgets' }))
    expect(screen.getByLabelText('Manage widgets visibility')).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Toggle {{name}}' })).toBeInTheDocument()
  })

  it('hides the widgets panel when layout edit is turned off', async () => {
    renderDashboard()

    await waitFor(() => expect(screen.getByText('Tasks card')).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Edit layout' }))
    fireEvent.click(screen.getByRole('button', { name: 'Manage widgets' }))
    await waitFor(() => expect(screen.getByLabelText('Manage widgets visibility')).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Edit layout' }))

    await waitFor(() => expect(screen.queryByLabelText('Manage widgets visibility')).not.toBeInTheDocument())
  })

  it('uses the visible widget name and lets the user retry if hiding it fails', async () => {
    locale.language = 'zh'
    labs.catalog = [{ featureKey: 'bazi', state: 'installed' }]
    getMock.mockResolvedValue({
      items: [{ key: 'tasks', x: 0, y: 0, w: 4, h: 4 }, { key: 'bazi', x: 4, y: 0, w: 4, h: 4 }],
      hiddenCardIds: [],
      layoutVersion: 1,
    })
    renderDashboard(['/?widgetsPanel=1'])
    await screen.findByText('BaZi widget')
    const toggle = document.getElementById('widget-toggle-bazi')!
    fireEvent.click(toggle)
    const dialog = await screen.findByRole('dialog', { name: 'Hide widget' })
    expect(dialog).toHaveAccessibleDescription(/「八字 · 今日」.*「管理组件」/)
    const hide = within(dialog).getByRole('button', { name: 'Hide widget' })
    vi.mocked(dashboardRepo.upsert).mockRejectedValueOnce(new Error('Storage full'))
    fireEvent.click(hide)
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('未能保存布局')
    expect(toggle).toBeChecked()
    expect(hide).toBeEnabled()
    fireEvent.click(hide)
    await waitFor(() => expect(dialog).not.toBeInTheDocument())
    expect(toggle).not.toBeChecked()
    expect(screen.getByText('Tasks card')).toBeInTheDocument()
  })

  it('switches to the News workspace tab', async () => {
    renderDashboard()

    await waitFor(() => expect(screen.getByText('Tasks card')).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'News' }))

    expect(await screen.findByText('News dashboard')).toBeInTheDocument()
    expect(screen.queryByText('Tasks card')).not.toBeInTheDocument()
  })
})

it('adds an installed module from its page link without losing existing widgets', async () => {
  labs.catalog=[{featureKey:'bazi',state:'installed'}]
  getMock.mockResolvedValue({items:[{key:'tasks',x:0,y:0,w:4,h:4}],hiddenCardIds:['bazi'],themeOverride:'dark',layoutVersion:1})
  renderDashboard(['/?symbolicWidget=bazi'])
  expect(await screen.findByText('BaZi widget')).toBeInTheDocument()
  expect(screen.getByText('Tasks card')).toBeInTheDocument()
  cleanup()
})
it('does not add an uninstalled module from a URL', async () => {
  labs.catalog=[]
  getMock.mockResolvedValue({items:[{key:'tasks',x:0,y:0,w:4,h:4}],hiddenCardIds:['bazi'],layoutVersion:1})
  renderDashboard(['/?symbolicWidget=bazi'])
  await screen.findByText('Tasks card')
  expect(screen.queryByText('BaZi widget')).not.toBeInTheDocument()
  cleanup()
})
it('keeps a removed module visible in the manager so its placeholder can be hidden', async () => {
  labs.catalog=[{featureKey:'bazi',state:'removed'}]
  getMock.mockResolvedValue({items:[{key:'tasks',x:0,y:0,w:4,h:4},{key:'bazi',x:4,y:0,w:4,h:4}],hiddenCardIds:[],layoutVersion:1})
  renderDashboard()
  await screen.findByText('BaZi widget')
  fireEvent.click(screen.getByRole('button',{name:'Edit layout'}))
  fireEvent.click(screen.getByRole('button',{name:'Manage widgets'}))
  const panel = screen.getByRole('region', { name: 'Manage widgets visibility' })
  fireEvent.click(within(panel).getByText('BaZi today'))
  const dialog = await screen.findByRole('dialog', { name: 'Hide widget' })
  expect(dialog).toHaveAccessibleDescription(/BaZi today.*Reinstall it in Labs/)
  fireEvent.click(within(dialog).getByRole('button', { name: 'Hide widget' }))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Manage widgets' })).toHaveFocus())
  expect(within(panel).queryByText('BaZi today')).toBeNull()
  cleanup()
})
