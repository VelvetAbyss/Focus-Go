import { Grip, LayoutGrid } from 'lucide-react'
import { useI18n } from '../../shared/i18n/useI18n'
import { widgetProfiles, widgetTitle } from './widgetCatalog'

type Entry = { id: string; title: string }

export function LayoutPreview({ card, rect }: { card: Entry; rect?: { w: number; h: number } }) {
  const { language } = useI18n()
  const Icon = widgetProfiles[card.id]?.icon ?? LayoutGrid
  return (
    <div className="dashboard-layout-preview">
      <Grip size={20} aria-hidden className="layout-grip" />
      <Icon size={24} aria-hidden />
      <strong>{widgetTitle(card, language === 'zh')}</strong>
      {rect && <span>{rect.w} × {rect.h}</span>}
    </div>
  )
}
