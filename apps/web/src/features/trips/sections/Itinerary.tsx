import { navigateTabs } from '../../../shared/ui/tabNavigation'
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { ChevronDown, ChevronUp, Clock, GripVertical, MapPin, Plus, Trash2, AlertTriangle, ArrowRight } from 'lucide-react'
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'

import type {
  TripItineraryDay,
  TripItineraryItem,
  TripRecord,
} from '../../../data/models/types'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '../../../components/ui/dialog'
import type { LifeTranslate } from '../../life/lifeI18n'
import { createItineraryDay, createItineraryItem, itineraryTypeOptions } from '../tripEditorModel'
import { itineraryTypeStyle } from '../tripData'
import {
  detectConflicts,
  computeGaps,
  getItemBounds,
  minutesToHHMM,
  moveItem,
  parseHHMM,
} from '../tripScheduling'
import {
  AttachmentStrip,
  DangerButton,
  Hairline,
  InkButton,
  PaperCard,
  SectionHeading,
  TimelineRail,
  RAIL_HOUR_HEIGHT,
  RAIL_START_HOUR,
  RAIL_END_HOUR,
  inputStyle,
  ink,
  muted,
  pf,
  subtleBorder,
  textareaStyle,
  tx,
} from '../ui'
import { pickMapProvider, type SearchResult } from '../../../lib/maps'
import { ItineraryMapView } from './ItineraryMapView'
import { useTripWeather } from '../useTripWeather'
import type { WeatherDay } from '../../../lib/services/weather'

export type ViewMode = 'list' | 'timeline' | 'map'

export type ItineraryT = LifeTranslate

type Props = {
  trip: TripRecord
  t: ItineraryT
  collapsedDays: number[]
  setCollapsedDays: (updater: (current: number[]) => number[]) => void
  onChange: (days: TripItineraryDay[]) => void
  /** Optional controlled view mode. When omitted, the section manages it internally. */
  view?: ViewMode
  onViewChange?: (view: ViewMode) => void
}

const normalizeDays = (days: TripItineraryDay[]): TripItineraryDay[] =>
  days.map((day, index) => ({
    ...day,
    day: index + 1,
    label: day.label || `Day ${index + 1}`,
  }))

const formatGap = (gapMin: number) => {
  if (gapMin < 60) return `${gapMin}m`
  const h = Math.floor(gapMin / 60)
  const m = gapMin % 60
  return m ? `${h}h ${m}m` : `${h}h`
}

const dndItemId = (dayNum: number, itemId: string) => `d${dayNum}:${itemId}`
const parseDndItemId = (id: string): { dayNum: number; itemId: string } | null => {
  const m = id.match(/^d(\d+):(.+)$/)
  if (!m) return null
  return { dayNum: Number(m[1]), itemId: m[2] }
}

const LocationPicker = ({
  initialQuery,
  countryCode,
  onPick,
  t,
}: {
  initialQuery: string
  countryCode?: string
  onPick: (result: SearchResult) => void
  t: ItineraryT
}) => {
  const [query, setQuery] = useState(initialQuery)
  const [response, setResponse] = useState<{ term: string; matches: SearchResult[] | null }>()
  const adapter = useMemo(() => pickMapProvider(countryCode), [countryCode])
  const term = query.trim()
  // A previous search must never be selectable while the new term is debouncing.
  const matches = response?.term === term ? response.matches : undefined

  useEffect(() => {
    if (term.length < 2) return
    let cancelled = false
    const handle = window.setTimeout(async () => {
      try {
        const found = await adapter.searchPOI(term)
        if (!cancelled) setResponse({ term, matches: found })
      } catch {
        if (!cancelled) setResponse({ term, matches: null })
      }
    }, 380)
    return () => {
      cancelled = true
      window.clearTimeout(handle)
    }
  }, [term, adapter])

  const status = term.length < 2 ? t('life.trips.place.short')
    : matches === undefined ? t('life.trips.place.searching')
    : matches === null ? t('life.trips.place.failed')
    : matches.length === 0 ? t('life.trips.place.empty') : ''

  return (
    <>
      <DialogTitle>{t('life.trips.place.choose')}</DialogTitle>
      <input
        value={query}
        onChange={(event) => {
          if (event.target.value.trim() !== term) setResponse(undefined)
          setQuery(event.target.value)
        }}
        placeholder={t('life.trips.place.search')}
        aria-label={t('life.trips.place.search')}
        style={inputStyle}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing || !matches?.[0]) return
          event.preventDefault()
          onPick(matches[0])
        }}
      />
      <div className="trip-place-results">
        <div role="status" style={tx(12, 500, matches === null ? 'var(--tone-urgent)' : muted)}>{status}</div>
        {matches?.map(result => (
          <button key={result.id} type="button" onClick={() => onPick(result)}>
            <span style={tx(13, 600, ink)}>{result.name}</span>
            {result.address && result.address !== result.name && (
              <span style={tx(12, 400, muted)}>{result.address}</span>
            )}
          </button>
        ))}
      </div>
    </>
  )
}

