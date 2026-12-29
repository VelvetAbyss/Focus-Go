// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import SyncSafetyStatus from './SyncSafetyStatus'
const mock = vi.hoisted(() => ({ noteDraft: null as 'saving' | 'pending' | 'unprotected' | null, diaryPending: false, retryAt: 0, pending: 0, confirmed: null as number | null, failed: false, online: true, status: 'idle', enabled: true, now: 120000, account: 'a', blobPending: false, expired: false, recovering: 0 }))
vi.mock('../../store/auth', () => ({ useIsLoggedIn: () => true, getAuth: () => ({ user: { id: 'a' } }) }))
vi.mock('../../data/sync/auth', () => ({ useSyncAuthRequired: () => mock.expired }))
vi.mock('../../data/sync/service', () => ({ useSyncActions: () => ({ enabled: mock.enabled, syncNow: vi.fn(), retryAt: mock.retryAt }) }))
vi.mock('../../data/sync/useSyncSafety', () => ({ useSyncSafety: () => ({
  noteDraft: mock.noteDraft, diaryPending: mock.diaryPending, failed: mock.failed, online: mock.online, now: mock.now,
  safety: { pendingCount: mock.pending, oldestPendingAt: mock.pending ? 1 : null, conflictCount: 0,
    state: { status: mock.status, lastCloudConfirmedAt: mock.confirmed, cloudConfirmedAccountId: mock.account, pendingBlobPush: mock.blobPending, pendingRemoteRecordCount: mock.recovering } },
}) }))
vi.mock('../../shared/i18n/useI18n', () => ({ useI18n: () => ({ language: 'zh' }) }))
afterEach(() => { cleanup(); mock.noteDraft = null; mock.diaryPending = false; mock.retryAt = 0; mock.pending = 0; mock.confirmed = null; mock.failed = false; mock.online = true; mock.enabled = true; mock.status = 'idle'; mock.account = 'a'; mock.blobPending = false; mock.expired = false; mock.recovering = 0 })
const show = () => render(<MemoryRouter><SyncSafetyStatus /></MemoryRouter>)
describe('truthful save status', () => {
  it('shows the next retry time without hiding local edits or offering an early retry', () => {
    mock.pending = 2
    mock.status = 'error'
    mock.retryAt = Date.now() + 30_000
    show(); fireEvent.click(screen.getByTestId('sync-status-trigger'))
    expect(screen.getByRole('alert').textContent).toContain('自动重试')
    expect(screen.getByRole('alert').textContent).toContain('待上传 2 项')
    expect(screen.getByRole('alert').textContent).toMatch(/\d{2}:\d{2}:\d{2}/)
    expect(screen.queryByRole('button', { name: '重试上传' })).toBeNull()
    expect(screen.getByText(/未上传的数据只在本机/)).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('link', { name: '同步与备份' }))
  })

  it('withholds a previous confirmation quietly during an ordinary local note write', () => {
    mock.confirmed = 10000
    mock.noteDraft = 'saving'
    show()
    expect(screen.getByRole('status').textContent).toContain('正在保存笔记')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('status').textContent).not.toContain('云端已确认')
  })
  it('explains a note recovery draft alongside a diary draft and preserves the upload count', () => {
    mock.noteDraft = 'pending'
    mock.diaryPending = true
    mock.pending = 2
    mock.confirmed = 10000
    show(); fireEvent.click(screen.getByTestId('sync-status-trigger'))
    const details = screen.getByRole('dialog').textContent
    expect(details).toContain('笔记草稿仅在本机')
    expect(details).toContain('日记草稿还在本机')
    expect(details).toContain('待上传 2 项')
    expect(details).not.toContain('最近确认')
  })
  it('does not promise a recovery copy if both local writes were rejected', () => {
    mock.pending = 1
    mock.noteDraft = 'unprotected'
    mock.confirmed = 10000
    show()
    const message = screen.getByRole('alert').textContent
    expect(message).toContain('保留编辑页面')
    expect(message).toContain('另有 1 项待上传')
    expect(message).not.toContain('本机已保存')
    expect(message).not.toContain('云端已确认')
    expect(message).not.toContain('仅在本机')
  })
  it('withholds a previous cloud confirmation while a diary draft only exists on this device', () => {
    mock.diaryPending = true
    mock.confirmed = 10000
    show()
    expect(screen.getByRole('alert').textContent).toContain('日记草稿还在本机')
    expect(screen.getByRole('alert').textContent).not.toContain('云端已确认')
  })
  it('does not call an empty outbox cloud confirmed', () => {
    show(); expect(screen.getByRole('status').textContent).toContain('尚未获得云端确认')
  })
  it('keeps warning and count visible when sync is disabled and offline', () => {
    mock.pending = 3; mock.recovering = 1; mock.enabled = false; mock.online = false; mock.confirmed = 1
    show(); expect(screen.getByRole('alert').textContent).toContain('待上传 3 项')
    expect(screen.queryByText('云端已确认')).toBeNull()
    expect(screen.getByRole('alert').textContent).toContain('云同步已暂停')
    expect(screen.getByRole('alert').textContent).toContain('尚未保存到本机')
    expect(screen.getByRole('alert').textContent).not.toContain('自动重试')
    expect(screen.queryByRole('button', { name: '重试上传' })).toBeNull()
  })
  it('does not claim a save succeeded when storage inspection failed', () => {
    mock.failed = true; mock.confirmed = 1
    show(); expect(screen.getByRole('alert').textContent).toContain('保存状态待核对')
    expect(screen.queryByText('云端已确认')).toBeNull()
  })
  it('shows a confirmed time only after a successful cloud cycle', () => {
    mock.confirmed = 10000
    show(); expect(screen.getByRole('status').textContent).toContain('云端已确认')
  })
  it('does not reuse another account’s confirmation', () => {
    mock.confirmed = 10000; mock.account = 'other-account'
    show(); expect(screen.getByRole('status').textContent).toContain('尚未获得云端确认')
  })
  it('waits for attachments before showing cloud confirmation', () => {
    mock.confirmed = 10000; mock.blobPending = true
    show(); expect(screen.getByRole('status').textContent).toContain('尚未获得云端确认')
  })
  it('shows local recovery instead of a previous confirmation for an incomplete pull', () => {
    mock.recovering = 1; mock.confirmed = 10000
    show(); fireEvent.click(screen.getByTestId('sync-status-trigger'))
    expect(screen.getByRole('dialog').textContent).toContain('尚未保存到本机')
    expect(screen.getByRole('alert').textContent).not.toContain('云端已确认')
    expect(screen.getByRole('button', { name: '重试同步' })).toBeTruthy()
  })
  it('guides expired sessions to the same account without promising a retry', () => {
    mock.expired = true; mock.status = 'error'; mock.pending = 2
    show(); fireEvent.click(screen.getByTestId('sync-status-trigger'))
    const text = screen.getByRole('dialog').textContent
    expect(text).toContain('重新登录原账号')
    expect(text).toContain('待上传 2 项')
    expect(text).not.toContain('自动重试')
    expect(screen.queryByRole('button', { name: '重试上传' })).toBeNull()
    expect(screen.getByRole('button', { name: '重新登录' })).toBeTruthy()
  })
  it('does not allow duplicate retries while a slow upload is still running', () => {
    mock.pending = 1; mock.status = 'syncing'
    show(); fireEvent.click(screen.getByTestId('sync-status-trigger'))
    expect(screen.getByRole('status').textContent).toContain('正在同步')
    const retry = screen.getByRole('button', { name: '正在同步' })
    expect(retry.getAttribute('aria-disabled')).toBe('true')
    expect(retry.getAttribute('aria-busy')).toBe('true')
    expect(retry.hasAttribute('disabled')).toBe(false)
  })
  it('opens details on demand and offers the backup route', () => {
    mock.pending = 2
    show()
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByTestId('sync-status-trigger'))
    expect(screen.getByRole('dialog').textContent).toContain('待上传 2 项')
    expect(screen.getByRole('link', { name: '同步与备份' }).getAttribute('href')).toBe('/workspace/settings?section=data')
  })
  it('animates only while an online sync is actually running', () => {
    mock.status = 'syncing'
    show()
    expect(screen.getByTestId('sync-status-trigger').querySelector('.sidebar-sync__spinner')).toBeTruthy()
    expect(screen.getByRole('status').textContent).not.toContain('云端已确认')
  })
  it('exposes retry for a failed pre-replication cycle even with an empty queue', () => {
    mock.status = 'error'; mock.confirmed = 10000
    show(); fireEvent.click(screen.getByTestId('sync-status-trigger')); expect(screen.getByRole('button', { name: '重试上传' })).toBeTruthy()
    expect(screen.queryByText('云端已确认')).toBeNull()
  })
})
