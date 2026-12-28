// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import DashboardHeader from '../DashboardHeader'
import { ToastContext } from '../../../shared/ui/toast/toast'
import { HEADER_SCENE_KEY, readHeaderScene } from './useHeaderScene'
import { DEFAULT_HEADER_SCENE, TRAIN_DEFAULTS, SPRING_DEFAULTS } from './sceneSettings'

vi.mock('../../../shared/i18n/useI18n', () => ({ useI18n: () => ({ language: 'zh', t: (key: string) => key }) }))
vi.mock('../../../shared/theme/useThemeMode', () => ({ useThemeMode: () => 'light' }))
vi.mock('../../../shared/ui/DiscoveryNewBadge', () => ({ DiscoveryNewBadge: () => null }))
vi.mock('../../../shared/motion/ActiveIndicator', () => ({ default: () => null }))
vi.mock('../LiveClock', () => ({ default: () => <span>10:24</span> }))
vi.mock('../quote/quoteService', async (importOriginal) => ({ ...(await importOriginal<typeof import('../quote/quoteService')>()), quoteForDay: (_day: Date, _language: string, skip: number) => ({ id: String(skip), content: skip ? '另一条真实引言。' : '保留每日引言。', author: '作者' }) }))
vi.mock('../../calendar/dayNotes/TodayNotesLine', () => ({ default: () => <span data-testid="today-notes">今日便签</span> }))
vi.mock('../desk/DeskProps', () => ({ default: () => <div data-testid="desk">Desk</div> }))
vi.mock('./CloudTrain', () => ({ default: () => <div data-testid="train">Train</div> }))
vi.mock('./SpringField', () => ({ default: () => <div data-testid="spring">Spring</div> }))
beforeEach(() => { localStorage.clear(); vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} })) })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })
const onSetPage = vi.fn(), onToggleLayoutEdit = vi.fn()
const renderHeader = () => render(<ToastContext.Provider value={{ push: vi.fn() }}><DashboardHeader layoutEdit={false} widgetsPanelOpen={false} onToggleLayoutEdit={onToggleLayoutEdit} onToggleWidgetsPanel={vi.fn()} onSetPage={onSetPage} /></ToastContext.Provider>)

