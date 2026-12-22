// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CUSTOM_VIEWS_KEY, readCustomViews, resizeViewWidget, saveCustomViews, uniqueViewName, viewNameError } from './customViews'
const view = { id: 'one', name: 'Work', items: [{ key: 'tasks', x: 0, y: 0, w: 4, h: 4 }] }
beforeEach(() => localStorage.clear())
describe('saved custom views', () => {
  it('round-trips independent layouts including intentionally empty views', () => {
    saveCustomViews([view, { id: 'two', name: 'Empty', items: [] }])
    expect(readCustomViews()).toEqual([view, { id: 'two', name: 'Empty', items: [] }])
  })
  it('rejects corrupt grid values and duplicate view/widget IDs without losing valid views', () => {
    localStorage.setItem(CUSTOM_VIEWS_KEY, JSON.stringify([view, view, { id: 'bad', name: 'Bad', items: [{ key: 'tasks', x: 0, y: 0, w: -1, h: 4 }] }, { id: 'dup', name: 'Duplicate', items: [view.items[0], view.items[0]] }]))
    expect(readCustomViews()).toEqual([view])
    localStorage.setItem(CUSTOM_VIEWS_KEY, '{')
    expect(readCustomViews()).toEqual([])
  })
  it('validates trimmed names and produces a unique copy name', () => {
    expect(viewNameError(' work ', [view])).toBe('duplicate')
    expect(viewNameError('Work', [view], 'one')).toBeNull()
    expect(viewNameError(' ', [])).toBe('name')
    expect(uniqueViewName('Work', [view])).toBe('Work 2')
  })
  it('keeps copy labels and counters visible within the name limit', () => {
    const base = 'a'.repeat(34) + '🌤️Sky'
    const first = uniqueViewName(base, [], ' copy')
    expect(first).toBe('a'.repeat(34) + ' copy')
    expect(uniqueViewName(base, [{ ...view, name: first }], ' copy')).toBe('a'.repeat(33) + ' copy 2')
    expect(uniqueViewName('春'.repeat(40), [], ' 副本')).toBe('春'.repeat(37) + ' 副本')
  })
  it('resizes at the current position and only moves widgets in the collision path', () => {
    const items = [
      { key: 'a', x: 0, y: 0, w: 4, h: 3 },
      { key: 'b', x: 4, y: 0, w: 4, h: 3 },
      { key: 'c', x: 8, y: 0, w: 4, h: 3 },
      { key: 'd', x: 0, y: 3, w: 8, h: 3 },
    ]
    const wider = resizeViewWidget(items, 'a', { w: 6 })
    expect(wider.map(row => row.y)).toEqual([0, 3, 0, 6])
    const taller = resizeViewWidget(wider, 'a', { h: 12 })
    expect(taller.map(row => [row.key, row.y])).toEqual([['a', 0], ['c', 0], ['b', 12], ['d', 15]])
    expect(items[0].w).toBe(4)
    expect(resizeViewWidget(items, 'c', { w: 8 })[2].x).toBe(4)
  })

  it('reports storage failures to the caller', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Quota') })
    expect(() => saveCustomViews([view])).toThrow('Quota')
    spy.mockRestore()
  })
})
