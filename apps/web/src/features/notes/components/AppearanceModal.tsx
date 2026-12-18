import { X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { NoteAppearanceSettings, NoteFontFamily, NotePaperBg } from '../../../data/models/types'
import { useI18n } from '../../../shared/i18n/useI18n'
import { useNotePanelBounds } from './useNotePanelBounds'

type Props = {
  open: boolean
  settings: NoteAppearanceSettings
  onClose: () => void
  onUpdate: (patch: Partial<NoteAppearanceSettings>) => void
}

const FONT_OPTIONS: Array<{ value: NoteFontFamily; labelKey: 'notes.appearancePanel.font.uiSans' | 'notes.appearancePanel.font.humanistSans' | 'notes.appearancePanel.font.cnSans' | 'notes.appearancePanel.font.serif' | 'notes.appearancePanel.font.cnSerif' | 'notes.appearancePanel.font.mono' }> = [
  { value: 'uiSans', labelKey: 'notes.appearancePanel.font.uiSans' },
  { value: 'humanistSans', labelKey: 'notes.appearancePanel.font.humanistSans' },
  { value: 'cnSans', labelKey: 'notes.appearancePanel.font.cnSans' },
  { value: 'serif', labelKey: 'notes.appearancePanel.font.serif' },
  { value: 'cnSerif', labelKey: 'notes.appearancePanel.font.cnSerif' },
  { value: 'mono', labelKey: 'notes.appearancePanel.font.mono' },
]

export default function AppearanceModal({ open, settings, onClose, onUpdate }: Props) {
  const { t } = useI18n()
  const [rendered, setRendered] = useState(open)
  const [visible, setVisible] = useState(open)
  const panelRef = useNotePanelBounds(rendered && open, 'appearance')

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

  return (
    <div ref={panelRef} data-note-floating-panel="appearance" data-state={visible ? 'open' : 'closed'} className="note-page__panel note-page__panel--wide">
      <div className="flex items-center justify-between px-4 pb-2 pt-3">
        <h2 className="type-section-title">{t('notes.appearance')}</h2>
        <button type="button" onClick={onClose} aria-label={t('common.close')} className="rounded-lg p-1.5 transition-colors hover:bg-accent">
          <X size={16} />
        </button>
      </div>
      <div className="note-page__panel-scroll space-y-5 px-4 pb-4">
        <div>
          <label className="mb-2 block text-label font-medium text-muted-foreground">{t('notes.appearancePanel.font')}</label>
          <div className="note-font-options">
            {FONT_OPTIONS.map((font) => (
              <button
                key={font.value}
                aria-label={t(font.labelKey)}
                aria-pressed={settings.font === font.value}
                type="button"
                onClick={() => onUpdate({ font: font.value })}
                className={`rounded-lg border px-2 py-2 text-meta transition-colors ${
                  settings.font === font.value ? 'border-foreground bg-accent' : 'border-border hover:border-foreground/30'
                }`}
              >
                <strong>{t(font.labelKey)}</strong>
                <span style={{ fontFamily: `var(--note-family-${font.value})` }}>晨光 · Dawn</span>
              </button>
            ))}
          </div>
        </div>
        <SliderSetting initial={16} label={t('notes.appearancePanel.fontSize')} value={settings.fontSize} min={12} max={20} step={1} display={`${settings.fontSize}px`} onChange={(value) => onUpdate({ fontSize: value })} />
        <SliderSetting initial={1.5} label={t('notes.appearancePanel.lineHeight')} value={settings.lineHeight} min={1.2} max={2.2} step={0.1} display={settings.lineHeight.toFixed(1)} onChange={(value) => onUpdate({ lineHeight: value })} />
        <SliderSetting
          initial={60} label={t('notes.appearancePanel.contentWidth')}
          value={settings.contentWidth}
          min={0}
          max={100}
          step={5}
          display={
            settings.contentWidth < 15
              ? t('notes.appearancePanel.width.full')
              : settings.contentWidth < 45
                ? t('notes.appearancePanel.width.wide')
                : settings.contentWidth < 75
                  ? t('notes.appearancePanel.width.medium')
                  : t('notes.appearancePanel.width.narrow')
          }
          onChange={(value) => onUpdate({ contentWidth: value })}
        />
        <SliderSetting
          initial={100} label={t('notes.appearancePanel.zoom')}
          value={settings.zoom ?? 100}
          min={70}
          max={150}
          step={5}
          display={`${settings.zoom ?? 100}%`}
          onChange={(value) => onUpdate({ zoom: value })}
        />
        <BgSetting
          label={t('notes.appearancePanel.background')}
          value={settings.paperBg ?? 'beige'}
          onChange={(value) => onUpdate({ paperBg: value })}
        />
      </div>
    </div>
  )
}

const BG_OPTIONS: Array<{ value: NotePaperBg; swatch: string; labelKey: 'notes.appearancePanel.bg.beige' | 'notes.appearancePanel.bg.white' }> = [
  { value: 'beige', swatch: 'var(--bg-elevated)', labelKey: 'notes.appearancePanel.bg.beige' },
  { value: 'white', swatch: 'var(--bg-elevated)', labelKey: 'notes.appearancePanel.bg.white' },
]

function BgSetting({ label, value, onChange }: { label: string; value: NotePaperBg; onChange: (value: NotePaperBg) => void }) {
  const { t } = useI18n()
  return (
    <div>
      <label className="mb-2 block text-label font-medium text-muted-foreground">{label}</label>
      <div className="flex gap-2">
        {BG_OPTIONS.map((opt) => (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={`flex items-center gap-2 flex-1 rounded-lg border px-3 py-2 text-meta transition-colors ${
              value === opt.value ? 'border-foreground bg-accent' : 'border-border hover:border-foreground/30'
            }`}
          >
            <span
              className="inline-block h-4 w-4 shrink-0 rounded-sm border border-border shadow-sm"
              style={{ background: opt.swatch }}
            />
            <span className="font-medium">{t(opt.labelKey)}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

function SliderSetting({
  initial,
  label,
  value,
  min,
  max,
  step,
  display,
  onChange,
}: {
  label: string
  initial: number
  value: number
  min: number
  max: number
  step: number
  display: string
  onChange: (value: number) => void
}) {
  const { language } = useI18n()
  const reset = language === 'zh' ? '恢复默认' : 'Reset'
  return (
    <div className="note-setting" data-adjusted={value !== initial}>
      <div className="mb-2 flex items-center justify-between">
        <label className="text-label font-medium text-muted-foreground">{label}</label>
        <div className="note-setting-value">
          <output>{display}</output>
          {value !== initial && <button type="button" aria-label={`${reset} ${label}`} onClick={() => onChange(initial)}>{reset}</button>}
        </div>
      </div>
      <input type="range" aria-label={label} min={min} max={max} step={step} value={value} onChange={(event) => onChange(parseFloat(event.target.value))} className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-accent accent-foreground" />
    </div>
  )
}
