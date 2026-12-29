import { afterEach, expect, it, vi } from 'vitest'
import { ResetAccountChangedError, wipeServerData } from './wipeServerData'

vi.mock('../../store/auth', () => ({ getAuth: () => ({ user: { id: 'account-a' } }) }))
vi.mock('../../shared/apiBase', () => ({ buildApiUrl: (path: string) => '/api' + path }))

afterEach(() => { vi.unstubAllGlobals() })

it('requires the same account and includes its ID in a single reset request', async () => {
  const ack = { ok: true, wipedAt: 101, rowsDeleted: 0 }
  const request = vi.fn().mockResolvedValue(Response.json(ack))
  vi.stubGlobal('fetch', request)
  await expect(wipeServerData('account-b')).rejects.toBeInstanceOf(ResetAccountChangedError)
  expect(request).not.toHaveBeenCalled()
  await expect(wipeServerData('account-a')).resolves.toEqual(ack)
  expect(request).toHaveBeenCalledExactlyOnceWith('/api/user/data', expect.objectContaining({
    method: 'DELETE', credentials: 'include', body: JSON.stringify({ confirm: 'wipe-my-data', accountId: 'account-a' }),
  }))
})

it.each([null, { ok: false, wipedAt: 100, rowsDeleted: 1 }, { ok: true }, { ok: true, wipedAt: 101, rowsDeleted: -1 }])(
  'rejects an incomplete or negative acknowledgement %j before clearing local data',
  async value => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(value)))
    await expect(wipeServerData('account-a')).rejects.toThrow('reset_not_confirmed')
  },
)

it('does not replay an ambiguous failure or treat a session change as success', async () => {
  const request = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 502 }))
    .mockResolvedValueOnce(new Response(null, { status: 409 }))
  vi.stubGlobal('fetch', request)
  await expect(wipeServerData('account-a')).rejects.toThrow('reset_not_confirmed')
  expect(request).toHaveBeenCalledTimes(1)
  await expect(wipeServerData('account-a')).rejects.toBeInstanceOf(ResetAccountChangedError)
})
