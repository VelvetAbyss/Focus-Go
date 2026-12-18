import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, RefObject } from 'react'
import { Check, ChevronLeft, ChevronRight, Clock, ListFilter, RefreshCw, Settings2, Star, WifiOff } from 'lucide-react'
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import { arrayMove, rectSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import {
  fetchNewsSource,
  fetchNewsSources,
  refreshNewsSources,
  type NewsCategory,
  type NewsItem,
  type NewsSource,
  type NewsSourceResponse,
} from './newsApi'
import { readNewsPreferences, writeNewsPreferences, type NewsCategoryTab, type NewsDensity, type NewsPreferences } from './newsPreferences'
import BrandLoader from '../../shared/ui/loading/BrandLoader'
import './news.css'
import { useI18n } from '../../shared/i18n/useI18n'
import type { TranslationKey } from '../../shared/i18n/types'

type SourceState = {
  loading: boolean
  response?: NewsSourceResponse
  error?: string
}

const categoryLabelKeys: Record<NewsCategoryTab, TranslationKey> = {
  all: 'news.cat.all',
  custom: 'news.cat.custom',
  hot: 'news.cat.hot',
  tech: 'news.cat.tech',
  finance: 'news.cat.finance',
  world: 'news.cat.world',
}

const densityLabelKeys: Record<NewsDensity, TranslationKey> = {
  comfortable: 'news.density.comfortable',
  compact: 'news.density.compact',
}

type Translate = ReturnType<typeof useI18n>['t']

const formatUpdatedTime = (value: number | string | undefined, t: Translate, language: string) => {
  if (!value) return t('news.notUpdated')
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return t('news.notUpdated')
  const locale = language === 'zh' ? 'zh-CN' : 'en-US'
  return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(date)
}

const getStoryHref = (item: NewsItem) => item.mobileUrl || item.url

const mergeSourceOrder = (sources: NewsSource[], preferences: NewsPreferences) => {
  const sourceMap = new Map(sources.map((source) => [source.id, source]))
  const known = new Set<string>()
  const ordered = preferences.sourceOrder
    .map((id) => sourceMap.get(id))
    .filter((source): source is NewsSource => {
      if (!source || known.has(source.id)) return false
      known.add(source.id)
      return true
    })
  const missing = sources.filter((source) => !known.has(source.id))
  return [...ordered, ...missing]
}

// ─── Source icon with favicon + letter fallback ────────────────────────────────
const SourceIcon = ({ source }: { source: NewsSource }) => {
  const [imgFailed, setImgFailed] = useState(false)
  const hostname = useMemo(() => {
    try { return new URL(source.home).hostname } catch { return '' }
  }, [source.home])

  const letter = source.name.slice(0, 1)

  return (
    <span className="news-card__icon" style={{ '--news-accent': source.accent } as CSSProperties}>
      {!imgFailed && hostname ? (
        <img
          src={`https://www.google.com/s2/favicons?domain=${hostname}&sz=32`}
          alt=""
          width={16}
          height={16}
          onError={() => setImgFailed(true)}
          aria-hidden="true"
        />
      ) : (
        <span className="news-card__icon-letter" aria-hidden="true">{letter}</span>
      )}
    </span>
  )
}

// ─── Loading skeleton ──────────────────────────────────────────────────────────
const NewsSkeleton = () => {
  const { t } = useI18n()
  return (
  <div className="news-card__skeleton" role="status" aria-label={t('news.loading')}>
    <span aria-hidden="true" />
    <span aria-hidden="true" />
    <span aria-hidden="true" />
    <span aria-hidden="true" />
    <span aria-hidden="true" />
    <span aria-hidden="true" />
  </div>
  )
}

// ─── Error state (first-load failure) ─────────────────────────────────────────
const NewsError = ({ onRetry }: { onRetry: () => void }) => {
  const { t } = useI18n()
  return (
    <div className="news-card__error">
      <WifiOff size={22} aria-hidden="true" />
      <p>{t('news.loadFailed')}</p>
      <button type="button" onClick={onRetry}>{t('news.retry')}</button>
    </div>
  )
}

// ─── Empty state (no sources enabled) ─────────────────────────────────────────
const NewsEmpty = ({ onManageSources }: { onManageSources: () => void }) => {
  const { t } = useI18n()
  return (
    <div className="news-dashboard__empty">
      <p>{t('news.noSources')}</p>
      <button type="button" onClick={onManageSources}>{t('news.manageSources')}</button>
    </div>
  )
}

// ─── Individual news card ──────────────────────────────────────────────────────
const NewsCard = ({
  source,
  state,
  density,
  cardIndex,
  onRefresh,
  onVisible,
  onManageSources,
}: {
  source: NewsSource
  state: SourceState
  density: NewsDensity
  cardIndex: number
  onRefresh: (sourceId: string) => void
  onVisible: (sourceId: string) => void
  onManageSources: () => void
}) => {
  const { t, language } = useI18n()
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: source.id })

  const articleRef = useRef<HTMLElement | null>(null)
  const onVisibleRef = useRef(onVisible)
  onVisibleRef.current = onVisible

  const assignRef = useCallback((node: HTMLElement | null) => {
    articleRef.current = node
    setNodeRef(node)
  }, [setNodeRef])

  // Lazy-load: fetch data only when card enters the viewport
  useEffect(() => {
    const el = articleRef.current
    if (!el) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          onVisibleRef.current(source.id)
          observer.disconnect()
        }
      },
      { rootMargin: '120px' },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [source.id])

  const items = state.response?.items ?? []
  const storyDetail = (item: NewsItem) => {
    const info = item.extra?.info
    if (info && !/^(今日热门|今日热榜|热门|热榜|今日热点|trending|hot today)$/i.test(info.trim())) return info
    return item.pubDate ? formatUpdatedTime(item.pubDate, t, language) : null
  }
  const list = useRef<HTMLOListElement>(null)
  // Split the available reading area into whole headlines. Long stories can
  // take two lines plus a timestamp without exposing part of the next row.
  useLayoutEffect(() => {
    const el = list.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      const height = entry.contentRect.height
      if (height <= 0) return
      const minRow = density === 'compact' ? 60 : 66
      el.style.setProperty('--visible-stories', String(Math.max(1, Math.floor(height / minRow))))
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [density, items.length])
  const isCached = state.response?.status === 'cache'
  const hasStaleWarning = (state.error || state.response?.warning) && items.length > 0

  return (
    <article
      ref={assignRef}
      className={`news-card news-card--${density}${isDragging ? ' is-dragging' : ''}`}
      style={{
        '--news-accent': source.accent,
        '--card-index': cardIndex,
        transform: CSS.Transform.toString(transform),
        transition,
      } as CSSProperties}
    >
      {/* Accent top stripe */}
      <div className="news-card__stripe" aria-hidden="true" />

      <header className="news-card__header" {...attributes} {...listeners}>
        <a className="news-card__source" href={source.home} target="_blank" rel="noopener noreferrer">
          <SourceIcon source={source} />
          <strong>{source.name}</strong>
        </a>
      </header>

      <div className="news-card__meta">
        <span className="news-card__meta-type">{source.type === 'hottest' ? t('news.cat.hot') : t('news.typeTimeline')}</span>
        <span role="status">{state.loading ? t('news.loading') : formatUpdatedTime(state.response?.updatedTime, t, language)}</span>
        <button
          type="button"
          className="news-icon-button"
          onClick={() => onRefresh(source.id)}
          aria-label={t('news.refreshSource', { name: source.name })}
          disabled={state.loading}
          aria-busy={state.loading}
        >
          <RefreshCw size={16} aria-hidden="true" className={state.loading ? 'is-spinning' : undefined} />
        </button>
        {isCached ? <span>{t('news.cached')}</span> : null}
      </div>

      {/* Loading state — skeleton */}
      {state.loading && !items.length ? <NewsSkeleton /> : null}

      {/* Error state — first load failure */}
      {!state.loading && state.error && !items.length ? (
        <NewsError onRetry={() => onRefresh(source.id)} />
      ) : null}

      {/* Empty — loaded but no items */}
      {!state.loading && !state.error && !items.length ? (
        <NewsEmpty onManageSources={onManageSources} />
      ) : null}

      {/* News list */}
      {items.length ? (
        <ol ref={list} className="news-card__list">
          {items.map((item, index) => {
            const detail = storyDetail(item)
            return (
            <li key={`${source.id}-${item.id}`} className={index < 3 ? 'is-top' : undefined}>
              <a href={getStoryHref(item)} target="_blank" rel="noopener noreferrer" title={item.extra?.hover || item.title}>
                <span className="news-card__rank">{index + 1}</span>
                <span className="news-card__story">
                  <strong>{item.title}</strong>
                  {detail && <small>{detail}</small>}
                </span>
              </a>
            </li>
            )
          })}
        </ol>
      ) : null}

      {/* Stale banner — background refresh failed but we have cached data */}
      {hasStaleWarning ? (
        <footer className="news-card__stale-banner">
          <Clock size={11} aria-hidden="true" />
          {t('news.showCached')}
        </footer>
      ) : null}
    </article>
  )
}

