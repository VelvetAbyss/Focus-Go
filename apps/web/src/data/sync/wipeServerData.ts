import { buildApiUrl } from '../../shared/apiBase'
import { getAuth } from '../../store/auth'

export class ResetAccountChangedError extends Error {}

export type WipeServerDataResult = {
  ok: true
  wipedAt: number
  rowsDeleted: number
}

// Wipes all sync rows + blobs for the authenticated user on the server, and
// resets the server-side initial seed marker. The local DB and storage MUST be
// cleared by the caller AFTER this resolves — otherwise the next sync cycle
// would push local data back up and undo the wipe.
export const wipeServerData = async (accountId: string): Promise<WipeServerDataResult> => {
  const auth = getAuth()
  if (!accountId || auth?.user?.id !== accountId) throw new ResetAccountChangedError()
  const headers: HeadersInit = auth?.accessToken
    ? { Authorization: `Bearer ${auth.accessToken}` }
    : {}
  // A failed response may follow a committed wipe. Never replay this DELETE
  // against the fallback host, where a different session may be active.
  const res = await fetch(buildApiUrl('/user/data'), {
    credentials: 'include',
    signal: AbortSignal.timeout(30_000),
    method: 'DELETE',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm: 'wipe-my-data', accountId }),
  })
  if (res.status === 409) throw new ResetAccountChangedError()
  if (!res.ok) throw new Error('reset_not_confirmed')
  const result = await res.json() as WipeServerDataResult | null
  if (result?.ok !== true || !Number.isSafeInteger(result.wipedAt) || result.wipedAt <= 0 ||
      !Number.isSafeInteger(result.rowsDeleted) || result.rowsDeleted < 0) {
    throw new Error('reset_not_confirmed')
  }
  return result
}
