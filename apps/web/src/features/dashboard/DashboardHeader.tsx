import { createPortal } from 'react-dom'
import { useRef, useState } from 'react'
import { Bookmark, BookmarkCheck, Check, LayoutGrid, PencilLine, Plus, RefreshCw } from 'lucide-react'
import { useI18n } from '../../shared/i18n/useI18n'
import { useToday } from '../../shared/hooks/useToday'
import { DiscoveryNewBadge } from '../../shared/ui/DiscoveryNewBadge'
import { markDiscoveryNewTargetSeen } from '../../shared/discovery/discoveryNewTargetActions'
import LiveClock from './LiveClock'
import { ownQuoteIndexForDay, QUOTE_COUNT, quoteForDay, skipToOwnQuote } from './quote/quoteService'
import { newQuoteId, updateQuoteState, useQuoteState } from './quote/useQuoteState'
import { cleanOwnQuote, MAX_OWN_QUOTES } from './quote/quoteStorage'
import QuoteLibraryPopover from './quote/QuoteLibraryPopover'
import TodayNotesLine from '../calendar/dayNotes/TodayNotesLine'
import { lunarDateLabel, lunarFestivalOn, solarTermOn } from './header/chineseDay'
import PremiumMark from '../premium/PremiumMark'
import '../life/life.css'
import './header/dashboard-header.css'
import ActiveIndicator from '../../shared/motion/ActiveIndicator'
import DeskProps from './desk/DeskProps'
import CloudTrain from './header/CloudTrain'
import SpringField from './header/SpringField'
import { ScenicView } from './header/ScenicView'
import { displayFraming } from './header/sceneSettings'
import HeaderSceneControls from './header/HeaderSceneControls'
import { useHeaderScene, useSceneReducedMotion, useWideScenery } from './header/useHeaderScene'
import { useThemeMode } from '../../shared/theme/useThemeMode'

export type DashboardPage = 'main' | 'life' | 'news' | 'custom'

type DashboardHeaderProps = {
  navigationHost?: HTMLElement | null
  compactLayout?: boolean
  customViews?: { id: string; name: string }[]
  selectedViewId?: string
  onSelectView?: (id: string) => void
  onCreateView?: () => void
  layoutEdit: boolean
  widgetsPanelOpen: boolean
  onToggleLayoutEdit: () => void
  onToggleWidgetsPanel: () => void
  layoutEditLocked?: boolean
  widgetsLocked?: boolean
  page?: DashboardPage
  onSetPage?: (page: DashboardPage) => void
}