const SortableItemRow = ({
  dayNum,
  item,
  conflicting,
  countryCode,
  tripId,
  onPatch,
  onRemove,
  t,
}: {
  dayNum: number
  item: TripItineraryItem
  conflicting: boolean
  countryCode?: string
  tripId: string
  onPatch: (patch: Partial<TripItineraryItem>) => void
  onRemove: () => void
  t: ItineraryT
}) => {
  const sortable = useSortable({ id: dndItemId(dayNum, item.id) })
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = sortable
  const [pickerOpen, setPickerOpen] = useState(false)
  const [expanded, setExpanded] = useState(() => !item.title.trim())
  const style: CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1,
  }
  const badge = itineraryTypeStyle(item.type)
  const pinned = item.geo?.lat != null && item.geo?.lng != null
  return (
    <div ref={setNodeRef} style={style}>
      <PaperCard style={{ padding: 14, borderColor: conflicting ? 'color-mix(in srgb, var(--tone-urgent) 45%, transparent)' : subtleBorder, boxShadow: conflicting ? '0 0 0 1px color-mix(in srgb, var(--tone-urgent) 18%, transparent)' : undefined }}>
        <div style={{ display: 'grid', gap: 10 }}>
          <div className="trip-activity-summary">
            <button
              {...attributes}
              {...listeners}
              type="button"
              aria-label={t('life.trips.activity.drag')}
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 28, height: 28, border: 'none', background: 'transparent', cursor: 'grab', color: muted, padding: 0 }}
            >
              <GripVertical size={16} />
            </button>
            <button className="trip-activity-toggle" type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              <span>{[item.startTime || item.time, item.endTime].filter(Boolean).join(' – ') || '—'}</span>
              <strong>{item.title || t('life.trips.activity.title')}</strong>
              <span>{item.location}</span>
              {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>
          </div>
          {expanded ? (
          <>
          <div className="trip-activity-fields">
            <input value={item.title} onChange={(e) => onPatch({ title: e.target.value })} style={inputStyle} aria-label={t('life.trips.activity.title')} placeholder={t('life.trips.activity.title')} />
            <input value={item.startTime ?? ''} onChange={(e) => onPatch({ startTime: e.target.value })} style={inputStyle} placeholder="09:00" aria-label={t('life.trips.activity.start')} />
            <input value={item.endTime ?? ''} onChange={(e) => onPatch({ endTime: e.target.value })} style={inputStyle} placeholder="10:30" aria-label={t('life.trips.activity.end')} />
            <select
              aria-label={t('life.trips.activity.category')}
              value={item.type}
              onChange={(e) => onPatch({ type: e.target.value as TripItineraryItem['type'] })}
              style={inputStyle}
            >
              {itineraryTypeOptions.map(type => (
                <option key={type} value={type}>{t(`life.trips.activity.${type}`)}</option>
              ))}
            </select>
            <DangerButton onClick={onRemove}><Trash2 size={14} /> {t('life.trips.detail.remove')}</DangerButton>
          </div>
          <div className="trip-activity-location">
            <input value={item.location} onChange={(e) => onPatch({ location: e.target.value })} style={inputStyle} aria-label={t('life.trips.place.label')} placeholder={t('life.trips.place.label')} />
            <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
              <DialogTrigger asChild>
                <button
                  type="button"
                  aria-label={t('life.trips.place.choose')}
                  style={{
                    ...tx(12, 600, pinned ? 'var(--accent)' : ink),
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '0 12px',
                    border: `1px solid ${subtleBorder}`,
                    borderRadius: 12,
                    background: 'var(--bg-elevated)',
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  <MapPin size={13} />
                  {t(pinned ? 'life.trips.place.pinned' : 'life.trips.place.pin')}
                </button>
              </DialogTrigger>
              <DialogContent className="trip-place-search" closeLabel={t('life.trips.picker.close')} aria-describedby={undefined}>
                <LocationPicker
                  initialQuery={item.location || ''}
                  countryCode={countryCode}
                  t={t}
                  onPick={(result) => {
                    onPatch({
                      location: result.name,
                      geo: { lat: result.position.lat, lng: result.position.lng, address: result.address },
                    })
                    setPickerOpen(false)
                  }}
                />
              </DialogContent>
            </Dialog>
          </div>
          <textarea value={item.notes ?? ''} onChange={(e) => onPatch({ notes: e.target.value })} style={textareaStyle} aria-label={t('life.trips.detail.notes')} placeholder={t('life.trips.detail.notes')} />
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ ...tx(10, 600, badge.text), background: badge.bg, borderRadius: 999, padding: '4px 8px', textTransform: 'capitalize', letterSpacing: '0.05em' }}>{t(`life.trips.activity.${item.type}`)}</span>
            {conflicting ? (
              <span style={{ ...tx(10, 600, 'var(--tone-urgent)'), display: 'inline-flex', alignItems: 'center', gap: 4, background: 'var(--tone-urgent-wash)', borderRadius: 999, padding: '4px 8px' }}>
                <AlertTriangle size={11} /> {t('life.trips.activity.overlap')}
              </span>
            ) : null}
          </div>
          <AttachmentStrip
            tripId={tripId}
            attachmentIds={item.attachmentIds ?? []}
            onChange={(next) => onPatch({ attachmentIds: next })}
          />
          </>
          ) : null}
        </div>
      </PaperCard>
    </div>
  )
}