// ─── Category filter with sliding indicator ────────────────────────────────────
const CATEGORIES = ['all', 'custom', 'hot', 'tech', 'finance', 'world'] as const

const CategoryFilter = ({
  selected,
  onChange,
}: {
  selected: NewsCategoryTab
  onChange: (cat: NewsCategoryTab) => void
}) => {
  const { t } = useI18n()
  const containerRef = useRef<HTMLDivElement>(null)
  const [indicatorStyle, setIndicatorStyle] = useState<{ left: number; width: number } | null>(null)

  const updateIndicator = useCallback(() => {
    const container = containerRef.current
    if (!container) return
    const activeBtn = container.querySelector<HTMLButtonElement>('button[aria-selected="true"]')
    if (!activeBtn) return
    // offsetLeft / offsetWidth are relative to the offsetParent's padding edge —
    // the same reference point as position:absolute, so no border-width adjustment needed.
    const left = activeBtn.offsetLeft
    const width = activeBtn.offsetWidth
    setIndicatorStyle({ left, width })
    if (left < container.scrollLeft) container.scrollLeft = left
    else if (left + width > container.scrollLeft + container.clientWidth) {
      container.scrollLeft = left + width - container.clientWidth
    }
  }, [])

  useLayoutEffect(() => {
    updateIndicator()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(updateIndicator)
    containerRef.current?.querySelectorAll('button').forEach(button => observer.observe(button))
    return () => observer.disconnect()
  }, [selected, updateIndicator])

  return (
    <div
      ref={containerRef}
      className="news-dashboard__filters"
      role="tablist"
      aria-label="News categories"
    >
      {CATEGORIES.map((category) => (
        <button
          key={category}
          type="button"
          role="tab"
          aria-selected={selected === category}
          className={selected === category ? 'is-active' : undefined}
          onClick={() => onChange(category)}
        >
          <ListFilter size={13} aria-hidden="true" />
          {t(categoryLabelKeys[category])}
        </button>
      ))}
      {/* Sliding indicator underneath the active tab */}
      {indicatorStyle ? (
        <span
          className="news-dashboard__filter-indicator"
          style={{ '--fi-left': `${indicatorStyle.left}px`, '--fi-width': `${indicatorStyle.width}px` } as CSSProperties}
          aria-hidden="true"
        />
      ) : null}
    </div>
  )
}

