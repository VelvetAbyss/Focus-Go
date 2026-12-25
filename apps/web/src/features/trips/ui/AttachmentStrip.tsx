import { useEffect, useRef, useState } from 'react'
import { FileText, Paperclip, Trash2, X } from 'lucide-react'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '../../../components/ui/dialog'
import { useLifeI18n } from '../../life/lifeI18n'
import type { TripAttachmentMeta } from '../../../data/models/types'
import { tripAttachmentsRepo } from '../tripAttachmentsRepo'
import { ink, muted, subtleBorder, tx } from './tokens'

type AttachmentStripProps = {
  tripId: string
  attachmentIds: string[]
  onChange: (next: string[]) => void
  label?: string
}

type Preview = { meta: TripAttachmentMeta; url: string }

const ACCEPT = 'image/*,application/pdf'

const formatSize = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export const AttachmentStrip = ({ tripId, attachmentIds, onChange, label }: AttachmentStripProps) => {
  const ids = attachmentIds ?? []
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [previews, setPreviews] = useState<Preview[]>([])
  const [busy, setBusy] = useState(false)
  const { t } = useLifeI18n()
  const idsKey = ids.join(',')

  useEffect(() => {
    let cancelled = false
    const urls: string[] = []
    void (async () => {
      const metas = await tripAttachmentsRepo.listByIds(ids)
      if (cancelled) return
      const built: Preview[] = []
      for (const meta of metas) {
        const blob = await tripAttachmentsRepo.getBlob(meta.id)
        if (!blob) continue
        const url = URL.createObjectURL(blob)
        urls.push(url)
        built.push({ meta, url })
      }
      if (cancelled) {
        urls.forEach((url) => URL.revokeObjectURL(url))
        return
      }
      setPreviews(built)
    })()
    return () => {
      cancelled = true
      urls.forEach((url) => URL.revokeObjectURL(url))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey, tripId])

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return
    setBusy(true)
    try {
      const added: string[] = []
      for (const file of Array.from(fileList)) {
        const meta = await tripAttachmentsRepo.add(tripId, file)
        added.push(meta.id)
      }
      if (added.length > 0) onChange([...ids, ...added])
    } catch (error) {
      console.error('[trips] attachment upload failed', error)
      if (typeof window !== 'undefined') window.alert(error instanceof Error ? error.message : 'Upload failed')
    } finally {
      setBusy(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const removeAttachment = async (id: string) => {
    await tripAttachmentsRepo.remove(id)
    onChange(ids.filter((existing) => existing !== id))
  }

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
      <input
        ref={fileInputRef}
        type="file"
        accept={ACCEPT}
        multiple
        style={{ display: 'none' }}
        onChange={(event) => void handleFiles(event.target.files)}
      />
      <button
        type="button"
        onClick={() => fileInputRef.current?.click()}
        disabled={busy}
        className="fg-action"
        aria-busy={busy}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          borderRadius: 999,
          border: `1px dashed ${subtleBorder}`,
          background: 'transparent',
          padding: '6px 12px',
          cursor: busy ? 'progress' : 'pointer',
          opacity: busy ? 0.6 : 1,
          ...tx(12, 500, muted),
        }}
      >
        <Paperclip size={13} />
        {label ?? t('life.trips.attachment.add')}
      </button>
      <span role="status" className="sr-only">{busy ? t('life.trips.attachment.uploading') : ''}</span>

      {previews.map((preview) => (
        <div
          key={preview.meta.id}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            borderRadius: 10,
            border: `1px solid ${subtleBorder}`,
            background: 'var(--bg-elevated)',
            padding: preview.meta.kind === 'image' ? 0 : '6px 8px',
            maxWidth: '100%',
            overflow: 'hidden',
          }}
        >
          <Dialog>
            <DialogTrigger asChild>
              <button
                type="button"
                title={preview.meta.name}
                className="trip-attachment-open"
                style={tx(12, 500, ink)}
              >
                {preview.meta.kind === 'image' ? (
                  <img src={preview.url} alt={preview.meta.name} width={48} height={48} />
                ) : (
                  <>
                    <FileText size={14} />
                    <span>{preview.meta.name}</span>
                    <span style={tx(10, 400, muted)}>{formatSize(preview.meta.size)}</span>
                  </>
                )}
              </button>
            </DialogTrigger>
            <DialogContent
              className="trip-attachment-preview"
              closeLabel={t('life.trips.attachment.close')}
              aria-describedby={undefined}
            >
              <DialogTitle title={preview.meta.name}>{preview.meta.name}</DialogTitle>
              {preview.meta.kind === 'image' ? (
                <img src={preview.url} alt={preview.meta.name} />
              ) : preview.meta.kind === 'pdf' && navigator.pdfViewerEnabled === false ? (
                <div className="trip-attachment-fallback">
                  <p style={tx(13, 400, muted)}>{t('life.trips.attachment.noPreview')}</p>
                  <a href={preview.url} download={preview.meta.name}>{t('life.trips.attachment.download')}</a>
                </div>
              ) : (
                <embed src={preview.url} type={preview.meta.mime} title={preview.meta.name} />
              )}
            </DialogContent>
          </Dialog>
          <button
            type="button"
            onClick={() => void removeAttachment(preview.meta.id)}
            title={t('life.trips.attachment.remove')}
            aria-label={t('life.trips.attachment.remove') + ' · ' + preview.meta.name}
            style={{
              flexShrink: 0,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 36,
              height: 40,
              borderRadius: 999,
              border: 'none',
              background: 'transparent',
              color: muted,
              cursor: 'pointer',
            }}
          >
            {preview.meta.kind === 'image' ? <X size={15} /> : <Trash2 size={15} />}
          </button>
        </div>
      ))}
    </div>
  )
}
