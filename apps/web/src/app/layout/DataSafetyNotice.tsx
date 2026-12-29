import { useId, useLayoutEffect, useRef, useState, type Ref } from 'react'
import { Check } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useI18n } from '../../shared/i18n/useI18n'
import { syncRetryMessage } from '../../data/sync/rateLimit'
import { useSyncActions } from '../../data/sync/service'
import { downloadDeviceBackup } from './downloadDeviceBackup'

type NoticeProps = {
  onClose: () => void
  exportRef?: Ref<HTMLButtonElement>
  reset?: 'paused' | 'interrupted'
}

export default function DataSafetyNotice({ onClose, exportRef, reset }: NoticeProps) {
  const { language } = useI18n()
  const { syncNow, retryAt = 0 } = useSyncActions()
  const [busy, setBusy] = useState<'export' | 'sync' | null>(null)
  const [result, setResult] = useState<'success' | 'failed' | 'review' | null>(null)
  const feedback = useRef<HTMLDivElement>(null)
  const heading = useId()
  const zh = language === 'zh'
  const waiting = retryAt > 0
  const message = result === 'success'
    ? (zh ? '已发起备份下载，请确认文件已保存。本机数据仍保留。' : 'Backup download started. Verify the saved file. Device data is retained.')
    : result === 'failed'
      ? (zh ? '备份未完成，本机数据已保留。请重试。' : 'Backup failed. Device data is retained. Please retry.')
      : (zh ? '请核对同步状态后重试原操作。' : 'Review sync status before retrying the action.')

  useLayoutEffect(() => {
    if (result && feedback.current?.contains(document.activeElement)) {
      feedback.current.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  }, [result])

  return <section aria-labelledby={heading} data-testid="data-safety-notice"
    className={reset ? 'fg-reveal text-sm' : `fg-reveal rounded-xl border border-border bg-muted/40 p-3 text-sm${exportRef ? ' mx-3 mt-2' : ''}`}>
    <p id={heading} role="alert" className="font-semibold text-[var(--tone-warn)]">{zh ? '操作已暂停，本机数据已保留' : 'Action paused. Device data retained.'}</p>
    <p className="my-2">{reset === 'interrupted'
      ? (zh ? '云端数据可能已清除。请先备份本机数据，再核对同步状态。' : 'Cloud data may have been deleted. Back up this device, then review sync status.')
      : (zh ? '部分数据还未确认同步。可先导出备份或重试同步。请保留浏览器的网站数据。' : 'Some changes are unconfirmed. Export a backup or retry sync. Keep browser site data.')}</p>
    {waiting && <p role="status" className="my-2">{syncRetryMessage(retryAt, zh)}</p>}
    <div ref={feedback} className="scroll-mt-16 scroll-mb-3">
      {result && <p role={result === 'failed' ? 'alert' : 'status'} className="fg-reveal my-2 flex items-start gap-1.5">
        {result === 'success' && <Check size={16} aria-hidden className="fg-check mt-0.5 shrink-0 text-primary" />}
        {message}
      </p>}
      <div className="flex flex-wrap gap-2 [&>button]:h-auto [&>button]:min-h-9 [&>button]:whitespace-normal">
        <Button ref={exportRef} size="sm" aria-busy={busy === 'export'} aria-disabled={busy === 'export'} disabled={busy === 'sync'}
          onClick={async event => {
            if (busy) return
            setResult(null)
            setBusy('export')
            setResult(await downloadDeviceBackup(event.currentTarget))
            setBusy(null)
          }}>{zh ? '导出本机备份' : 'Export device backup'}</Button>
        <Button size="sm" variant="outline" aria-busy={busy === 'sync'} aria-disabled={busy === 'sync'}
          disabled={busy === 'export' || (waiting && busy !== 'sync')}
          onClick={async () => {
            if (busy || waiting) return
            setResult(null)
            setBusy('sync')
            // syncNow may resolve with a paused queue. Only the sync status can confirm success.
            await syncNow().catch(() => {})
            setBusy(null)
            setResult('review')
          }}>{zh ? '重试同步' : 'Retry sync'}</Button>
        <Button size="sm" variant="ghost" onClick={onClose}>{zh ? '保留并返回' : 'Keep data & return'}</Button>
      </div>
    </div>
  </section>
}