// ─── Source manager panel ──────────────────────────────────────────────────────
const CATEGORY_GROUP_LABEL_KEYS: Record<NewsCategory, TranslationKey> = {
  hot: 'news.cat.hot',
  tech: 'news.cat.tech',
  finance: 'news.cat.finance',
  world: 'news.cat.world',
}

const SourceManager = ({
  sources,
  enabledIds,
  customIds,
  density,
  onToggle,
  onToggleCustom,
  onDensityChange,
}: {
  sources: NewsSource[]
  enabledIds: Set<string>
  customIds: Set<string>
  density: NewsDensity
  onToggle: (id: string) => void
  onToggleCustom: (id: string) => void
  onDensityChange: (d: NewsDensity) => void
}) => {
  const { t, language } = useI18n()
  const grouped = useMemo(() => {
    const map: Record<NewsCategory, NewsSource[]> = { hot: [], tech: [], finance: [], world: [] }
    sources.forEach((s) => { map[s.category]?.push(s) })
    return map
  }, [sources])

  const renderSourceButton = (source: NewsSource) => {
    const enabled = enabledIds.has(source.id)
    const isCustom = customIds.has(source.id)
    return (
      <div
        key={source.id}
        className={`news-dashboard__source-item${enabled ? ' is-enabled' : ''}`}
      >
        <button
          type="button"
          className="news-dashboard__source-toggle"
          onClick={() => onToggle(source.id)}
          title={`${source.name} · ${language === 'zh' ? (enabled ? '已启用' : '未启用') : enabled ? 'Enabled' : 'Disabled'}`}
          aria-pressed={enabled}
        >
          <span>{source.name}</span>
          {enabled ? <Check size={13} aria-hidden="true" /> : null}
        </button>
        <button
          type="button"
          className={`news-dashboard__source-star${isCustom ? ' is-active' : ''}`}
          onClick={() => onToggleCustom(source.id)}
          aria-label={isCustom ? t('news.removeNamed', { name: source.name }) : t('news.addNamed', { name: source.name })}
          aria-pressed={isCustom}
          title={isCustom ? t('news.removeFromCustom') : t('news.addToCustom')}
        >
          <Star size={13} aria-hidden="true" fill={isCustom ? 'currentColor' : 'none'} />
        </button>
      </div>
    )
  }

  return (
    <aside className="news-dashboard__manager" aria-label={language === 'zh' ? '管理新闻来源' : 'Manage news sources'}>
      <div className="news-dashboard__manager-header">
        <span>{t('news.sourceManager')}</span>
        <small className="news-dashboard__key">
          <Check size={14} aria-hidden />{language === 'zh' ? '已启用' : 'Enabled'}
          <Star size={14} aria-hidden />{language === 'zh' ? '收藏到自选' : 'Add to Custom'}
        </small>
        <div className="news-dashboard__density" aria-label="News density">
          {(['comfortable', 'compact'] as const).map((d) => (
            <button
              key={d}
              type="button"
              className={density === d ? 'is-active' : undefined}
              onClick={() => onDensityChange(d)}
            >
              {t(densityLabelKeys[d])}
            </button>
          ))}
        </div>
      </div>

      {(Object.entries(grouped) as [NewsCategory, NewsSource[]][]).map(([cat, catSources]) => (
        catSources.length ? (
          <div key={cat} data-category={cat} className="news-dashboard__source-group">
            <p className="news-dashboard__source-group-label">{t(CATEGORY_GROUP_LABEL_KEYS[cat])}</p>
            <div className="news-dashboard__source-grid">
              {catSources.map(renderSourceButton)}
            </div>
          </div>
        ) : null
      ))}
    </aside>
  )
}

