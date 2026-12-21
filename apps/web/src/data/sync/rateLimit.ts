import type { SyncState } from './types'

export const SYNC_RATE_LIMITED = 'Sync rate limited (429)'
export class SyncRateLimitError extends Error {
  readonly retryAt: number
  constructor(retryAt: number) {
    super(SYNC_RATE_LIMITED)
    this.name = 'SyncRateLimitError'
    this.retryAt = retryAt
  }
}

// The API returns a delay in both the response header and the JSON body.
// Cross-origin requests may only expose the body. Proxies can send an HTTP date.
export const parseSyncRetryAt = (header: string | null, seconds: unknown, now = Date.now(), fallback = 60_000) => {
  const delay = (value: unknown) => {
    const n = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value
    return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 && n <= 2_147_483 ? n * 1000 : 0
  }
  const date = header?.includes(',') ? Date.parse(header) : NaN
  const ms = Math.max(delay(header), delay(seconds), date > now && date - now <= 2_147_483_647 ? date - now : 0)
  return now + (ms || fallback)
}

export const accountRetryAt = (state: SyncState | null | undefined, accountId: string | null | undefined) => {
  const limit = state?.rateLimit
  return limit && limit.accountId === accountId && Number.isFinite(limit.retryAt) ? limit.retryAt : 0
}

export const syncRetryMessage = (retryAt: number, zh: boolean) => {
  const time = new Date(retryAt).toLocaleTimeString(zh ? 'zh-CN' : 'en-GB', { hourCycle: 'h23' })
  return zh ? `请求较多，${time} 自动重试。` : `Too many requests. Sync will retry automatically at ${time}.`
}
