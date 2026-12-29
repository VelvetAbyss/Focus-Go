import { useLayoutEffect, useRef, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { LOCAL_ACCOUNT_OWNER_KEY } from '../../config/accountOwnership'
import { requestCrossTabDbReset } from '../../data/db'
import { clearLocalUserData, recoverAfterInterruptedReset } from '../../data/sync/repository'
import { prepareLocalDataRemoval } from '../../data/sync/safety'
import { useSyncActions } from '../../data/sync/service'
import { ResetAccountChangedError, wipeServerData } from '../../data/sync/wipeServerData'
import { pauseSymbolicSyncForReset, resumeSymbolicSyncAfterResetFailure } from '../../features/symbolic/sync'
import { useI18n } from '../../shared/i18n/useI18n'
import { getAuth } from '../../store/auth'
import DataSafetyNotice from '../layout/DataSafetyNotice'

type ResetDataProps = {
  accountId?: string
  busy: boolean
  disabled: boolean
  onBusyChange: (busy: boolean) => void
}

export default function ResetDataControl({ accountId, busy, disabled, onBusyChange }: ResetDataProps) {
  const { t } = useI18n()
  const { syncNow } = useSyncActions()
  const [open, setOpen] = useState(false)
  const [result, setResult] = useState<'paused' | 'interrupted' | 'changed' | 'checkCloud' | 'incomplete' | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const feedback = useRef<HTMLDivElement>(null)
  const exportButton = useRef<HTMLButtonElement>(null)

  const returning = useRef(false)
  useLayoutEffect(() => {
    if (!result && returning.current) {
      returning.current = false
      trigger.current?.focus()
    }
  }, [result])

  const reset = async () => {
    if (busy || disabled) return
    let paused = false
    let wipeAttempted = false
    let cleared = false
    // The dialog belongs to one account. The in-memory session may outlive
    // a change of ownership in another tab, even during a local transaction.
    const current = () => {
      try {
        const user = getAuth()?.user
        return (accountId ? user?.id === accountId : !user) &&
          localStorage.getItem(LOCAL_ACCOUNT_OWNER_KEY) === (accountId ?? null)
      } catch { return false }
    }
    const assertCurrent = () => {
      if (!current()) throw new Error('reset_owner_changed')
    }
    onBusyChange(true)
    try {
      assertCurrent()
      await prepareLocalDataRemoval(true)
      if (!trigger.current) return
      assertCurrent()
      paused = true
      pauseSymbolicSyncForReset()
      if (accountId) {
        wipeAttempted = true
        await wipeServerData(accountId)
        assertCurrent()
      }
      await clearLocalUserData(true, { assertCurrent, onCleared: () => { cleared = true } })
      requestCrossTabDbReset()
      localStorage.clear()
      sessionStorage.clear()
      window.location.reload()
    } catch (error) {
      const rejected = error instanceof ResetAccountChangedError
      if (wipeAttempted && !cleared && !rejected && current()) {
        // The server may have committed the wipe even if its reply was lost.
        try {
          await recoverAfterInterruptedReset(assertCurrent)
          if (current()) void syncNow()
        } catch { /* Keep the device copy available for export. */ }
      }
      if (paused) {
        try { resumeSymbolicSyncAfterResetFailure() } catch { /* Browser storage may be unavailable. */ }
      }
      if (cleared) setResult('incomplete')
      else if (rejected) setResult('changed')
      else if (!current()) setResult(wipeAttempted ? 'checkCloud' : 'changed')
      else setResult(wipeAttempted ? 'interrupted' : 'paused')
      setOpen(false)
    } finally {
      onBusyChange(false)
    }
  }

  return <>
    {!result && <div className="flex items-start gap-3">
      <AlertTriangle aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
      <div>
        <h3 className="type-label text-foreground">{t('settings.data.danger.title')}</h3>
        <p className="text-sm text-muted-foreground">{t(accountId ? 'settings.data.danger.cloudDescription' : 'settings.data.danger.description')}</p>
      </div>
    </div>}
    <AlertDialog open={open} onOpenChange={next => {
      if (busy) return
      if (next) setResult(null)
      setOpen(next)
    }}>
      <AlertDialogTrigger asChild>
        <Button ref={trigger} variant="outline" disabled={busy || disabled}
          className={result ? 'hidden' : 'border-destructive/60 text-foreground hover:bg-destructive/5'}>
          {t('settings.data.reset')}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent className="restore-dialog"
        onCloseAutoFocus={event => {
          const panel = feedback.current
          if (!panel) return
          event.preventDefault()
          const target = exportButton.current ?? panel
          target.focus({ preventScroll: true })
          panel.scrollIntoView({ block: 'nearest' })
          target.scrollIntoView({ block: 'nearest' })
        }}>
        <AlertDialogHeader>
          <AlertDialogTitle>{t(accountId ? 'settings.data.resetDialog.cloudTitle' : 'settings.data.resetDialog.title')}</AlertDialogTitle>
        </AlertDialogHeader>
        <AlertDialogDescription className="min-h-0 overflow-y-auto">
          {t(accountId ? 'settings.data.resetDialog.cloudDescription' : 'settings.data.resetDialog.description')}
        </AlertDialogDescription>
        <AlertDialogFooter className="restore-dialog__actions">
          <AlertDialogCancel disabled={busy}>{t('settings.data.resetDialog.cancel')}</AlertDialogCancel>
          <AlertDialogAction className="fg-action reset-data-confirm bg-destructive text-destructive-foreground hover:bg-destructive"
            aria-busy={busy} aria-disabled={busy || disabled}
            onClick={event => {
              event.preventDefault()
              void reset()
            }}>
            {t('settings.data.resetDialog.confirm')}
          </AlertDialogAction>
          <span className="sr-only" role="status">{busy ? t('settings.data.resetting') : ''}</span>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    {result && <div ref={feedback} tabIndex={-1}>
      {result === 'paused' || result === 'interrupted'
        ? <DataSafetyNotice reset={result} exportRef={exportButton} onClose={() => {
            returning.current = true
            setResult(null)
          }} />
        : <p className="fg-reveal text-sm text-foreground" role="alert">
            {t(result === 'incomplete' ? 'settings.data.resetDialog.interrupted' : `settings.data.resetDialog.${result}`)}
          </p>}
    </div>}
  </>
}
