// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useEffect, useState } from 'react'
import AdaptiveDashboardGrid from './AdaptiveDashboardGrid'
import { useWidgetSummary } from './widgetPresentation'
vi.mock('../../shared/i18n/useI18n', () => ({ useI18n: () => ({ language: 'en' }) }))
let resize: ResizeObserverCallback
beforeEach(() => { vi.stubGlobal('ResizeObserver', class { constructor(callback: ResizeObserverCallback) { resize = callback } observe() {} disconnect() {} unobserve() {} }) })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const measure = (width: number, height: number) => act(() => resize([{ contentRect: { width, height } } as ResizeObserverEntry], {} as ResizeObserver))
it('keeps one component and its draft while expanding, closing, and resizing', async () => {
  const mount = vi.fn()
  function DraftWidget() {
    const [draft, setDraft] = useState('')
    useEffect(() => { mount() }, [])
    useWidgetSummary({ value: draft || 'Ready' })
    return <input aria-label="Widget draft" value={draft} onChange={event => setDraft(event.target.value)} />
  }
  const cards = [{ id: 'tasks', title: 'Tasks', defaultSize: { w: 12, h: 4 }, render: () => <DraftWidget /> }]
  render(<AdaptiveDashboardGrid layout={[{ key: 'tasks', x: 0, y: 0, w: 12, h: 4 }]} cards={cards} columns={12} label="Focus widgets" />)
  measure(390, 600)
  fireEvent.click(await screen.findByRole('button', { name: 'Open Tasks' }))
  const input = await screen.findByRole('textbox', { name: 'Widget draft' })
  fireEvent.change(input, { target: { value: 'A draft survives' } })
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  fireEvent.click(screen.getByRole('button', { name: 'Open Tasks' }))
  expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus()
  expect(screen.getByRole('textbox', { name: 'Widget draft' })).toBe(input)
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(screen.getByText('A draft survives')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Open Tasks' })).toHaveFocus()
  measure(0, 0)
  measure(1400, 600)
  expect(screen.getByRole('textbox', { name: 'Widget draft' })).toBe(input)
  expect(input).toHaveValue('A draft survives')
  measure(390, 600)
  fireEvent.click(screen.getByRole('button', { name: 'Open Tasks' }))
  expect(await screen.findByRole('textbox', { name: 'Widget draft' })).toBe(input)
  expect(mount).toHaveBeenCalledTimes(1)
})

it('shows the actual distribution and today on wide summaries and fits narrow cards', async () => {
  function Summary() {
    useWidgetSummary({ value: '3', week: { counts: [1, 0, 2, 0, 0, 0, 0], today: 2 } })
    return null
  }
  const id = 'task-progress-summary'
  const cards = [{ id, title: 'Progress', defaultSize: { w: 12, h: 4 }, render: () => <Summary /> }]
  const { container } = render(<AdaptiveDashboardGrid layout={[{ key: id, x: 0, y: 0, w: 12, h: 4 }]} cards={cards} columns={12} label="Widgets" />)
  // Leave enough height for seven summary bars, below the inline recap minimum.
  measure(1200, 170)
  await waitFor(() => expect(container.querySelectorAll('.widget-week__day')).toHaveLength(7))
  const bars = container.querySelectorAll('.widget-week__track > span')
  expect(bars).toHaveLength(2)
  expect(bars[0]).toHaveStyle({ height: '50%' })
  expect(bars[1]).toHaveStyle({ height: '100%' })
  expect(container.querySelector('[data-today="true"]')).toHaveTextContent('Wed')
  measure(350, 220)
  await waitFor(() => expect(container.querySelector('.widget-week')).toBeNull())
  expect(screen.getByText('3')).toBeVisible()
})

it('keeps the six desktop widgets inline in three short rows and falls back for smaller spaces', () => {
  const layout = [
    { key: 'tasks', x: 0, y: 0, w: 7, h: 9 },
    { key: 'weather', x: 7, y: 0, w: 5, h: 3 },
    { key: 'world_clock', x: 7, y: 3, w: 2, h: 3 },
    { key: 'widget-todos', x: 9, y: 3, w: 3, h: 3 },
    { key: 'salary-earned', x: 7, y: 6, w: 2, h: 3 },
    { key: 'spend', x: 9, y: 6, w: 3, h: 3 },
  ]
  const cards = layout.map(({ key: id, w, h }) => ({ id, title: id, defaultSize: { w, h }, render: () => <span>{id}</span> }))
  const { container } = render(<AdaptiveDashboardGrid layout={layout} cards={cards} columns={12} label="Widgets" />)
  const full = () => [...container.querySelectorAll('[data-mode="full"]')].map(el => el.getAttribute('data-widget'))
  for (const height of [540, 539, 525, 504, 492]) {
    measure(1218, height)
    expect(full()).toEqual(layout.map(item => item.key))
  }
  measure(1218, 491)
  expect(full()).toEqual(['tasks', 'weather'])
  measure(1218, 300)
  expect(full()).toEqual([])
  measure(390, 700)
  expect(full()).toEqual([])
  measure(1218, 525)
  expect(full()).toHaveLength(6)
})
