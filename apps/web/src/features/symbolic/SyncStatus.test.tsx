// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SymbolicSyncStatus } from './SyncStatus'

const state = vi.hoisted(() => ({ conflicts: [] as unknown[] }))
vi.mock('./useSymbolic', () => ({
 useSymbolic: () => ({ owner: 'test-owner', sync: { status: 'synced' }, conflicts: state.conflicts }),
 useSymbolicCopy: () => ({ zh: true, text: (zh: string) => zh }),
}))
vi.mock('./sync', () => ({ resolveSymbolicConflict: vi.fn(), symbolicCloudEnabled: () => true, syncSymbolicNow: vi.fn() }))
afterEach(cleanup)

describe('Tarot conflict previews', () => {
 it('checks each version separately and hides a full summary until all its cards are revealed', () => {
  state.conflicts = [{
   id: 'reading', kind: 'tarot',
   payload: { cards: [{ id: 'one', revealed: true }, { id: 'two', revealed: false }], reports: { zh: { summary: '不应提前显示的完整趋势' } } },
   conflict: { payload: { cards: [{ id: 'one', revealed: true }, { id: 'two', revealed: true }], reports: { zh: { summary: '云端已经翻开的完整趋势' } } } },
  }]
  render(<SymbolicSyncStatus />)
  expect(screen.queryByText('不应提前显示的完整趋势')).toBeNull()
  expect(screen.getByText('全部翻开后可比较解读')).toBeTruthy()
  expect(screen.getByText('云端已经翻开的完整趋势')).toBeTruthy()
 })

 it('does not reveal a report for a record without valid revealed cards', () => {
  state.conflicts = [{ id: 'daily', kind: 'tarot', payload: { cards: [], reports: { zh: { summary: '隐藏的每日牌解读' } } } }]
  render(<SymbolicSyncStatus />)
  expect(screen.queryByText('隐藏的每日牌解读')).toBeNull()
  expect(screen.getByText('全部翻开后可比较解读')).toBeTruthy()
 })
})

describe('review after a reset', () => {
 it('groups the local profile and its history and requires confirmation before discarding', async () => {
  const { fireEvent, waitFor } = await import('@testing-library/react')
  const { resolveSymbolicConflict } = await import('./sync')
  state.conflicts = [
   { ownerId: 'test-owner', kind: 'birth-profile', id: 'birth:a', payload: { name: '本机更新', version: 'v1', calendar: 'solar', zi: 2 }, conflict: null },
   { ownerId: 'test-owner', kind: 'profile-version', id: 'profile:v1', payload: { id: 'birth:a', version: 'v1' }, conflict: null },
   { ownerId: 'test-owner', kind: 'settings', id: 'settings', payload: { activeProfileId: 'birth:a' }, conflict: null },
  ]
  render(<SymbolicSyncStatus />)
  expect(screen.getByRole('status').textContent).toContain('等待你确认')
  expect(screen.getByText('公历')).toBeTruthy()
  expect(screen.getByText('子正 · 00:00 换日')).toBeTruthy()
  expect(screen.queryByText('两份都保留')).toBeNull()
  expect(screen.getAllByText('保留并上传')).toHaveLength(1)
  fireEvent.click(screen.getByText('放弃本机副本'))
  expect(screen.getByRole('alert').textContent).toContain('无法恢复')
  fireEvent.click(screen.getByText('取消'))
  expect(resolveSymbolicConflict).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('放弃本机副本'))
  fireEvent.click(screen.getByText('确认放弃'))
  await waitFor(() => expect(resolveSymbolicConflict).toHaveBeenCalledWith('test-owner', 'birth:a', 'remote', state.conflicts))
 })
})