const GapPill = ({ severity, gapMin }: { severity: 'tight' | 'large'; gapMin: number }) => {
  const tone = severity === 'tight'
    ? { fg: 'var(--tone-warn)', bg: 'var(--tone-warn-wash)', label: 'Tight transfer' }
    : { fg: 'var(--tone-info)', bg: 'var(--tone-info-wash)', label: 'Long break — add lunch?' }
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 12px', borderRadius: 999, background: tone.bg, alignSelf: 'center', justifySelf: 'center' }}>
      <Clock size={12} color={tone.fg} />
      <span style={{ ...tx(11, 600, tone.fg) }}>{tone.label} · {formatGap(gapMin)}</span>
    </div>
  )
}

const TimelineBlocks = ({ day, conflictIds, onPatch }: { day: TripItineraryDay; conflictIds: Set<string>; onPatch: (itemId: string, patch: Partial<TripItineraryItem>) => void }) => {
  const blocks = day.items
    .map((item) => ({ item, bounds: getItemBounds(item) }))
    .filter((b) => b.bounds.startMin != null)
  return (
    <TimelineRail>
      {blocks.map(({ item, bounds }) => {
        const start = bounds.startMin as number
        const end = bounds.endMin ?? start + 60
        const top = ((start / 60) - RAIL_START_HOUR) * RAIL_HOUR_HEIGHT
        const heightHours = Math.max(0.5, (end - start) / 60)
        const height = heightHours * RAIL_HOUR_HEIGHT
        const badge = itineraryTypeStyle(item.type)
        const conflict = conflictIds.has(item.id)
        return (
          <div
            key={item.id}
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              top: Math.max(0, top),
              height,
              padding: 8,
              borderRadius: 10,
              background: badge.bg,
              border: `1px solid ${conflict ? 'color-mix(in srgb, var(--tone-urgent) 45%, transparent)' : subtleBorder}`,
              boxShadow: '0 1px 3px rgba(0, 0, 0, 0.06)',
              overflow: 'hidden',
              cursor: 'pointer',
            }}
            onClick={() => onPatch(item.id, {})}
            title={`${item.title} · ${item.location}`}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 6 }}>
              <span style={{ ...tx(12, 600, ink), overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.title || '(untitled)'}</span>
              <span style={{ ...tx(10, 500, badge.text), whiteSpace: 'nowrap' }}>{minutesToHHMM(start)} – {minutesToHHMM(end)}</span>
            </div>
            {item.location ? <p style={{ ...tx(11, 400, muted), marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.location}</p> : null}
            {conflict ? <span style={{ ...tx(10, 600, 'var(--tone-urgent)') }}>⚠ overlap</span> : null}
          </div>
        )
      })}
    </TimelineRail>
  )
}

