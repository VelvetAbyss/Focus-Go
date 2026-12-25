import { useId, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { db } from '../../data/db'
import { markSyncConflictReviewed, restoreNoteConflictAsCopy, type SyncConflictRecord } from '../../data/sync/conflicts'
import {
  diaryConflictDate, diaryConflictPreview, diaryRecoverySide, isDiaryAccount, restoreDiaryConflictAsCopy,
} from '../../data/sync/diaryConflict'
import { appIntlLocale } from '../../shared/i18n/format'
import { useI18n } from '../../shared/i18n/useI18n'
import { useToast } from '../../shared/ui/toast/toast'
import { getAuth } from '../../store/auth'
import { buildDiaryEntryRoute, buildNoteDetailRoute } from './routes'

const conflictPreview = (document: Record<string, unknown>, entityType: string) => {
  if (entityType === 'notes') {
    const title = typeof document.title === 'string' ? document.title : ''
    const body = typeof document.contentMd === 'string' ? document.contentMd : ''
    return [title, body].filter(Boolean).join('\n\n') || JSON.stringify(document, null, 2)
  }
  if (entityType === 'tasks') {
    const fields = ['title', 'description', 'status', 'priority', 'dueDate', 'taskNoteContentMd']
    return fields.filter((field) => document[field] != null && document[field] !== '')
      .map((field) => `${field}: ${String(document[field])}`).join('\n') || JSON.stringify(document, null, 2)
  }
  return JSON.stringify(document, null, 2)
}

const actionClass = 'w-full sm:w-auto h-auto min-h-9 max-w-full whitespace-normal py-2 aria-disabled:opacity-60'

export default function SyncConflictCard({ item, onChange }: {
  item: SyncConflictRecord
  onChange: (updated: SyncConflictRecord) => void
}) {
  const { t } = useI18n()
  const toast = useToast()
  const navigate = useNavigate()
  const headingId = useId()
  const summaryRef = useRef<HTMLElement>(null)
  const [pending, setPending] = useState<'copy' | 'review' | null>(null)
  const busy = pending !== null
  const [savedCopy, setSavedCopy] = useState<string>()
  const [missingCopy, setMissingCopy] = useState<string>()
  const { accountId, entityType, localDocument, remoteDocument, restoredEntityId } = item
  const diary = entityType === 'diaryEntries'
  const side = diaryRecoverySide(item)
  const date = diary ? diaryConflictDate(localDocument) ?? diaryConflictDate(remoteDocument) : null
  const current = () => diary ? isDiaryAccount(accountId) : accountId === getAuth()?.user?.id
  const canOpen = (diary || entityType === 'notes') && restoredEntityId && restoredEntityId !== missingCopy
  const canSave = side || (entityType === 'notes' && localDocument._deleted !== true)
  const name = entityType === 'tasks' ? t('nav.tasks') : entityType === 'notes' ? t('nav.note') : entityType
  const heading = diary
    ? [t('nav.diary'), date?.dateKey, date && new Date(date.entryAt).toLocaleTimeString(appIntlLocale(), { hour: '2-digit', minute: '2-digit' })].filter(Boolean).join(' · ')
    : name + ' · ' + String(localDocument.title || remoteDocument.title || item.entityId)

  const downloadSyncConflict = () => {
    if (!current()) return
    const file = new Blob([JSON.stringify(item, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(file)
    const link = document.createElement('a')
    link.href = url
    link.download = `focusgo-conflict-${item.id}.json`
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000)
  }

  const deletionLabel = (entityType: string, document: Record<string, unknown>) => {
    if (document._deleted === true) {
      return entityType === 'notes' || diary ? t('settings.data.sync.conflicts.permanent') : t('notes.trash.deleted')
    }
    return (entityType === 'notes' || diary) && (document.deletedAt || document.expiredAt) ? t('settings.data.sync.conflicts.trashed') : ''
  }

  const conflictDetails = (document: Record<string, unknown>, peer: Record<string, unknown>) => {
    const lines: string[] = []
    if (document.pinned && !peer.pinned) lines.push(t('tasks.drawer.pinned'))
    if (Array.isArray(document.tags) && document.tags.length && JSON.stringify(document.tags) !== JSON.stringify(peer.tags)) {
      lines.push(t('modules.note.tagTitle') + ' · ' + document.tags.join(', '))
    }
    for (const [field, label] of [
      ['reminderAt', 'tasks.drawer.reminder'],
      ['reminderFiredAt', 'settings.data.sync.conflicts.reminded'],
      ['reminderSnoozedUntil', 'tasks.reminder.snooze'],
    ] as const) {
      const value = document[field]
      if (typeof value === 'number' && value !== peer[field]) lines.push(t(label) + ' · ' + new Date(value).toLocaleString(appIntlLocale()))
    }
    return lines.join('\n')
  }

  const preview = (doc: Record<string, unknown>, peer: Record<string, unknown>) => {
    const body = diary ? diaryConflictPreview(doc, t('settings.data.sync.conflicts.image')) : conflictPreview(doc, entityType)
    const content = [conflictDetails(doc, peer), body].filter(Boolean).join('\n')
    if (!content) return t('settings.data.sync.conflicts.empty')
    if (content.length <= 6000) return content
    return [content.slice(0, 3000), '… ' + t('settings.data.sync.conflicts.shortened') + ' …', content.slice(-3000)].join('\n')
  }

  const openCopy = async () => {
    if (!restoredEntityId || !current()) return
    const copy = diary
      ? await db.diaryEntries.get(restoredEntityId).catch(() => undefined)
      : await db.notes.get(restoredEntityId).catch(() => undefined)
    if (!current()) return
    if (!copy || copy.deletedAt || ('expiredAt' in copy && copy.expiredAt)) {
      if (diary) setMissingCopy(restoredEntityId)
      toast.push({ variant: 'info', message: t(diary ? 'settings.data.sync.conflicts.diaryMissing' : 'settings.data.sync.conflicts.unavailable') })
      return
    }
    navigate(diary ? buildDiaryEntryRoute(copy.id) : buildNoteDetailRoute(copy.id))
  }

  const resolve = async (saveCopy: boolean) => {
    if (!current() || busy) return
    setPending(saveCopy ? 'copy' : 'review')
    try {
      if (!saveCopy) {
        if (await markSyncConflictReviewed(accountId, item.id) && current()) onChange({ ...item, resolvedAt: Date.now() })
        return
      }
      const copyId = side
        ? await restoreDiaryConflictAsCopy(accountId, item.id, side)
        : await restoreNoteConflictAsCopy(accountId, item.id, t('notes.trash.untitled'), t('settings.data.sync.conflicts.copySuffix'))
      if (!current()) return
      setMissingCopy(undefined)
      onChange({ ...item, restoredEntityId: copyId, resolvedAt: Date.now() })
      if (diary) setSavedCopy(copyId)
      else toast.push({ variant: 'success', message: t('settings.data.sync.conflicts.restored') })
    } catch (error) {
      console.error('[sync] conflict recovery failed', error)
      if (current()) toast.push({ variant: 'error', message: t('settings.data.sync.conflicts.restoreFailed') })
    } finally {
      setPending(null)
    }
  }

  const versions = [
    ['local', localDocument, 'settings.data.sync.conflicts.local'],
    ['remote', remoteDocument, 'settings.data.sync.conflicts.remote'],
  ] as const
  const saveLabel = side === 'local' ? t('settings.data.sync.conflicts.restoreDiary')
    : side === 'remote' ? t('settings.data.sync.conflicts.restoreCloudDiary') : t('settings.data.sync.conflicts.restoreCopy')

  return (
    <div role="group" aria-labelledby={headingId} data-testid={`sync-conflict-${item.id}`} className="min-w-0 rounded-xl border border-border p-3 text-sm [overflow-wrap:anywhere] sm:p-4">
      <div id={headingId} className="font-medium">{heading}</div>
      <div className="mt-1 text-xs text-muted-foreground">
        {new Date(item.createdAt).toLocaleString(appIntlLocale())} · {item.resolvedAt
          ? t('settings.data.sync.conflicts.reviewed') : t('settings.data.sync.conflicts.pending')}
      </div>
      {versions.map(([key, doc, label]) => {
        const state = deletionLabel(entityType, doc)
        return state && <p key={key} className="mt-1 text-xs font-medium text-tone-urgent">{t(label)} · {state}</p>
      })}
      <details className="my-3 border-y border-border/70 py-2">
        <summary ref={summaryRef} className="cursor-pointer rounded-sm py-1 text-sm font-medium">{t('settings.data.sync.conflicts.compare')}</summary>
        <div className="mt-2 grid grid-cols-1 gap-3 lg:grid-cols-2">
          {versions.map(([key, doc, label]) => (
            <section key={key} className="min-w-0 border-border/70 last:border-t last:pt-3 lg:last:border-l lg:last:border-t-0 lg:last:pl-3 lg:last:pt-0" aria-label={t(label)}>
              <h4 className="mb-1 text-sm font-semibold">{t(label)}</h4>
              <pre className="max-h-64 overflow-auto whitespace-pre-wrap font-sans text-sm leading-relaxed [overflow-wrap:anywhere]"
                tabIndex={0} aria-label={t(label)} data-testid={`conflict-${key}-preview`}>
                {preview(doc, key === 'local' ? remoteDocument : localDocument)}
              </pre>
            </section>
          ))}
        </div>
        <p className="mt-3 text-xs text-muted-foreground">{t('settings.data.sync.conflicts.previewHint')}</p>
      </details>
      <div className="flex flex-wrap gap-2">
        <Button className={actionClass} variant="outline" size="sm" onClick={downloadSyncConflict}>
          {t('settings.data.sync.conflicts.download')}
        </Button>
        {canOpen || canSave ? (
          <Button className={actionClass} variant="outline" size="sm" aria-busy={pending === 'copy'} aria-disabled={busy}
            onClick={() => { if (!busy) void (canOpen ? openCopy() : resolve(true)) }}>
            {canOpen ? t(diary ? 'settings.data.sync.conflicts.openDiary' : 'settings.data.sync.conflicts.openCopy') : saveLabel}
          </Button>
        ) : null}
        {!item.resolvedAt ? (
          <Button className={actionClass} variant="outline" size="sm" aria-busy={pending === 'review'} disabled={busy} onClick={(event) => {
            if (!event.detail) summaryRef.current?.focus()
            void resolve(false)
          }}>
            {t('settings.data.sync.conflicts.review')}
          </Button>
        ) : null}
      </div>
      {diary && <div role="status" className="mt-2 text-xs text-muted-foreground empty:hidden">
        {canOpen && savedCopy === restoredEntityId ? t('settings.data.sync.conflicts.diarySaved') : ''}
      </div>}
    </div>
  )
}
