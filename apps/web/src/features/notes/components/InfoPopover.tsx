import { Clock, FileText, Image, Paperclip, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { cn } from '@/lib/utils'
import type { NoteItem } from '../../../data/models/types'
import { countCharactersInMarkdown, countCharactersNoSpacesInMarkdown, countWordsInMarkdown } from '../model/noteStats'
import { useI18n } from '../../../shared/i18n/useI18n'
import { useNotePanelBounds } from './useNotePanelBounds'

type InfoTab = 'stats' | 'toc' | 'backlinks'

type Props = {
  open: boolean
  note: NoteItem | null
  onClose: () => void
  onNavigateToHeading: (headingId: string, headingText: string, index: number) => void
  onNavigateToNote: (id: string) => void
}

export default function InfoPopover({ open, note, onClose, onNavigateToHeading, onNavigateToNote }: Props) {
  const { t, language } = useI18n()
  const [tab, setTab] = useState<InfoTab>('stats')
  const [rendered, setRendered] = useState(open)
  const [visible, setVisible] = useState(open)
  const panelRef = useNotePanelBounds(rendered && open, 'info')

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

  if (!rendered || !note) return null

  const displayDate = (time: number) => {
    const date = new Date(time)
    const locale = language === 'zh' ? 'zh-CN' : 'en-US'
    const full = date.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })
    const short = date.toDateString() === new Date().toDateString() ? date.toLocaleTimeString(locale, { timeStyle: 'short' }) : full
    return <time className="note-info-time" dateTime={date.toISOString()} title={full} aria-label={full} tabIndex={0}>
      <span>{short}</span><span>{full}</span>
    </time>
  }
  const words = countWordsInMarkdown(note.contentMd)
  const paragraphs = note.contentMd.split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean)
  const imageCount = (note.contentMd.match(/!\[[^\]]*\]\([^)]+\)/g) ?? []).length
  const fileCount = (note.contentMd.match(/\battachment:\b/gi) ?? []).length
  const characterCount = countCharactersInMarkdown(note.contentMd)
  const charsNoSpaces = countCharactersNoSpacesInMarkdown(note.contentMd)

  return (
    <div ref={panelRef} data-note-floating-panel="info" data-state={visible ? 'open' : 'closed'} className="note-page__panel">
      <div className="flex items-center justify-between px-4 pb-2 pt-3">
        <h3 className="text-ui font-semibold">{t('notes.info')}</h3>
        <button type="button" onClick={onClose} aria-label={t('common.close')} className="rounded p-1 transition-colors hover:bg-accent">
          <X size={14} />
        </button>
      </div>
      <div className="flex gap-0.5 border-b border-border px-4">
        {([
          { id: 'stats', label: t('notes.infoPanel.statistics') },
          { id: 'toc', label: t('notes.infoPanel.contents') },
          { id: 'backlinks', label: t('notes.infoPanel.backlinks') },
        ] as const).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={cn(
              'border-b-2 px-2.5 py-2 text-meta font-medium transition-colors',
              tab === item.id ? 'border-foreground text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="note-page__panel-scroll max-h-[300px] px-4 py-3">
        {tab === 'stats' ? (
          <div className="note-info-stats">
            <h4>{language === 'zh' ? '篇幅' : 'Length'}</h4>
            <StatRow label={t('notes.infoPanel.words')} value={words.toLocaleString()} />
            <StatRow label={t('notes.infoPanel.characters')} value={characterCount.toLocaleString()} />
            <StatRow label={t('notes.infoPanel.charactersNoSpaces')} value={charsNoSpaces.toLocaleString()} />
            <StatRow label={t('notes.infoPanel.paragraphs')} value={paragraphs.length.toString()} />
            <StatRow label={t('notes.infoPanel.readTime')} value={`${Math.max(1, Math.ceil(words / 200))} ${language === 'zh' ? '分钟' : 'min'}`} />
            <h4>{language === 'zh' ? '附件' : 'Attachments'}</h4>
            <StatRow label={t('notes.infoPanel.images')} value={imageCount.toString()} icon={Image} />
            <StatRow label={t('notes.infoPanel.files')} value={fileCount.toString()} icon={Paperclip} />
            <h4>{language === 'zh' ? '时间' : 'Dates'}</h4>
            <StatRow label={t('notes.infoPanel.modified')} value={displayDate(note.updatedAt)} icon={Clock} />
            <StatRow label={t('notes.infoPanel.created')} value={displayDate(note.createdAt)} />
          </div>
        ) : null}

        {tab === 'toc' ? (
          note.headings.length === 0 ? (
            <p className="py-4 text-center text-label text-muted-foreground">{t('notes.infoPanel.noHeadings')}</p>
          ) : (
            <div className="space-y-0.5">
              {note.headings.map((heading, index) => (
                <button
                  key={`${heading.id}-${index}`}
                  type="button"
                  onClick={() => onNavigateToHeading(heading.id, heading.text, index)}
                  className="w-full truncate rounded-md px-2 py-1.5 text-left text-label transition-colors hover:bg-accent"
                  style={{ paddingLeft: `${8 + (heading.level - 1) * 12}px`, fontWeight: heading.level === 1 ? 500 : 400 }}
                >
                  {heading.text}
                </button>
              ))}
            </div>
          )
        ) : null}

        {tab === 'backlinks' ? (
          note.backlinks.length === 0 ? (
            <p className="py-4 text-center text-label text-muted-foreground">{t('notes.infoPanel.noBacklinks')}</p>
          ) : (
            <div className="space-y-0.5">
              {note.backlinks.map((backlink) => (
                <button
                  key={backlink.noteId}
                  type="button"
                  onClick={() => onNavigateToNote(backlink.noteId)}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-label transition-colors hover:bg-accent"
                >
                  <FileText size={13} className="shrink-0 text-muted-foreground" />
                  <span className="truncate">{backlink.noteTitle}</span>
                </button>
              ))}
            </div>
          )
        ) : null}
      </div>
    </div>
  )
}

function StatRow({ label, value, icon: Icon }: { label: string; value: React.ReactNode; icon?: React.ElementType }) {
  return (
    <div className="flex items-center justify-between">
      <span className="flex items-center gap-1.5 text-label text-muted-foreground">
        {Icon ? <Icon size={12} /> : null}
        {label}
      </span>
      <span className="text-label text-foreground">{value}</span>
    </div>
  )
}
