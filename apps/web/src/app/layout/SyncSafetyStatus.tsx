import { useEffect, useId, useRef, useState } from 'react'
import { ArrowUpRight, Cloud, CloudCheck, CloudOff, LoaderCircle, Pause, RefreshCw, TriangleAlert } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '../../shared/ui/popover'
import './syncSafetyStatus.css'
import { Link } from 'react-router-dom'
import { getAuth, useIsLoggedIn } from '../../store/auth'
import { useSyncAuthRequired } from '../../data/sync/auth'
import { accountRetryAt, syncRetryMessage } from '../../data/sync/rateLimit'
import { useSyncActions } from '../../data/sync/service'
import { useSyncSafety } from '../../data/sync/useSyncSafety'
import { useI18n } from '../../shared/i18n/useI18n'
import { Button } from '@/components/ui/button'
import LoginModal from './LoginModal'

export default function SyncSafetyStatus() {
  const [showLogin, setShowLogin] = useState(false)
  const [open, setOpen] = useState(false)
  const [compact, setCompact] = useState(false)
  useEffect(() => {
    const media = window.matchMedia?.('(max-width: 960px)')
    if (!media) return
    const update = () => {
      setCompact(media.matches)
      // The mobile drawer hides the desktop anchor. Do not leave its portal
      // open and positioned against a trigger that has moved off-screen.
      setOpen(false)
    }
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  const [retrying, setRetrying] = useState(false)
  const [retryFailed, setRetryFailed] = useState(false)
  const headingId = useId()
  const syncTrigger = useRef<HTMLButtonElement>(null)
  const detailsRef = useRef<HTMLDivElement>(null)
  const settingsLink = useRef<HTMLAnchorElement>(null)
  const loggedIn = useIsLoggedIn()
  const authRequired = useSyncAuthRequired()
  const { enabled, syncNow, retryAt = 0 } = useSyncActions()
  const { safety, failed, online, now, diaryPending, noteDraft } = useSyncSafety()
  const { language } = useI18n()
  const zh = language === 'zh'
  const pending = safety?.pendingCount ?? 0
  const delayed = !!safety?.oldestPendingAt && now - safety.oldestPendingAt >= 60_000
  const recovering = safety?.state?.pendingRemoteRecordCount ?? 0
  const canSync = loggedIn && !authRequired && enabled && online
  const deadline = Math.max(retryAt, accountRetryAt(safety?.state ?? null, getAuth()?.user?.id))
  const waiting = canSync && deadline > Date.now()
  const busy = retrying || safety?.state?.status === 'syncing'
  const notePending = noteDraft === 'pending' || noteDraft === 'unprotected'
  const problem = failed || notePending || diaryPending || waiting || authRequired || (recovering > 0 && !busy) || safety?.state?.status === 'error' || safety?.state?.status === 'blocked'
    || !!safety?.conflictCount || (pending > 0 && ((delayed && !busy) || !online || !enabled || !loggedIn))
  const confirmed = !problem && !noteDraft && !busy && safety?.state?.status === 'idle' && safety && pending === 0 && !!safety.state?.lastCloudConfirmedAt
    && loggedIn && safety.state.cloudConfirmedAccountId === getAuth()?.user?.id
    && !safety.state.pendingBlobPush && !safety.state.missingBlobPull
  const label = failed ? (zh ? '保存状态待核对' : 'Save status unavailable')
    : noteDraft === 'saving' ? (zh ? '正在保存笔记' : 'Saving note')
    : pending && noteDraft === 'unprotected' ? (zh ? `另有 ${pending} 项待上传` : `${pending} other pending`)
    : pending ? (zh ? `本机已保存 · 待上传 ${pending} 项` : `Saved on device · ${pending} pending`)
    : confirmed ? (zh ? '云端已确认' : 'Cloud confirmed')
    : (zh ? '尚未获得云端确认' : 'Awaiting cloud confirmation')
  const recoveryHint = recovering && !busy
    ? (zh ? '部分云端内容尚未保存到本机' : 'Some cloud changes are not yet saved on this device.') : ''
  const noteHint = noteDraft === 'unprotected'
    ? (zh ? '笔记草稿可能尚未保存。请保留编辑页面并重试。' : 'Note draft may be unsaved. Keep the editor open and retry.')
    : notePending ? (zh ? '笔记草稿仅在本机。请在编辑页重试保存。' : 'Note draft on this device only. Retry saving in the editor.') : ''
  const diaryHint = diaryPending
    ? (zh ? '日记草稿还在本机，尚未上传。重新打开日记可重试。' : 'Diary draft on this device only. Reopen Diary to retry.') : ''
  const reason = authRequired ? (zh ? '登录已过期，请重新登录原账号继续同步' : 'Session expired. Sign in to the same account to resume sync.')
    : !loggedIn ? (zh ? '登录后才能上传' : 'Sign in to upload')
    : !enabled ? (zh ? '云同步已暂停' : 'Cloud sync paused')
    : !online ? (zh ? '离线，联网后自动重试' : 'Offline. Sync retries on reconnection.')
    : waiting ? syncRetryMessage(deadline, zh)
    : busy ? ''
    : recovering ? ''
    : safety?.conflictCount || safety?.state?.status === 'blocked' ? (zh ? '有同步冲突待核对' : 'Sync conflicts need review')
    : safety?.state?.status === 'error' ? (zh ? '同步失败，将自动重试' : 'Sync failed. Automatic retry scheduled.')
    : delayed ? (zh ? '上传仍未完成' : 'Upload is still pending') : ''
  const detail = zh
    ? '未上传的数据只在本机。请勿清除浏览器的网站数据；可先导出备份。'
    : 'Unsent data exists only on this device. Keep browser site data, or export a backup first.'
  const syncing = !problem && canSync && busy
  const tone = problem ? 'warning' : !online || !enabled || !loggedIn ? 'paused' : confirmed ? 'confirmed' : syncing ? 'syncing' : 'waiting'
  const Icon = problem ? TriangleAlert : !online ? CloudOff : !enabled ? Pause : confirmed ? CloudCheck : syncing ? LoaderCircle : Cloud
  const title = waiting && !failed && !recovering && !safety?.conflictCount ? (zh ? '等待同步' : 'Waiting to sync')
    : problem ? (zh ? '同步需要留意' : 'Sync needs attention')
    : !online ? (zh ? '当前离线' : 'You’re offline')
    : !loggedIn ? (zh ? '尚未登录' : 'Not signed in')
    : !enabled ? (zh ? '同步已暂停' : 'Sync paused')
    : syncing ? (zh ? '正在同步' : 'Syncing') : label
  const summary = [title, title !== label ? label : '', reason, recoveryHint, noteHint, diaryHint].filter(Boolean).join(' · ')
  const retry = async () => {
    if (busy || !canSync || waiting) return
    // Keep the focused action in place as a draft warning clears. Radix
    // unmounts the details and releases the reserved height on close.
    const details = detailsRef.current
    if (details) details.style.minHeight = `${details.offsetHeight}px`
    setRetrying(true)
    setRetryFailed(false)
    try { await syncNow() } catch { setRetryFailed(true) } finally { setRetrying(false) }
  }
  const panel = (
    <Popover open={open} onOpenChange={setOpen}>
      <span className="sidebar-sync" data-tone={tone}>
        <span className="sr-only" data-testid="sync-safety-status" role={problem ? 'alert' : 'status'}>{summary}</span>
        <PopoverTrigger asChild>
          <button ref={syncTrigger} type="button" className="sidebar-sync__trigger" data-testid="sync-status-trigger"
            aria-label={summary} title={summary}>
            <Icon className={syncing ? 'sidebar-sync__spinner' : ''} size={17} strokeWidth={1.7} aria-hidden="true" />
            {(pending > 0 || problem) && <span className="sidebar-sync__dot" aria-hidden="true" />}
          </button>
        </PopoverTrigger>
      </span>
      <PopoverContent className="sidebar-sync__popover" side={compact ? 'bottom' : 'right'} align={compact ? 'end' : 'start'} sideOffset={12}
        collisionPadding={12} aria-labelledby={headingId}
        onOpenAutoFocus={event => {
          if (!waiting || !settingsLink.current) return
          event.preventDefault()
          settingsLink.current.focus({ preventScroll: true })
        }}>
        <div className="sidebar-sync__heading" data-tone={tone}>
          <span key={tone} className="sidebar-sync__seal fg-reveal"><Icon size={20} strokeWidth={1.7} aria-hidden="true" /></span>
          <div><h2 id={headingId}>{title}</h2><p>{zh ? '同步与备份' : 'Sync & backup'}</p></div>
        </div>
        <div ref={detailsRef} className="sidebar-sync__details">
          {title !== label && <p>{label}</p>}
          {reason && <p>{reason}</p>}
          {recoveryHint && <p>{recoveryHint}</p>}
          {noteHint && <p className="sidebar-sync__warning fg-reveal">{noteHint}</p>}
          {diaryHint && <p className="sidebar-sync__warning">{diaryHint}</p>}
          {!!safety?.conflictCount && <p>{zh ? `待核对的冲突 · ${safety.conflictCount} 项` : `Conflicts to review · ${safety.conflictCount}`}</p>}
          {retryFailed && <p role="alert">{zh ? '暂时无法同步，请稍后重试。' : 'Could not sync. Please try again shortly.'}</p>}
          {confirmed && <p>{zh ? '最近确认' : 'Last confirmed'} · {new Date(safety.state!.lastCloudConfirmedAt!).toLocaleString(zh ? 'zh-CN' : 'en-US')}</p>}
          {!problem && !confirmed && !reason && !noteDraft && !busy && <p>{zh ? '本地修改会在后台自动上传。' : 'Local changes upload automatically in the background.'}</p>}
          {problem && (pending > 0 || failed) && <p className="sidebar-sync__warning">{detail}</p>}
        </div>
        <div className="sidebar-sync__actions">
          {canSync && !waiting && <Button size="sm" variant="ghost" aria-busy={busy} aria-disabled={busy}
            onClick={() => void retry()}><RefreshCw size={14} aria-hidden="true" />{busy ? (zh ? '正在同步' : 'Syncing') : recovering ? (zh ? '重试同步' : 'Retry sync') : problem ? (zh ? '重试上传' : 'Retry upload') : (zh ? '立即同步' : 'Sync now')}</Button>}
          {authRequired && <Button size="sm" variant="ghost" onClick={() => { setOpen(false); setShowLogin(true) }}>
            {zh ? '重新登录' : 'Sign in again'}
          </Button>}
          <Link ref={settingsLink} to="/workspace/settings?section=data" onClick={() => setOpen(false)}>
            {zh ? '同步与备份' : 'Sync & backup'}<ArrowUpRight size={14} aria-hidden="true" />
          </Link>
        </div>
      </PopoverContent>
    </Popover>
  )
  return (
    <>
      {panel}
      {showLogin && <LoginModal reason="expired" returnFocusRef={syncTrigger} onClose={() => setShowLogin(false)} />}
    </>
  )
}