const WeatherChip = ({ weather }: { weather: WeatherDay }) => (
  <span
    title={weather.source === 'climate' ? 'Historical climate average' : 'Forecast'}
    style={{
      display: 'inline-flex',
      alignItems: 'center',
      gap: 4,
      padding: '2px 8px',
      borderRadius: 999,
      background: 'var(--paper-sunken)',
      ...tx(11, 600, 'var(--ink-2)'),
    }}
  >
    <span aria-hidden style={{ fontSize: 'var(--fs-ui)' }}>{weather.icon}</span>
    {weather.tempHigh}°/{weather.tempLow}°
    {weather.source === 'climate' ? <span style={{ ...tx(9, 500, muted), marginLeft: 2 }}>avg</span> : null}
  </span>
)

const DayCard = ({
  day,
  t,
  view,
  countryCode,
  tripId,
  weather,
  collapsed,
  onToggleCollapse,
  onPatchDay,
  onPatchItem,
  onRemoveItem,
  onRemoveDay,
  onAddItem,
}: {
  day: TripItineraryDay
  t: ItineraryT
  view: ViewMode
  countryCode?: string
  tripId: string
  weather?: WeatherDay
  collapsed: boolean
  onToggleCollapse: () => void
  onPatchDay: (patch: Partial<TripItineraryDay>) => void
  onPatchItem: (itemId: string, patch: Partial<TripItineraryItem>) => void
  onRemoveItem: (itemId: string) => void
  onRemoveDay: () => void
  onAddItem: () => void
}) => {
  const conflicts = useMemo(() => detectConflicts(day), [day])
  const gaps = useMemo(() => computeGaps(day), [day])
  const conflictIds = useMemo(() => {
    const s = new Set<string>()
    for (const c of conflicts) { s.add(c.a); s.add(c.b) }
    return s
  }, [conflicts])
  const gapsByAfterId = useMemo(() => {
    const m = new Map<string, typeof gaps[number]>()
    for (const g of gaps) if (g.severity !== 'normal') m.set(g.afterItemId, g)
    return m
  }, [gaps])
  const itemIds = day.items.map((it) => dndItemId(day.day, it.id))

  return (
    <PaperCard>
      <button
        type="button"
        className="trip-day-heading"
        aria-expanded={!collapsed}
        onClick={onToggleCollapse}
        style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 20px', border: 'none', background: 'transparent', cursor: 'pointer' }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div style={{ width: 32, height: 32, borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'color-mix(in srgb, var(--text-primary) 7%, transparent)', ...tx(11, 600) }}>{day.day}</div>
          <div style={{ textAlign: 'left' }}>
            <p style={pf(15, 500)}>{day.label}</p>
            <p style={tx(11, 400, 'color-mix(in srgb, var(--text-primary) 40%, transparent)')}>{day.date || t('life.trips.detail.datePending')} · {t('life.trips.detail.activityCount', { count: day.items.length })}{conflicts.length ? ` · ${t('life.trips.detail.conflictCount', { count: conflicts.length })}` : ''}</p>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {weather ? <WeatherChip weather={weather} /> : null}
          {collapsed ? <ChevronDown size={15} color={muted} /> : <ChevronUp size={15} color={muted} />}
        </div>
      </button>
      {!collapsed ? (
        <>
          <Hairline />
          <div className="trip-day-body">
            <div className="trip-day-fields">
              <input value={day.date} onChange={(e) => onPatchDay({ date: e.target.value })} style={inputStyle} placeholder="2026-04-18" />
              <input value={day.label} onChange={(e) => onPatchDay({ label: e.target.value })} style={inputStyle} placeholder="Day label" />
              <details className="trip-day-menu">
                <summary aria-label={t('life.trips.detail.dayOptions')}>•••</summary>
                <DangerButton onClick={onRemoveDay}><Trash2 size={14} /> {t('life.trips.detail.removeDay')}</DangerButton>
              </details>
            </div>
            {view === 'timeline' ? (
              <TimelineBlocks day={day} conflictIds={conflictIds} onPatch={onPatchItem} />
            ) : (
              <SortableContext items={itemIds} strategy={verticalListSortingStrategy}>
                <div style={{ display: 'grid', gap: 10 }}>
                  {day.items.map((item, idx) => {
                    const gap = gapsByAfterId.get(item.id)
                    return (
                      <Renderable key={item.id}>
                        <SortableItemRow
                          dayNum={day.day}
                          item={item}
                          conflicting={conflictIds.has(item.id)}
                          countryCode={countryCode}
                          tripId={tripId}
                          onPatch={(p) => onPatchItem(item.id, p)}
                          onRemove={() => onRemoveItem(item.id)}
                          t={t}
                        />
                        {idx < day.items.length - 1 && gap ? (
                          <GapPill severity={gap.severity as 'tight' | 'large'} gapMin={gap.gapMin} />
                        ) : null}
                      </Renderable>
                    )
                  })}
                </div>
              </SortableContext>
            )}
            <div><InkButton onClick={onAddItem}><Plus size={14} /> {t('life.trips.detail.addActivity')}</InkButton></div>
          </div>
        </>
      ) : null}
    </PaperCard>
  )
}