// ─── Main dashboard ────────────────────────────────────────────────────────────
// Keep all sources mounted for drag sorting, lazy loading and independent
// reading positions. Only this control re-renders during a trackpad swipe.
function SourcePager({ rail, count }: { rail: RefObject<HTMLDivElement | null>; count: number }) {
  const { t } = useI18n()
  const [range, setRange] = useState({ start: 0, end: count })
  const pageWidth = useRef(0)
  // The rail is a later sibling, so wait for the entire tree to commit.
  useEffect(() => {
    const grid = rail.current
    const card = grid?.firstElementChild
    if (!grid || !card || typeof ResizeObserver === 'undefined') return
    const measure = () => {
      const gap = parseFloat(getComputedStyle(grid).columnGap) || 0
      const step = card.getBoundingClientRect().width + gap
      if (!step || !grid.clientWidth) return
      const columns = Math.max(1, Math.round((grid.clientWidth + gap) / step))
      pageWidth.current = columns * step
      const start = Math.max(0, Math.min(count - columns, Math.round(grid.scrollLeft / step)))
      const end = Math.min(start + columns, count)
      setRange(prev => prev.start === start && prev.end === end ? prev : { start, end })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(grid)
    observer.observe(card)
    grid.addEventListener('scroll', measure, { passive: true })
    return () => {
      observer.disconnect()
      grid.removeEventListener('scroll', measure)
    }
  }, [rail, count])

  if (range.end - range.start >= count) return null
  const move = (direction: number) => {
    // The last group may overlap the previous one. Going back must return
    // to the same group, even after a partial trackpad swipe.
    const position = range.start / (range.end - range.start)
    const target = direction > 0 ? Math.floor(position) + 1 : Math.ceil(position) - 1
    rail.current?.scrollTo({ left: target * pageWidth.current })
  }
  return (
    <div className="news-dashboard__pager" data-auth-preview-allowed="true">
      <button type="button" aria-label={t('news.previousSources')} disabled={!range.start} onClick={() => move(-1)}>
        <ChevronLeft size={16} aria-hidden="true" />
      </button>
      <span aria-live="polite">{range.start + 1}{range.end > range.start + 1 && '–' + range.end} / {count}</span>
      <button type="button" aria-label={t('news.nextSources')} disabled={range.end === count} onClick={() => move(1)}>
        <ChevronRight size={16} aria-hidden="true" />
      </button>
    </div>
  )
}

const NewsDashboard = () => {
  const { t } = useI18n()
  const [sources, setSources] = useState<NewsSource[]>([])
  const [sourceStates, setSourceStates] = useState<Record<string, SourceState>>({})
  const [preferences, setPreferences] = useState<NewsPreferences>(() => readNewsPreferences())
  const [sourcesLoading, setSourcesLoading] = useState(true)
  const [sourcesError, setSourcesError] = useState<string | null>(null)
  const [sourcesAttempt, setSourcesAttempt] = useState(0)
  const rail = useRef<HTMLDivElement>(null)
  const [manageOpen, setManageOpen] = useState(false)
  const [refreshingAll, setRefreshingAll] = useState(false)

  const persistPreferences = useCallback((next: NewsPreferences) => {
    setPreferences(next)
    writeNewsPreferences(next)
  }, [])

  const orderedSources = useMemo(() => mergeSourceOrder(sources, preferences), [preferences, sources])
  const enabledSourceIds = useMemo(() => new Set(preferences.enabledSourceIds), [preferences.enabledSourceIds])
  const customSourceIds = useMemo(() => new Set(preferences.customSourceIds), [preferences.customSourceIds])
  const visibleSources = useMemo(
    () => {
      if (preferences.selectedCategory === 'custom') {
        const map = new Map(sources.map((s) => [s.id, s]))
        return preferences.customSourceIds
          .map((id) => map.get(id))
          .filter((s): s is NewsSource => Boolean(s))
      }
      return orderedSources.filter((source) => {
        if (!enabledSourceIds.has(source.id)) return false
        if (preferences.selectedCategory === 'all') return true
        return source.category === preferences.selectedCategory
      })
    },
    [enabledSourceIds, orderedSources, preferences.selectedCategory, preferences.customSourceIds, sources],
  )

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { delay: 300, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const handleDragEnd = useCallback(({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return
    const activeId = String(active.id)
    const overId = String(over.id)
    const currentIds = visibleSources.map((s) => s.id)
    const oldIndex = currentIds.indexOf(activeId)
    const newIndex = currentIds.indexOf(overId)
    if (oldIndex === -1 || newIndex === -1) return
    const newOrder = arrayMove(currentIds, oldIndex, newIndex)

    if (preferences.selectedCategory === 'custom') {
      const next: NewsPreferences = { ...preferences, customSourceIds: newOrder }
      setPreferences(next)
      writeNewsPreferences(next)
      return
    }

    // For all/category tabs: write back to global sourceOrder.
    // Replace the positions of the visible source ids in the existing order.
    const visibleSet = new Set(currentIds)
    const baseOrder = orderedSources.map((s) => s.id)
    let cursor = 0
    const merged = baseOrder.map((id) => {
      if (visibleSet.has(id)) {
        const replacement = newOrder[cursor]
        cursor += 1
        return replacement
      }
      return id
    })
    const next: NewsPreferences = { ...preferences, sourceOrder: merged }
    setPreferences(next)
    writeNewsPreferences(next)
  }, [orderedSources, preferences, visibleSources])

  const loadSource = useCallback(async (sourceId: string, latest = false, signal?: AbortSignal) => {
    setSourceStates((prev) => ({ ...prev, [sourceId]: { ...prev[sourceId], loading: true, error: undefined } }))
    try {
      const response = await fetchNewsSource(sourceId, { latest, signal })
      setSourceStates((prev) => ({ ...prev, [sourceId]: { loading: false, response } }))
    } catch (error) {
      if ((error as Error)?.name === 'AbortError') return
      setSourceStates((prev) => ({
        ...prev,
        [sourceId]: { ...prev[sourceId], loading: false, error: error instanceof Error ? error.message : 'Failed to load source' },
      }))
    }
  }, [])

  // Fetch sources list on mount (and again on retry)
  useEffect(() => {
    const controller = new AbortController()
    let active = true
    setSourcesLoading(true)
    void fetchNewsSources(controller.signal)
      .then((nextSources) => {
        if (!active) return
        setSources(nextSources)
        setSourcesError(null)
      })
      .catch((error) => {
        if (active && (error as Error)?.name !== 'AbortError') {
          setSourcesError(error instanceof Error ? error.message : 'Failed to load news sources')
        }
      })
      .finally(() => {
        if (active) setSourcesLoading(false)
      })
    return () => {
      active = false
      controller.abort()
    }
  }, [sourcesAttempt])

  // onVisible: called by IntersectionObserver inside each NewsCard
  const handleCardVisible = useCallback(
    (sourceId: string) => {
      // Only load if we haven't already started loading for this source
      setSourceStates((prev) => {
        if (prev[sourceId]) return prev  // already loading or loaded
        return { ...prev, [sourceId]: { loading: true } }
      })
      void loadSource(sourceId)
    },
    [loadSource],
  )

  const handleRefreshAll = async () => {
    const ids = visibleSources.map((source) => source.id)
    if (!ids.length) return
    setRefreshingAll(true)
    ids.forEach((id) => setSourceStates((prev) => ({ ...prev, [id]: { ...prev[id], loading: true, error: undefined } })))
    try {
      const response = await refreshNewsSources(ids)
      setSourceStates((prev) => {
        const next = { ...prev }
        response.results.forEach((result) => {
          if (result.status === 'error') next[result.id] = { ...next[result.id], loading: false, error: result.error }
          else next[result.id] = { loading: false, response: result }
        })
        return next
      })
    } finally {
      setRefreshingAll(false)
    }
  }

  const toggleSource = (sourceId: string) => {
    const enabled = new Set(preferences.enabledSourceIds)
    if (enabled.has(sourceId)) enabled.delete(sourceId)
    else enabled.add(sourceId)
    persistPreferences({ ...preferences, enabledSourceIds: [...enabled] })
  }

  const toggleCustom = (sourceId: string) => {
    const inCustom = preferences.customSourceIds.includes(sourceId)
    if (inCustom) {
      persistPreferences({
        ...preferences,
        customSourceIds: preferences.customSourceIds.filter((id) => id !== sourceId),
      })
      return
    }
    const enabled = new Set(preferences.enabledSourceIds)
    enabled.add(sourceId)
    persistPreferences({
      ...preferences,
      customSourceIds: [...preferences.customSourceIds, sourceId],
      enabledSourceIds: [...enabled],
    })
  }

  const setCategory = (category: NewsCategoryTab) => {
    if (rail.current) rail.current.scrollLeft = 0
    setManageOpen(false)
    persistPreferences({ ...preferences, selectedCategory: category })
  }

  const setDensity = (density: NewsDensity) => {
    persistPreferences({ ...preferences, density })
  }

  if (sourcesError) {
    return (
      <section className="news-dashboard" aria-label="News">
        <div className="news-dashboard__fatal" title={sourcesError}>
          <WifiOff size={28} aria-hidden="true" />
          <p>{t('news.sourcesFailed')}</p>
          <small>{t('news.sourcesFailedHint')}</small>
          <button
            type="button"
            className="news-dashboard__retry"
            disabled={sourcesLoading}
            onClick={() => {
              setSourcesError(null)
              setSourcesAttempt((value) => value + 1)
            }}
          >
            {t('news.retry')}
          </button>
        </div>
      </section>
    )
  }

  return (
    <section className={`news-dashboard news-dashboard--${preferences.density}`} aria-label="News">
      <div className="news-dashboard__controls">
        <CategoryFilter selected={preferences.selectedCategory} onChange={setCategory} />
        <div className="news-dashboard__actions">
          {!sourcesLoading && !manageOpen && visibleSources.length > 0 && (
            <SourcePager key={preferences.selectedCategory} rail={rail} count={visibleSources.length} />
          )}
          <button
            type="button"
            className="news-dashboard__refresh"
            onClick={handleRefreshAll}
            disabled={sourcesLoading || refreshingAll || visibleSources.length === 0}
          >
            <RefreshCw size={14} aria-hidden="true" className={refreshingAll ? 'is-spinning' : undefined} />
            {t('news.refreshAll')}
          </button>
          <button
            type="button"
            onClick={() => setManageOpen((prev) => !prev)}
            aria-expanded={manageOpen}
            aria-label={t('news.manageSources')}
            disabled={sourcesLoading}
          >
            <Settings2 size={14} aria-hidden="true" />
            {t('news.sources')}
          </button>
        </div>
      </div>

      {manageOpen ? (
        <SourceManager
          sources={orderedSources}
          enabledIds={enabledSourceIds}
          customIds={customSourceIds}
          density={preferences.density}
          onToggle={toggleSource}
          onToggleCustom={toggleCustom}
          onDensityChange={setDensity}
        />
      ) : null}

      {sourcesLoading ? (
        <BrandLoader variant="inline" className="news-dashboard__page-loader" data-testid="news-source-loader" />
      ) : visibleSources.length ? (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          <SortableContext items={visibleSources.map((s) => s.id)} strategy={rectSortingStrategy}>
            <div className="news-dashboard__grid" ref={rail}>
              {visibleSources.map((source, index) => (
                <NewsCard
                  key={source.id}
                  source={source}
                  state={sourceStates[source.id] ?? { loading: true }}
                  density={preferences.density}
                  cardIndex={index}
                  onRefresh={(sourceId) => void loadSource(sourceId, true)}
                  onVisible={handleCardVisible}
                  onManageSources={() => setManageOpen(true)}
                />
              ))}
            </div>
          </SortableContext>
        </DndContext>
      ) : (
        <NewsEmpty onManageSources={() => setManageOpen(true)} />
      )}
    </section>
  )
}

export default NewsDashboard
