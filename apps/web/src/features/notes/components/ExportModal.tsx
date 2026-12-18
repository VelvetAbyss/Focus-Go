import { Code, Download, FileDown, FileText, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useI18n } from '../../../shared/i18n/useI18n'
import { useNotePanelBounds } from './useNotePanelBounds'

type Props = {
  open: boolean
  noteTitle: string
  onClose: () => void
  onExportMarkdown: () => void
  onExportPdf: () => void | Promise<void>
  isExportingPdf?: boolean
}

export default function ExportModal({ open, noteTitle, onClose, onExportMarkdown, onExportPdf, isExportingPdf = false }: Props) {
  const { t, language } = useI18n()
  const [rendered, setRendered] = useState(open)
  const [visible, setVisible] = useState(open)
  const panelRef = useNotePanelBounds(rendered && open, 'export')

  useEffect(() => {
    if (open) {
      setRendered(true)
      setVisible(true)
      return
    }
    setVisible(false)
    const timer = window.setTimeout(() => setRendered(false), 180)
    return () => window.clearTimeout(timer)
  }, [open])

  if (!rendered) return null

  const formats = [
    { id: 'markdown', label: t('notes.exportModal.markdown'), ext: '.md', desc: t('notes.exportModal.markdownDesc'), action: onExportMarkdown, icon: FileText, unavailable: false },
    { id: 'html', label: t('notes.exportModal.html'), ext: '.html', desc: t('notes.exportModal.htmlDesc'), action: onClose, icon: Code, unavailable: true },
    { id: 'pdf', label: t('notes.exportModal.pdf'), ext: '.pdf', desc: t('notes.exportModal.pdfDesc'), action: onExportPdf, icon: FileDown, unavailable: false },
  ] as const

  const handleFormatClick = async (format: (typeof formats)[number]) => {
    if (format.unavailable || isExportingPdf) return
    await format.action()
    onClose()
  }

  return (
    <div ref={panelRef} data-note-floating-panel="export" data-state={visible ? 'open' : 'closed'} className="note-page__panel">
      <div className="flex items-center justify-between px-4 pb-2 pt-3">
        <div>
          <h2 className="type-section-title">{t('notes.exportModal.title')}</h2>
          <p className="mt-0.5 max-w-[200px] truncate text-label text-muted-foreground">{noteTitle}</p>
        </div>
        <button type="button" onClick={onClose} aria-label={t('common.close')} className="rounded-lg p-1.5 transition-colors hover:bg-accent">
          <X size={16} />
        </button>
      </div>
      <div className="note-page__panel-scroll space-y-1.5 px-3 pb-4">
        {formats.map((format) => (
          <button
            key={format.id}
            type="button"
            disabled={format.unavailable || isExportingPdf}
            onClick={() => void handleFormatClick(format)}
            className="group flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left transition-colors enabled:hover:bg-accent disabled:cursor-not-allowed disabled:opacity-100"
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-accent transition-colors group-hover:bg-background">
              <format.icon size={16} className="text-muted-foreground" />
            </div>
            <div className="flex-1">
              <div className="text-ui font-medium text-foreground">{format.label} <small>{format.ext}</small></div>
              <div className="text-meta text-muted-foreground">{format.unavailable ? (language === 'zh' ? '当前版本暂不支持网页导出' : 'Web export is not supported in this version') : format.desc}</div>
            </div>
            {format.unavailable ? <span className="note-export-status">{language === 'zh' ? '暂不可用' : 'Unavailable'}</span> : <Download size={16} aria-hidden="true" />}
          </button>
        ))}
      </div>
    </div>
  )
}