const pad = (value: number) => String(value).padStart(2, '0')
const dayKeyOf = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`

// A Chinese line breaks only after its punctuation, never inside a phrase;
// other languages come back as one piece and wrap between words as usual.
const quotePhrases = (text: string) => text.match(/[^，。？！；：、]+[，。？！；：、”]*/g) ?? [text]

// "Another quote" holds for the rest of the day, then the day's own line
// returns. Each library keeps its own count.
const QUOTE_SKIP_KEY = 'focusgo.dashboard.quoteSkip'

type QuoteSkip = { day: string; skip: number; mineSkip: number }

const readQuoteSkip = (dayKey: string): QuoteSkip => {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(QUOTE_SKIP_KEY) ?? 'null') as Partial<QuoteSkip> | null
    if (parsed?.day !== dayKey) return { day: dayKey, skip: 0, mineSkip: 0 }
    return {
      day: dayKey,
      skip: Number.isInteger(parsed.skip) ? (parsed.skip as number) : 0,
      mineSkip: Number.isInteger(parsed.mineSkip) ? (parsed.mineSkip as number) : 0,
    }
  } catch {
    return { day: dayKey, skip: 0, mineSkip: 0 }
  }
}

const writeQuoteSkip = (next: QuoteSkip) => {
  try {
    window.localStorage.setItem(QUOTE_SKIP_KEY, JSON.stringify(next))
  } catch {
    // private mode / quota: the skip just won't survive a reload
  }
}

const DashboardHeader = ({
  navigationHost, compactLayout = false, customViews = [], selectedViewId, onSelectView, onCreateView,
  layoutEdit,
  widgetsPanelOpen,
  onToggleLayoutEdit,
  onToggleWidgetsPanel,
  layoutEditLocked = false,
  widgetsLocked = false,
  page = 'main',
  onSetPage,
}: DashboardHeaderProps) => {
  const { language, t } = useI18n()
  const [scene, updateScene] = useHeaderScene()
  const [deskFits, setDeskFits] = useState(true)
  const reducedMotion = useSceneReducedMotion()
  const theme = useThemeMode()
  const trainPalette = scene.palette === 'auto' ? (theme === 'dark' ? 'night' : 'sunset') : scene.palette
  const springPalette = scene.spring.palette === 'auto' ? (theme === 'dark' ? 'night' : 'day') : scene.spring.palette
  const scenery = scene.mode !== 'desk'
  const activeSettings = scene.mode === 'spring' ? scene.spring : scene
  const headerRef = useRef<HTMLElement | null>(null)
  const today = useToday()
  const dayKey = dayKeyOf(today)
  const zh = language === 'zh'
  const weekday = new Intl.DateTimeFormat(zh ? 'zh-CN' : 'en-US', { weekday: 'long' }).format(today)
  const monthName = new Intl.DateTimeFormat('en-US', { month: 'long' }).format(today)
  // One line after the date: weekday, then the lunar day and anything special about it.
  const dayNotes = zh
    ? [`${t('dashboard.lunar')}${lunarDateLabel(today)}`, lunarFestivalOn(today), solarTermOn(today)].filter(
        (note): note is string => Boolean(note),
      )
    : [String(today.getFullYear())]

  const quoteState = useQuoteState()
  const [storedSkip, setStoredSkip] = useState(() => readQuoteSkip(dayKey))
  const quoteSkip = storedSkip.day === dayKey ? storedSkip : { day: dayKey, skip: 0, mineSkip: 0 }
  const saveQuoteSkip = (next: QuoteSkip) => {
    setStoredSkip(next)
    writeQuoteSkip(next)
  }
  const showingOwn = quoteState.library === 'mine'
  const ownIndex = ownQuoteIndexForDay(today, quoteState.mine.length, quoteSkip.mineSkip)
  const ownLine = showingOwn && ownIndex >= 0 ? quoteState.mine[ownIndex] : null
  const quote = showingOwn
    ? ownLine && { key: ownLine.id, content: ownLine.text, author: ownLine.author ?? t('dashboard.quote.self'), original: null }
    : (() => {
        const line = quoteForDay(today, language, quoteSkip.skip)
        return { ...line, key: `${line.id}-${language}` }
      })()
  const canSkip = (showingOwn ? quoteState.mine.length : QUOTE_COUNT) > 1
  const showAnotherQuote = () =>
    saveQuoteSkip(showingOwn ? { ...quoteSkip, mineSkip: quoteSkip.mineSkip + 1 } : { ...quoteSkip, skip: quoteSkip.skip + 1 })
  const showOwnLine = (index: number, count: number) =>
    saveQuoteSkip({ ...quoteSkip, mineSkip: skipToOwnQuote(today, count, index) })
  // A library line can be kept in your own lines, and let go again.
  const keptLine = !showingOwn && quote ? quoteState.mine.find((item) => item.text === cleanOwnQuote(quote.content)) : undefined
  const canKeep = !showingOwn && Boolean(quote) && (Boolean(keptLine) || quoteState.mine.length < MAX_OWN_QUOTES)
  const toggleKeep = () => {
    if (!quote || showingOwn) return
    updateQuoteState((current) =>
      keptLine
        ? { ...current, mine: current.mine.filter((item) => item.id !== keptLine.id) }
        : {
            ...current,
            mine: [...current.mine, { id: newQuoteId(), text: cleanOwnQuote(quote.content), author: quote.author, addedAt: Date.now() }],
          },
    )
  }

  const handleSetPage = (nextPage: DashboardPage) => {
    onSetPage?.(nextPage)
    if (nextPage === 'life') markDiscoveryNewTargetSeen('dashboard-life-tab')
    if (nextPage === 'news') markDiscoveryNewTargetSeen('dashboard-news-tab')
  }

  const showLayoutActions = page !== 'news' && page !== 'custom'
  // Keep the same button available to close a panel opened in a narrower window.
  const manageOnly = compactLayout || (widgetsPanelOpen && !layoutEdit)
  const actionLocked = manageOnly ? widgetsLocked : layoutEditLocked
  const wide = useWideScenery()
  const framing = displayFraming(activeSettings.framing, wide, scene.mode === 'spring')
  const miniature = scenery && framing !== 'custom' && framing !== 'panorama' ? framing : null
  const artwork = scene.mode === 'cloudtrain'
    ? <CloudTrain miniature={!!miniature} panorama={framing === 'panorama'} settings={scene} anchor={scene.sceneAnchor} palette={trainPalette} paused={scene.paused || reducedMotion} />
    : scene.mode === 'spring'
      ? <SpringField settings={scene.spring} palette={springPalette} paused={scene.spring.paused || reducedMotion} />
      : null

  const navigation = onSetPage ? (
          <div className="dash-toolbar__views">
            <ActiveIndicator selector={`:scope [role="tab"][aria-selected="true"], :scope > .is-active`} />
            <div className="dash-toolbar__tabs" role="tablist" aria-label={t('dashboard.views.aria')}>
              <button
                type="button"
                role="tab"
                aria-selected={page === 'main'}
                className="dash-toolbar__tab"
                onClick={() => handleSetPage('main')}
              >
                {t('dashboard.page.focus')}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={page === 'life'}
                className="dash-toolbar__tab"
                onClick={() => handleSetPage('life')}
              >
                {t('dashboard.page.life')}
                <DiscoveryNewBadge target="dashboard-life-tab" />
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={page === 'news'}
                className="dash-toolbar__tab"
                onClick={() => handleSetPage('news')}
              >
                {t('dashboard.page.news')}
                <DiscoveryNewBadge target="dashboard-news-tab" />
              </button>
            </div>
            {customViews.length > 0 ? (
              <select
                className={`dash-toolbar__tab dash-toolbar__select${page === 'custom' ? ' is-active' : ''}`}
                aria-label={t('dashboard.views.mine')}
                title={page === 'custom' ? customViews.find(view => view.id === selectedViewId)?.name : t('dashboard.views.mine')}
                value={page === 'custom' ? selectedViewId : ''}
                onChange={(event) => onSelectView?.(event.target.value)}
              >
                <option value="" disabled>{t('dashboard.views.mine')}</option>
                {customViews.map((view) => <option key={view.id} value={view.id}>{view.name}</option>)}
              </select>
            ) : null}
            {onCreateView ? (
              <button
                type="button"
                className="dash-toolbar__add"
                onClick={onCreateView}
                aria-label={t('dashboard.views.new')}
                title={t('dashboard.views.new')}
              >
                <Plus size={14} aria-hidden="true" />
              </button>
            ) : null}
          </div>
        ) : <span />

  // A masthead to read (the date on the left, the day's line on the right as
  // its epigraph), then a ruled toolbar to operate: the views as tabs on the
  // left, the layout actions on the right (DESIGN.md › Dashboard header).
  return (
    <header
      ref={headerRef}
      className={`app-shell__header dash-header${scenery ? ' dash-header--scenery' : ''}${miniature ? ' dash-header--mini' : ''}`}
      data-header-scene={scene.mode}
      data-scene-framing={scenery ? framing : undefined}
      style={scenery && !miniature ? { minHeight: activeSettings.sceneHeight } : undefined}
    >
      {miniature
        ? <ScenicView shape={miniature} day={dayKey} playing={!activeSettings.paused && !reducedMotion && activeSettings.speed > 0}>{artwork}</ScenicView>
        : artwork}
      <div className="dash-hero dash-hero--notes" style={scenery && !miniature && activeSettings.height > 80 ? { minHeight: activeSettings.height } : undefined}>
        <div className="dash-hero__day">
          <time className="dash-hero__date" dateTime={dayKey}>
            {zh ? (
              <>
                <span className="dash-hero__num">{today.getMonth() + 1}</span>
                <span className="dash-hero__unit">月</span>
                <span className="dash-hero__num">{today.getDate()}</span>
                <span className="dash-hero__unit">日</span>
              </>
            ) : (
              <>
                <span className="dash-hero__month">{monthName}</span>
                <span className="dash-hero__num">{today.getDate()}</span>
              </>
            )}
          </time>
          <div className="dash-hero__meta">
            <span className="dash-hero__weekday">{weekday}</span>
            {dayNotes.map((note) => (
              <span key={note} className="dash-hero__note">
                <span className="dash-hero__sep" aria-hidden="true">·</span>
                {note}
              </span>
            ))}
            <span className="dash-hero__sep" aria-hidden="true">·</span>
            <LiveClock className="dash-hero__time" showSeconds={false} />
          </div>
          <TodayNotesLine dayKey={dayKey} className="dash-hero__day-notes" />
        </div>
        <div className="dash-notes-anchor" aria-hidden="true" />
        <figure className={`dash-hero__quote${quote ? '' : ' dash-hero__quote--empty'}`}>
          {quote ? (
            <blockquote
              key={quote.key}
              className="dash-hero__quote-text"
              title={quote.original
                ? [miniature && quote.content, `${quote.original.content} — ${quote.original.author}`].filter(Boolean).join('\n')
                : quote.content}
            >
              {quotePhrases(`“${quote.content}”`).map((phrase, index) => (
                <span key={index} className="dash-hero__quote-phrase">{phrase}</span>
              ))}
            </blockquote>
          ) : (
            // Your lines are chosen but none written yet: a pencil invitation.
            <p className="dash-hero__quote-text dash-hero__quote-text--empty">{t('dashboard.quote.mineEmpty')}</p>
          )}
          <figcaption className={`dash-hero__quote-by${zh ? ' dash-hero__quote-by--zh' : ''}`}>
            {canSkip ? (
              <button
                type="button"
                className="dash-hero__quote-next"
                onClick={showAnotherQuote}
                aria-label={t('dashboard.quote.next')}
                title={t('dashboard.quote.next')}
              >
                <RefreshCw size={12} aria-hidden="true" />
              </button>
            ) : null}
            {canKeep ? (
              <button
                type="button"
                className={`dash-hero__quote-next dash-hero__quote-keep${keptLine ? ' is-kept' : ''}`}
                onClick={toggleKeep}
                aria-pressed={Boolean(keptLine)}
                aria-label={keptLine ? t('dashboard.quote.kept') : t('dashboard.quote.keep')}
                title={keptLine ? t('dashboard.quote.kept') : t('dashboard.quote.keep')}
              >
                {keptLine ? <BookmarkCheck size={12} aria-hidden="true" /> : <Bookmark size={12} aria-hidden="true" />}
              </button>
            ) : null}
            <QuoteLibraryPopover state={quoteState} onAdded={showOwnLine} />
            {quote ? (
              <span key={quote.key} className="dash-hero__quote-author" title={quote.author}>
                {zh ? `——${quote.author}` : `— ${quote.author}`}
              </span>
            ) : null}
          </figcaption>
        </figure>
      </div>

      <div className="dash-toolbar">
        {navigationHost ? createPortal(navigation, navigationHost) : navigation}

        <div className="dash-toolbar__actions">
          <span className="dash-toolbar__notes-slot" aria-hidden="true"><PencilLine size={17} /></span>
          <HeaderSceneControls wide={wide} framing={framing} scene={scene} update={updateScene} reduced={reducedMotion} deskFits={deskFits} />
          {showLayoutActions ? <>
            {layoutEdit ? (
              <button
                type="button"
                className={`dash-toolbar__action${widgetsPanelOpen ? ' is-active' : ''}`}
                onClick={onToggleWidgetsPanel}
                data-locked={widgetsLocked ? 'true' : 'false'}
                aria-label={t('dashboard.manageVisibility')}
                aria-expanded={widgetsPanelOpen}
                aria-controls={widgetsPanelOpen ? 'dashboard-widgets' : undefined}
              >
                <span>{t('dashboard.manageWidgets')}</span>
                {widgetsLocked ? <PremiumMark /> : null}
              </button>
            ) : null}
            <button
              type="button"
              className={`dash-toolbar__action${layoutEdit ? ' is-primary' : widgetsPanelOpen ? ' is-active' : ''}`}
              onClick={manageOnly ? onToggleWidgetsPanel : onToggleLayoutEdit}
              data-locked={actionLocked ? 'true' : 'false'}
              aria-label={manageOnly ? t('dashboard.manageVisibility') : layoutEdit ? t('dashboard.layoutEdit') : t('dashboard.editLayout')}
              aria-expanded={manageOnly ? widgetsPanelOpen : layoutEdit}
              aria-controls={manageOnly && widgetsPanelOpen ? 'dashboard-widgets' : undefined}
            >
              {layoutEdit ? <Check size={14} aria-hidden="true" /> : <LayoutGrid size={14} aria-hidden="true" />}
              <span>{manageOnly ? t('dashboard.manageWidgets') : layoutEdit ? t('dashboard.done') : t('dashboard.editLayout')}</span>
              {!layoutEdit && actionLocked ? <PremiumMark /> : null}
            </button>
          </> : null}
        </div>
      </div>
      {scene.mode === 'desk' && <DeskProps headerRef={headerRef} viewsInHeader={!navigationHost} onFitChange={setDeskFits} />}
    </header>
  )
}

export default DashboardHeader
