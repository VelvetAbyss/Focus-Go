// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest'
const fetchApi = vi.fn()
vi.mock('../shared/apiBase', () => ({ fetchApi: (...args: unknown[]) => fetchApi(...args) }))
import { clearAuth, getAuth, setAuth } from './auth'
import { getProfile, saveAccountProfile, syncAccountProfile, profileSaveState } from './userProfile'
const account = (revision = 1, profile = {}, name = 'Cloud') => ({ id: 'auth-a', name, image: null, revision, profile })
const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })
beforeEach(() => { localStorage.clear(); clearAuth(); fetchApi.mockReset(); setAuth({ user: { id: 'a', name: 'Original' }, accessToken: 'token-a' }) })
it('keeps offline edits locally and uploads them after reconnecting', async () => {
  fetchApi.mockRejectedValue(new TypeError('offline'))
  saveAccountProfile('a', { name: 'Draft', bio: 'Offline bio' })
  await syncAccountProfile('a')
  expect(getProfile('a').bio).toBe('Offline bio')
  expect(profileSaveState('a')).toBe('error')
  fetchApi.mockResolvedValueOnce(response({ id: 'a', account: account() })).mockResolvedValueOnce(response({ account: account(2, { bio: 'Offline bio' }, 'Draft') }))
  await syncAccountProfile('a')
  expect(JSON.parse(fetchApi.mock.calls.at(-1)![1].body).patch).toEqual({ name: 'Draft', bio: 'Offline bio' })
  expect(getAuth().user.name).toBe('Draft')
  expect(profileSaveState('a')).toBe('saved')
})
it('downloads an existing profile without uploading stale local fields', async () => {
  localStorage.setItem('focus_go.userProfile.v1', JSON.stringify({ a: { bio: 'Stale' } }))
  fetchApi.mockResolvedValueOnce(response({ id: 'a', account: account(4, { bio: 'Other device' }) }))
  await syncAccountProfile('a')
  expect(getProfile('a').bio).toBe('Other device'); expect(fetchApi).toHaveBeenCalledTimes(1)
})
it('does not apply a response after an account switch', async () => {
  let finish!: (value: Response) => void
  fetchApi.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const pending = syncAccountProfile('a')
  setAuth({ user: { id: 'b', name: 'Other account' }, accessToken: 'token-b' })
  finish(response({ id: 'a', account: account(1, { bio: 'Secret A' }) }))
  await pending
  expect(getAuth().user.name).toBe('Other account'); expect(getProfile('b')).toEqual({}); expect(getProfile('a')).toEqual({})
})
it('preserves newer edits made while a previous save is in flight', async () => {
  let finish!: (value: Response) => void
  fetchApi.mockResolvedValueOnce(response({ id: 'a', account: account() }))
    .mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    .mockResolvedValueOnce(response({ id: 'a', account: account(2, { bio: 'First' }) }))
    .mockResolvedValueOnce(response({ account: account(3, { bio: 'Second' }) }))
  saveAccountProfile('a', { bio: 'First' })
  await vi.waitFor(() => expect(fetchApi).toHaveBeenCalledTimes(2))
  saveAccountProfile('a', { bio: 'Second' })
  finish(response({ account: account(2, { bio: 'First' }) }))
  await syncAccountProfile('a')
  expect(getProfile('a').bio).toBe('Second'); expect(profileSaveState('a')).toBe('saved')
  expect(JSON.parse(fetchApi.mock.calls[3][1].body).patch).toEqual({ bio: 'Second' })
})
it('retries a revision conflict and only sends the changed fields', async () => {
  fetchApi.mockResolvedValueOnce(response({ id: 'a', account: account() }))
    .mockResolvedValueOnce(response({ error: 'profile_changed' }, 409))
    .mockResolvedValueOnce(response({ id: 'a', account: account(2, { location: 'Paris' }) }))
    .mockResolvedValueOnce(response({ account: account(3, { location: 'Paris', bio: 'My edit' }) }))
  saveAccountProfile('a', { bio: 'My edit' }); await syncAccountProfile('a')
  expect(JSON.parse(fetchApi.mock.calls[3][1].body)).toEqual({ revision: 2, patch: { bio: 'My edit' } })
  expect(getProfile('a').location).toBe('Paris')
})

it('accepts the numeric workspace ID while keeping the login ID separate', async () => {
  setAuth({ user: { id: '42', name: 'Original' }, accessToken: 'test' })
  fetchApi.mockResolvedValueOnce(response({ id: 42, account: account(2, { bio: 'Cloud profile' }) }))
  await syncAccountProfile('42')
  expect(getProfile('42').bio).toBe('Cloud profile')
  expect(getAuth().user.id).toBe('42')
})

it('refuses a missing or mismatched owner even when the login ID matches the workspace ID', async () => {
  for (const id of ['b', undefined]) {
    fetchApi.mockResolvedValueOnce(response({ id, account: { ...account(2, { bio: 'Wrong owner' }), id: 'a' } }))
    await syncAccountProfile('a')
    expect(getProfile('a')).toEqual({})
    expect(profileSaveState('a')).toBe('error')
  }
  expect(fetchApi).toHaveBeenCalledTimes(2)
})

it('does not clear the local draft when an acknowledgement belongs to a different login', async () => {
  fetchApi.mockResolvedValueOnce(response({ id: 'a', account: account() }))
    .mockResolvedValueOnce(response({ account: { ...account(2), id: 'auth-b' } }))
  saveAccountProfile('a', { bio: 'Draft' })
  await syncAccountProfile('a')
  expect(profileSaveState('a')).toBe('error')
  expect(getProfile('a').bio).toBe('Draft')
  fetchApi.mockResolvedValueOnce(response({ id: 'a', account: account() }))
    .mockResolvedValueOnce(response({ account: account(2, { bio: 'Draft' }) }))
  await syncAccountProfile('a')
  expect(JSON.parse(fetchApi.mock.calls.at(-1)![1].body).patch).toEqual({ bio: 'Draft' })
  expect(profileSaveState('a')).toBe('saved')
})