describe('dashboard header scene integration', () => {
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
  const useWideHeader = () => vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('min-width'), addEventListener() {}, removeEventListener() {},
  }))

  it.each([undefined, 'panorama', 'custom', 'invalid'])('defaults both landscapes to a dated stamp from %s', framing => {
    useWideHeader()
    if (framing !== undefined) {
      const previous = { framing, width: 65, height: 160, sceneHeight: 180, sceneX: 12 }
      localStorage.setItem(HEADER_SCENE_KEY, JSON.stringify({ ...previous, spring: previous }))
    }
    const { container } = renderHeader()
    const header = container.querySelector('.dash-header')!
    click('选择顶栏场景')
    for (const name of ['云间列车', '春日田野']) {
      click(name)
      const group = screen.getByRole('group', { name: '画面构图' })
      expect(within(group).getAllByRole('button').map(button => button.textContent)).toEqual(['连景车窗', '今日邮票', '纸上风景'])
      expect(within(group).getByRole('button', { pressed: true })).toHaveTextContent('今日邮票')
      expect(header).toHaveAttribute('data-scene-framing', 'stamp')
      expect(header.querySelector('.scenic-postmark')).toHaveTextContent(header.querySelector('time')!.dateTime.replaceAll('-', '.'))
      expect(header.getAttribute('style')).toBeNull()
      expect(screen.queryByText(/自由摆放|尺寸与位置|动画宽度|顶栏高度/)).toBeNull()
    }
    expect(JSON.parse(localStorage.getItem(HEADER_SCENE_KEY)!)).toMatchObject({ framing: 'stamp', spring: { framing: 'stamp' } })
  })

  it('keeps framing, palette and motion independent across reloads and resets only the active scene', () => {
    useWideHeader()
    const first = renderHeader()
    const header = first.container.querySelector('.dash-header')!
    click('选择顶栏场景')
    click('纸上风景')
    expect(header.querySelector('.scenic-birds')).toBeTruthy()
    click('夜航')
    fireEvent.change(screen.getByLabelText('列车大小'), { target: { value: '140' } })
    fireEvent.change(screen.getByLabelText('行进速度'), { target: { value: '1.2' } })
    click('春日田野')
    expect(screen.getByRole('button', { name: '今日邮票' })).toHaveAttribute('aria-pressed', 'true')
    click('连景车窗')
    expect(header.querySelector('.scenic-glass')?.children).toHaveLength(3)
    click('晚霞')
    fireEvent.change(screen.getByLabelText('云影浓度'), { target: { value: '25' } })
    expect(readHeaderScene()).toMatchObject({
      framing: 'paper', palette: 'night', trainScale: 140, speed: 1.2,
      spring: { framing: 'window', palette: 'dusk', clouds: 25 },
    })
    first.unmount()
    const second = renderHeader()
    const restored = second.container.querySelector('.dash-header')!
    expect(restored).toHaveAttribute('data-scene-framing', 'window')
    click('选择顶栏场景')
    click('云间列车')
    expect(restored).toHaveAttribute('data-scene-framing', 'paper')
    click('恢复默认')
    expect(restored).toHaveAttribute('data-scene-framing', 'stamp')
    expect(readHeaderScene().spring).toMatchObject({ framing: 'window', palette: 'dusk', clouds: 25 })
    click('春日田野')
    click('恢复默认')
    expect(restored).toHaveAttribute('data-scene-framing', 'stamp')
    expect(readHeaderScene()).toEqual({ ...DEFAULT_HEADER_SCENE, mode: 'spring' })
    click('云间列车')
    fireEvent.keyDown(document, { key: 'Escape' })
    click('暂停列车动画')
    expect(restored.querySelector('.scenic-art')).toHaveAttribute('data-playing', 'false')
  })

  it('fits narrow headers without exposing free placement or changing the saved framing', () => {
    localStorage.setItem(HEADER_SCENE_KEY, JSON.stringify({
      framing: 'paper', sceneHeight: 320, height: 240, spring: { framing: 'custom', sceneHeight: 220 },
    }))
    const { container } = renderHeader()
    click('选择顶栏场景')
    for (const name of ['云间列车', '春日田野']) {
      click(name)
      expect(container.querySelector('.dash-header')).toHaveAttribute('data-scene-framing', 'panorama')
      expect(container.querySelector('.dash-header')).not.toHaveAttribute('style')
      expect(container.querySelector('.dash-hero')).not.toHaveAttribute('style')
      expect(screen.queryByRole('group', { name: '画面构图' })).toBeNull()
      expect(screen.queryByText('自由摆放')).toBeNull()
    }
    expect(readHeaderScene()).toMatchObject({ framing: 'paper', spring: { framing: 'stamp' } })
  })

  it('ignores old placement fields while sanitizing and preserving valid scene preferences', () => {
    localStorage.setItem(HEADER_SCENE_KEY, JSON.stringify({ width: 77, sceneX: -1, trainScale: 65, sceneAnchor: 'bottom' }))
    expect(readHeaderScene()).toEqual({ ...DEFAULT_HEADER_SCENE, trainScale: 65 })
    localStorage.setItem(HEADER_SCENE_KEY, JSON.stringify({ mode: 'spring', spring: { width: 999, sceneHeight: -9, sceneY: -999, zoom: 'big', clouds: 140, plane: false, palette: 'sunset' } }))
    expect(readHeaderScene().spring).toEqual({ ...SPRING_DEFAULTS, clouds: 100, plane: false })
    localStorage.setItem(HEADER_SCENE_KEY, JSON.stringify({ mode: 'spring', spring: null }))
    expect(readHeaderScene().spring).toEqual(SPRING_DEFAULTS)
  })
  it('preserves the real date, clock, quote and dashboard actions around the train', () => {
    const { container } = renderHeader()
    expect(screen.getByTestId('train')).toBeInTheDocument()
    expect(screen.queryByTestId('desk')).toBeNull()
    expect(container.querySelector('time')?.getAttribute('dateTime')).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(screen.getByText('10:24')).toBeInTheDocument()
    expect(screen.getByTestId('today-notes')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'dashboard.quote.keep' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'dashboard.quote.open' })).toBeInTheDocument()
    expect(screen.getByText('“保留每日引言。”')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'dashboard.quote.next' }))
    expect(screen.getByText('“另一条真实引言。”')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: 'dashboard.page.life' }))
    expect(onSetPage).toHaveBeenLastCalledWith('life')
    fireEvent.click(screen.getByRole('button', { name: 'dashboard.editLayout' }))
    expect(onToggleLayoutEdit).toHaveBeenCalled()
  })
  it('switches to existing desk objects and persists that choice across remounts', () => {
    const first = renderHeader()
    fireEvent.click(screen.getByRole('button', { name: '选择顶栏场景' }))
    fireEvent.click(screen.getByRole('button', { name: '桌面摆件' }))
    expect(screen.getByTestId('desk')).toBeInTheDocument()
    expect(screen.queryByTestId('train')).toBeNull()
    first.unmount(); renderHeader()
    expect(screen.getByTestId('desk')).toBeInTheDocument()
    expect(readHeaderScene().mode).toBe('desk')
  })
  it('keeps palette and pause choices locally without changing workspace data', () => {
    renderHeader()
    fireEvent.click(screen.getByRole('button', { name: '暂停列车动画' }))
    fireEvent.click(screen.getByRole('button', { name: '选择顶栏场景' }))
    fireEvent.click(screen.getByRole('button', { name: '夜航' }))
    expect(JSON.parse(localStorage.getItem(HEADER_SCENE_KEY)!)).toEqual({ ...DEFAULT_HEADER_SCENE, palette: 'night', paused: true })
  })
  it.each(['cloudtrain', 'spring'] as const)('resumes only the active %s scene from zero speed', mode => {
    useWideHeader()
    localStorage.setItem(HEADER_SCENE_KEY, JSON.stringify({
      ...DEFAULT_HEADER_SCENE, mode, speed: 0, spring: { ...SPRING_DEFAULTS, speed: 0 },
    }))
    const { container } = renderHeader()
    const name = mode === 'spring' ? '播放田野动画' : '播放列车动画'
    expect(screen.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true')
    click(name)
    expect(container.querySelector('.scenic-art')).toHaveAttribute('data-playing', 'true')
    expect(readHeaderScene()).toMatchObject({
      speed: mode === 'spring' ? 0 : TRAIN_DEFAULTS.speed,
      spring: { speed: mode === 'spring' ? SPRING_DEFAULTS.speed : 0 },
    })
  })

  it('recovers from invalid or unavailable preference storage', () => {
    localStorage.setItem(HEADER_SCENE_KEY, '{broken')
    expect(readHeaderScene()).toEqual(DEFAULT_HEADER_SCENE)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    renderHeader()
    fireEvent.click(screen.getByRole('button', { name: '暂停列车动画' }))
    expect(screen.getByRole('button', { name: '播放列车动画' })).toBeInTheDocument()
  })
  it('upgrades old preferences and bounds invalid sizes without discarding valid choices', () => {
    localStorage.setItem(HEADER_SCENE_KEY, JSON.stringify({ palette: 'night', paused: true }))
    expect(readHeaderScene()).toEqual({ ...DEFAULT_HEADER_SCENE, palette: 'night', paused: true })
    localStorage.setItem(HEADER_SCENE_KEY, JSON.stringify({ height: 9000, sceneHeight: 9999, width: -20, speed: 'fast', steam: null, trainScale: 1000, sceneX: -900, sceneY: 900, sceneAnchor: 'bottom' }))
    expect(readHeaderScene()).toMatchObject({ speed: TRAIN_DEFAULTS.speed, steam: TRAIN_DEFAULTS.steam, trainScale: 170 })
  })
})