const Renderable = ({ children }: { children: ReactNode }) => <div style={{ display: 'grid', gap: 10 }}>{children}</div>

const patchDayItems = (days: TripItineraryDay[], dayNum: number, mapper: (items: TripItineraryItem[]) => TripItineraryItem[]): TripItineraryDay[] =>
  days.map((d) => (d.day === dayNum ? { ...d, items: mapper(d.items) } : d))

/**
 * Itinerary section: list/timeline toggle, dnd-kit cross-day drag, conflict +
 * gap detection. State (collapse, view mode, drag id) lives here; persistence
 * goes through the onChange prop.
 */
export const ItinerarySection = ({ trip, t, collapsedDays, setCollapsedDays, onChange, view: controlledView, onViewChange }: Props) => {
  const [internalView, setInternalView] = useState<ViewMode>('list')
  const view = controlledView ?? internalView
  const setView = (next: ViewMode) => {
    if (onViewChange) onViewChange(next)
    else setInternalView(next)
  }
  const [activeDragId, setActiveDragId] = useState<string | null>(null)
  const { weatherByDate } = useTripWeather(trip)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  )

  const handleDragStart = (e: DragStartEvent) => setActiveDragId(String(e.active.id))
  const handleDragEnd = (e: DragEndEvent) => {
    setActiveDragId(null)
    if (!e.over) return
    const from = parseDndItemId(String(e.active.id))
    const to = parseDndItemId(String(e.over.id))
    if (!from || !to) return
    if (from.dayNum === to.dayNum && from.itemId === to.itemId) return
    const targetDay = trip.itinerary.find((d) => d.day === to.dayNum)
    if (!targetDay) return
    const targetIndex = targetDay.items.findIndex((it) => it.id === to.itemId)
    const safeIndex = targetIndex < 0 ? targetDay.items.length : targetIndex
    onChange(moveItem(trip.itinerary, from, { dayNum: to.dayNum, index: safeIndex }))
  }

  const activeItem = useMemo(() => {
    if (!activeDragId) return null
    const parsed = parseDndItemId(activeDragId)
    if (!parsed) return null
    const d = trip.itinerary.find((dd) => dd.day === parsed.dayNum)
    return d?.items.find((it) => it.id === parsed.itemId) ?? null
  }, [activeDragId, trip.itinerary])

  const onPatchItem = (dayNum: number, itemId: string, patch: Partial<TripItineraryItem>) => {
    // Keep legacy `time` field in sync when startTime/endTime change so existing
    // dashboards / card previews keep working.
    const finalPatch: Partial<TripItineraryItem> = { ...patch }
    if (patch.startTime != null || patch.endTime != null) {
      const day = trip.itinerary.find((d) => d.day === dayNum)
      const current = day?.items.find((it) => it.id === itemId)
      const start = patch.startTime ?? current?.startTime ?? ''
      const end = patch.endTime ?? current?.endTime ?? ''
      const startMin = parseHHMM(start)
      const endMin = parseHHMM(end)
      finalPatch.time = start && end ? `${start} – ${end}` : start || end || ''
      if (startMin != null && endMin != null && endMin > startMin) {
        finalPatch.durationMin = endMin - startMin
      }
    }
    onChange(patchDayItems(trip.itinerary, dayNum, (items) => items.map((it) => (it.id === itemId ? { ...it, ...finalPatch } : it))))
  }

  const totalActivities = trip.itinerary.reduce((sum, day) => sum + day.items.length, 0)
  const totalConflicts = useMemo(
    () => trip.itinerary.reduce((sum, day) => sum + detectConflicts(day).length, 0),
    [trip.itinerary],
  )

  return (
    <section style={{ display: 'grid', gap: 14 }}>
      <SectionHeading
        title={t('life.trips.detail.itinerary')}
        meta={`${t('life.trips.days', { count: trip.itinerary.length })} · ${t('life.trips.detail.activityCount', { count: totalActivities })}${totalConflicts ? ` · ${t('life.trips.detail.conflictCount', { count: totalConflicts })}` : ''}`}
        action={(
          <div className="trip-itinerary-actions">
            <ViewToggle value={view} onChange={setView} t={t} />
            <InkButton onClick={() => onChange(normalizeDays([...trip.itinerary, createItineraryDay(trip.itinerary.length + 1)]))}>
              <Plus size={14} /> {t('life.trips.detail.addDay')}
            </InkButton>
          </div>
        )}
      />
      {view === 'map' ? (
        <PaperCard style={{ padding: 16 }}>
          <ItineraryMapView trip={trip} />
        </PaperCard>
      ) : null}
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
        <div style={{ display: view === 'map' ? 'none' : 'grid', gap: 14 }}>
          {trip.itinerary.map((day) => {
            const isCollapsed = collapsedDays.includes(day.day)
            return (
              <DayCard
                key={day.day}
                day={day}
                t={t}
                view={view}
                countryCode={trip.countryCode}
                tripId={trip.id}
                weather={day.date ? weatherByDate[day.date] : undefined}
                collapsed={isCollapsed}
                onToggleCollapse={() => setCollapsedDays((c) => (c.includes(day.day) ? c.filter((v) => v !== day.day) : [...c, day.day]))}
                onPatchDay={(p) => onChange(trip.itinerary.map((d) => (d.day === day.day ? { ...d, ...p } : d)))}
                onPatchItem={(itemId, p) => onPatchItem(day.day, itemId, p)}
                onRemoveItem={(itemId) => onChange(patchDayItems(trip.itinerary, day.day, (items) => items.filter((it) => it.id !== itemId)))}
                onRemoveDay={() => onChange(normalizeDays(trip.itinerary.filter((d) => d.day !== day.day)))}
                onAddItem={() => onChange(patchDayItems(trip.itinerary, day.day, (items) => [...items, createItineraryItem()]))}
              />
            )
          })}
        </div>
        <DragOverlay>
          {activeItem ? (
            <PaperCard style={{ padding: 12, transform: 'rotate(-1deg)', cursor: 'grabbing', maxWidth: 520 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <ArrowRight size={14} color={muted} />
                <span style={pf(14, 500)}>{activeItem.title || '(untitled)'}</span>
                {activeItem.startTime ? <span style={tx(11, 500, muted)}>{activeItem.startTime}</span> : null}
              </div>
            </PaperCard>
          ) : null}
        </DragOverlay>
      </DndContext>
    </section>
  )
}

const ViewToggle = ({ value, onChange, t }: { value: ViewMode; onChange: (v: ViewMode) => void; t: ItineraryT }) => (
  <div style={{ display: 'inline-flex', border: `1px solid ${subtleBorder}`, borderRadius: 999, padding: 2, background: 'var(--bg-elevated)' }} role="tablist" onKeyDown={navigateTabs} aria-label={t('life.trips.detail.itinerary')}>
    {(['list', 'timeline', 'map'] as const).map((mode) => {
      const active = mode === value
      return (
        <button
          key={mode}
          type="button"
          role="tab"
          aria-selected={active}
          tabIndex={active ? 0 : -1}
          onClick={() => onChange(mode)}
          style={{
            ...tx(11, 600, active ? ink : muted),
            border: 'none',
            background: active ? 'color-mix(in srgb, var(--text-primary) 8%, transparent)' : 'transparent',
            padding: '6px 12px',
            borderRadius: 999,
            cursor: 'pointer',
            textTransform: 'capitalize',
          }}
        >
          {t(`life.trips.view.${mode}` as const)}
        </button>
      )
    })}
  </div>
)

// Touch the imports used elsewhere to avoid tree-shake confusion in dev.
void RAIL_END_HOUR
