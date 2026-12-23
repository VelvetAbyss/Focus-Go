import { LayoutPreview } from './LayoutPreview'
import { widgetTitle } from './widgetCatalog'
import AdaptiveDashboardGrid from './AdaptiveDashboardGrid'
import { reflowDashboardLayout } from './responsiveLayout'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Label } from '@/components/ui/label'
import { GridLayout, useContainerWidth } from 'react-grid-layout'
import { absoluteStrategy } from 'react-grid-layout/core'
import { dashboardRepo } from '../../data/repositories/dashboardRepo'
import { getDashboardCards, type DashboardCard } from './registry'
import { useDashboardGridEdit } from './useDashboardGridEdit'
import type { DashboardLayoutItem } from '../../data/models/types'
import { useLocation, useSearchParams } from 'react-router-dom'
import DashboardHeader, { type DashboardPage as DashboardPageKind } from './DashboardHeader'
import HangingNotes from './hanging-notes/HangingNotes'
import { appendViewWidget, readCustomViews, saveCustomViews, uniqueViewName, viewNameError, type CustomView } from './customViews'
import { Input } from '@/components/ui/input'
import { Dialog as ViewDialog, DialogContent, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog'
import { getLifeCards } from './registry'
import { useLifeI18n } from '../life/lifeI18n'
import DashboardSkeleton from './DashboardSkeleton'
import { useI18n } from '../../shared/i18n/useI18n'
import {
  CURRENT_DASHBOARD_LAYOUT_VERSION,
  DEFAULT_DASHBOARD_HIDDEN_CARD_IDS,
  DEFAULT_DASHBOARD_LAYOUT_ITEMS,
  DEFAULT_DASHBOARD_THEME_OVERRIDE,
} from '../../data/defaultDashboardLayout'
import { usePremiumGate } from '../premium/PremiumProvider'
import { useLabs } from '../labs/LabsContext'
import { initialDashboardPage, rememberManualPage } from './autoPage'
import { readLayoutLocked, writeLayoutLocked } from '../../shared/prefs/dashboardLayoutLock'
import { syncedPreferencesRepo, SYNCED_PREFERENCES_UPDATED_EVENT } from '../../data/repositories/syncedPreferencesRepo'
import { DiscoveryNewBadge } from '../../shared/ui/DiscoveryNewBadge'
import { markDiscoveryNewTargetSeen } from '../../shared/discovery/discoveryNewTargetActions'
import { DASHBOARD_CARD_DISCOVERY_TARGET_BY_ID } from '../../shared/discovery/newTargets'

const NewsDashboard = lazy(() => import('../news/NewsDashboard'))
const CustomDashboard = lazy(() => import('./CustomDashboard'))
const LifeDashboard = lazy(() => import('../life/LifeDashboard'))

const DashboardPage = () => {
  const { t, language } = useI18n()
  const [navigationHost, setNavigationHost] = useState<HTMLDivElement | null>(null)
  const { ready: labsReady, catalog: labsCatalog } = useLabs()
  const translationInstalled = labsCatalog.some(item => item.featureKey === 'translation' && item.state === 'installed')
  const [symbolicError, setSymbolicError] = useState('')
  const symbolicAdding = useRef(false)
  const { t: lifeT } = useLifeI18n()
  const zh = language === 'zh'
  const { canUse, openUpgradeModal } = usePremiumGate()
  const [views, setViews] = useState(readCustomViews)
  const { state } = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const [selectedViewId, setSelectedViewId] = useState(() => searchParams.get('view') ?? '')
  const [page, setPage] = useState<DashboardPageKind>(() => {
    if (views.some(view => view.id === selectedViewId)) return 'custom'
    const saved = state?.dashboardDay === new Date().toDateString() && state.dashboardPage
    if (saved === 'life' || saved === 'news' || saved === 'main') return saved
    return initialDashboardPage()
  })
  const [newView, setNewView] = useState<CustomView | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [editorSession, setEditorSession] = useState(0)
  const [createName, setCreateName] = useState('')
  const [createTemplate, setCreateTemplate] = useState('blank')
  const [createError, setCreateError] = useState('')
  const [customDirty, setCustomDirty] = useState(false)
  const [pendingSwitch, setPendingSwitch] = useState<(() => void) | null>(null)
  const switchSafely = (action: () => void) => { if (customDirty) setPendingSwitch(() => action); else action() }
  const selectedView = newView ?? views.find(view => view.id === selectedViewId)
  const selectPage = (next: DashboardPageKind) => switchSafely(() => {
    setNewView(null); setCustomDirty(false); setPage(next)
    // A page picked by hand wins over the automatic choice until tomorrow.
    if (next === 'main' || next === 'life') rememberManualPage(next)
  })
  const selectView = (id: string) => switchSafely(() => { setNewView(null); setCustomDirty(false); setSelectedViewId(id); setPage('custom') })
  const storeViews = (next: CustomView[]) => { saveCustomViews(next); setViews(next) }
  const requestNewView = () => switchSafely(() => {
    // Discard before opening the form. Cancelling it must not resurrect a discarded draft.
    if (newView) {
      setNewView(null)
      setSelectedViewId('')
      setPage('main')
    } else if (customDirty) {
      setEditorSession(session => session + 1)
    }
    setCreateName(uniqueViewName(zh ? '我的视图' : 'My view', views))
    setCreateTemplate('blank')
    setCreateError('')
    setCreateOpen(true)
  })
  const createView = () => {
    const issue = viewNameError(createName, views)
    if (issue) { setCreateError(zh ? (issue === 'duplicate' ? '已有同名视图，请换个名字。' : '请输入 1–40 个字符。') : (issue === 'duplicate' ? 'This name already exists.' : 'Enter 1–40 characters.')); return }
    const templateCards = createTemplate === 'life' ? getLifeCards(lifeT) : getDashboardCards()
    const items = createTemplate === 'blank' ? [] : createTemplate === 'main' ? structuredClone(layout) : templateCards.reduce<DashboardLayoutItem[]>((items, card) => appendViewWidget(items, card.id, Math.max(3, Math.round(card.defaultSize.w / 2)), card.defaultSize.h), [])
    const view = { id: crypto.randomUUID(), name: createName.trim(), items }
    setNewView(view); setSelectedViewId(view.id); setPage('custom'); setCreateOpen(false)
  }
  const [layout, setLayout] = useState<DashboardLayoutItem[]>([])
  const [hiddenCardIds, setHiddenCardIds] = useState<string[]>([])
  const { width, containerRef, mounted } = useContainerWidth({ initialWidth: window.innerWidth })
  const isMobile = width < 1120
  const columns = isMobile ? 4 : 12
  const [requestedLayoutEdit, setLayoutEdit] = useState(() => !readLayoutLocked())
  const layoutEdit = requestedLayoutEdit && !isMobile && page !== 'news'
  const fixedPage = page === 'main' || page === 'life' || page === 'news'
  const previousPage = useRef(page)
  useEffect(() => {
    // Remember a tab switch in this history entry only. A fresh visit still uses autoPage.
    const switched = previousPage.current !== page
    previousPage.current = page
    const next = new URLSearchParams(searchParams)
    if (page === 'custom' && !newView) next.set('view', selectedViewId)
    else next.delete('view')
    if (!switched && next.toString() === searchParams.toString()) return
    setSearchParams(next, { replace: true, state: fixedPage ? { dashboardPage: page, dashboardDay: new Date().toDateString() } : undefined })
  }, [page, fixedPage, selectedViewId, newView, searchParams, setSearchParams])
  const widgetsPanelOpen = searchParams.get('widgetsPanel') === '1'
  const [hideTarget, setHideTarget] = useState<{ id: string; open: boolean } | null>(null)
  const [hideError, setHideError] = useState(false)
  const [hideSubmitting, setHideSubmitting] = useState(false)
  const [layoutLoaded, setLayoutLoaded] = useState(false)
  const layoutSnapshotRef = useRef<{ layout: DashboardLayoutItem[]; hiddenCardIds: string[] }>({
    layout: [],
    hiddenCardIds: [],
  })

  const responsiveLayout = useMemo(() => reflowDashboardLayout(layout, width, columns), [layout, width, columns])

  const toggleLayoutEdit = useCallback(() => {
    if (isMobile) return
    if (!canUse('dashboard.custom-layout').allowed) {
      openUpgradeModal('button', 'dashboard.custom-layout')
      return
    }
    const next = !requestedLayoutEdit
    setLayoutEdit(next)
    if (!next && widgetsPanelOpen) {
      const params = new URLSearchParams(searchParams)
      params.delete('widgetsPanel')
      setSearchParams(params, { replace: true, state })
    }
    writeLayoutLocked(!next)
    void syncedPreferencesRepo.persistFromLocal()
  }, [canUse, isMobile, openUpgradeModal, requestedLayoutEdit, searchParams, setSearchParams, state, widgetsPanelOpen])

  const toggleWidgetsPanel = useCallback(() => {
    if (!widgetsPanelOpen && !canUse('dashboard.extra-widgets').allowed) {
      openUpgradeModal('button', 'dashboard.extra-widgets')
      return
    }
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      if (widgetsPanelOpen) next.delete('widgetsPanel')
      else next.set('widgetsPanel', '1')
      return next
    }, { state })
  }, [canUse, openUpgradeModal, setSearchParams, state, widgetsPanelOpen])

  useEffect(() => {
    const handleSyncedPreferencesUpdated = () => setLayoutEdit(!readLayoutLocked())
    window.addEventListener(SYNCED_PREFERENCES_UPDATED_EVENT, handleSyncedPreferencesUpdated)
    return () => window.removeEventListener(SYNCED_PREFERENCES_UPDATED_EVENT, handleSyncedPreferencesUpdated)
  }, [])

  const gridEdit = useDashboardGridEdit({
    layout: responsiveLayout,
    enabled: layoutEdit,
    cols: columns,
    rowHeight: 60,
    margin: [18, 18] as [number, number],
    padding: [18, 18] as [number, number],
    width: Math.max(width, 1),
    minW: isMobile ? 2 : 2,
    minH: 2,
    onUpdate: setLayout,
    onCommit: (finalLayout) => {
      void persistLayout(finalLayout, hiddenCardIds)
    },
  })

  useEffect(() => {
    if (gridEdit.activeId) return
    layoutSnapshotRef.current = { layout, hiddenCardIds }
  }, [hiddenCardIds, layout, gridEdit.activeId])

  const cards = useMemo(() => getDashboardCards().filter(card => card.id !== 'translation' || translationInstalled), [translationInstalled])
  const cardsById = useMemo(() => new Map(cards.map((card) => [card.id, card])), [cards])
  const visibleCards = useMemo(
    () => layout.map((item) => cardsById.get(item.key)).filter((card): card is NonNullable<typeof card> => Boolean(card)),
    [layout, cardsById]
  )

  const persistLayout = useCallback(
    async (nextLayout: DashboardLayoutItem[], nextHiddenCardIds: string[]) => {
      setLayout(nextLayout)
      setHiddenCardIds(nextHiddenCardIds)
      const stored = await dashboardRepo.get()
      const themeOverride = stored?.themeOverride ?? null
      await dashboardRepo.upsert({
        items: nextLayout,
        hiddenCardIds: nextHiddenCardIds,
        themeOverride,
        layoutVersion: CURRENT_DASHBOARD_LAYOUT_VERSION,
      })
    },
    []
  )

  const appendCardToEnd = useCallback(
    (cardId: string, nextLayout: DashboardLayoutItem[]) => {
      const card = cardsById.get(cardId)
      if (!card) return nextLayout
      if (nextLayout.some((item) => item.key === cardId)) return nextLayout
      const maxY = nextLayout.reduce((max, item) => Math.max(max, item.y + item.h), 0)
      return [
        ...nextLayout,
        {
          key: cardId,
          x: 0,
          y: maxY,
          w: card.defaultSize.w,
          h: card.defaultSize.h,
        },
      ]
    },
    [cardsById]
  )

  useEffect(() => {
    if (!labsReady) return
    const allowed = new Set(cards.map((card) => card.id))
    const registryDefaultHidden = cards.filter((card) => card.defaultVisible === false).map((card) => card.id)

    dashboardRepo.get().then((stored) => {
      const storedVersion = stored?.layoutVersion ?? 0
      const isStale = storedVersion < CURRENT_DASHBOARD_LAYOUT_VERSION
      if (stored?.items?.length && !isStale) {
        const visibleKeySet = new Set(stored.items.map((item) => item.key))
        const storedHidden = stored.hiddenCardIds ?? []
        const storedHiddenSet = new Set(storedHidden)
        const defaultHiddenForMissing = registryDefaultHidden.filter(
          (id) => !visibleKeySet.has(id) && !storedHiddenSet.has(id)
        )
        const hidden = Array.from(new Set([...storedHidden, ...defaultHiddenForMissing])).filter((id) => allowed.has(id))
        const hiddenSet = new Set(hidden)
        const next = stored.items.filter((item) => allowed.has(item.key) && !hiddenSet.has(item.key))
        const existingKeys = new Set(next.map((item) => item.key))
        hidden.forEach((id) => existingKeys.add(id))
        const maxY = next.reduce((max, item) => Math.max(max, item.y + item.h), 0)
        let cursorY = maxY

        const missing = cards
          .filter((card) => !existingKeys.has(card.id))
          .map((card) => {
            const item = {
              key: card.id,
              x: 0,
              y: cursorY,
              w: card.defaultSize.w,
              h: card.defaultSize.h,
            }
            cursorY += card.defaultSize.h
            return item
          })
        const merged = [...next, ...missing]
        const hasInvalidVisible = stored.items.some((item) => hiddenSet.has(item.key))
        const hiddenChanged = (stored.hiddenCardIds ?? []).length !== hidden.length

        if (missing.length > 0 || hasInvalidVisible || hiddenChanged) {
          void dashboardRepo.upsert({
            items: merged,
            hiddenCardIds: hidden,
            themeOverride: stored.themeOverride ?? null,
            layoutVersion: CURRENT_DASHBOARD_LAYOUT_VERSION,
          })
        }
        setLayout(merged)
        setHiddenCardIds(hidden)
        setLayoutLoaded(true)
        return
      }
      const hidden = Array.from(new Set([...DEFAULT_DASHBOARD_HIDDEN_CARD_IDS, ...registryDefaultHidden])).filter((id) =>
        allowed.has(id)
      )
      const hiddenSet = new Set(hidden)
      const next = DEFAULT_DASHBOARD_LAYOUT_ITEMS.filter((item) => allowed.has(item.key) && !hiddenSet.has(item.key))
      const existingKeys = new Set(next.map((item) => item.key))
      hidden.forEach((id) => existingKeys.add(id))
      const maxY = next.reduce((max, item) => Math.max(max, item.y + item.h), 0)
      let cursorY = maxY
      const missing = cards
        .filter((card) => !existingKeys.has(card.id))
        .map((card) => {
          const item = {
            key: card.id,
            x: 0,
            y: cursorY,
            w: card.defaultSize.w,
            h: card.defaultSize.h,
          }
          cursorY += card.defaultSize.h
          return item
        })
      const fallback = [...next, ...missing]

      setLayout(fallback)
      setHiddenCardIds(hidden)
      setLayoutLoaded(true)
      dashboardRepo.upsert({
        items: fallback,
        hiddenCardIds: hidden,
        themeOverride: isStale ? (stored?.themeOverride ?? DEFAULT_DASHBOARD_THEME_OVERRIDE) : DEFAULT_DASHBOARD_THEME_OVERRIDE,
        layoutVersion: CURRENT_DASHBOARD_LAYOUT_VERSION,
      })
    })
  }, [cards, labsReady])

  useEffect(() => {
    const id = searchParams.get('symbolicWidget')
    if (!id || !['bazi','astrology','tarot'].includes(id) || !layoutLoaded || !labsReady || symbolicAdding.current) return
    if (!labsCatalog.some(item => item.featureKey === id && item.state === 'installed')) return
    symbolicAdding.current = true
    const next = appendCardToEnd(id, layout)
    const visible = next === layout && !hiddenCardIds.includes(id)
    const saved = visible ? Promise.resolve() : persistLayout(next, hiddenCardIds.filter(key => key !== id))
    void saved.then(() => {
      setPage('main')
      setSearchParams(prev => {
        const params = new URLSearchParams(prev)
        params.delete('symbolicWidget')
        params.delete('view')
        return params
      }, { replace: true, state: { dashboardPage: 'main', dashboardDay: new Date().toDateString() } })
    }).catch(() => { setSymbolicError(zh ? '组件布局未能保存，请刷新后重试。' : 'Widget layout could not be saved. Refresh and retry.') })
  }, [searchParams, layoutLoaded, labsReady, labsCatalog, layout, hiddenCardIds, appendCardToEnd, persistLayout, setSearchParams, zh])

  // Keep the name and the originating switch through the dialog's exit animation.
  const canShowWidget = (card: DashboardCard) =>
    !card.featureKey || labsCatalog.some(item => item.featureKey === card.featureKey && item.state === 'installed')
  const hideCardInfo = hideTarget && cardsById.get(hideTarget.id)
  const hideName = hideCardInfo ? widgetTitle(hideCardInfo, zh) : ''
  const requiresInstall = hideCardInfo && !canShowWidget(hideCardInfo)
  const closeHideDialog = () => setHideTarget(target => target && { ...target, open: false })

  const hideCard = async () => {
    if (!hideTarget?.open || hideSubmitting || layout.length <= 1) return
    const nextLayout = layout.filter(item => item.key !== hideTarget.id)
    const nextHidden = hiddenCardIds.includes(hideTarget.id) ? hiddenCardIds : [...hiddenCardIds, hideTarget.id]
    setHideSubmitting(true)
    setHideError(false)
    try {
      await persistLayout(nextLayout, nextHidden)
      closeHideDialog()
    } catch {
      setLayout(layout)
      setHiddenCardIds(hiddenCardIds)
      setHideError(true)
    } finally {
      setHideSubmitting(false)
    }
  }

  const showCard = useCallback(
    async (cardId: string) => {
      const nextLayout = appendCardToEnd(cardId, layout)
      const nextHidden = hiddenCardIds.filter((id) => id !== cardId)
      await persistLayout(nextLayout, nextHidden)
    },
    [appendCardToEnd, hiddenCardIds, layout, persistLayout]
  )

  const handleWidgetToggle = useCallback(
    (cardId: string, visible: boolean) => {
      if (visible) {
        if (!canUse('dashboard.extra-widgets').allowed) {
          openUpgradeModal('button', 'dashboard.extra-widgets')
          return
        }
        void showCard(cardId)
        return
      }
      if (layout.length <= 1) return
      setHideError(false)
      setHideTarget({ id: cardId, open: true })
    },
    [canUse, layout.length, openUpgradeModal, showCard]
  )

  return (
    <main className={`dashboard${fixedPage ? ' dashboard--fixed' : ''}${layoutLoaded ? ' is-layout-loaded' : ''}`} ref={containerRef} aria-label={t('dashboard.page')}>
        <DashboardHeader
          compactLayout={isMobile}
          navigationHost={fixedPage && isMobile ? navigationHost : null}
          layoutEdit={layoutEdit}
          widgetsPanelOpen={widgetsPanelOpen}
          onToggleLayoutEdit={toggleLayoutEdit}
          onToggleWidgetsPanel={toggleWidgetsPanel}
          layoutEditLocked={!canUse('dashboard.custom-layout').allowed}
          widgetsLocked={!canUse('dashboard.extra-widgets').allowed}
          page={page}
          onSetPage={selectPage}
          customViews={newView ? [...views, newView] : views}
          selectedViewId={selectedViewId}
          onSelectView={selectView}
          onCreateView={requestNewView}
        />

        <HangingNotes />
        {fixedPage && isMobile && <div ref={setNavigationHost} className="dashboard-bottom-navigation" />}

        <div aria-live="polite" aria-atomic="true">
        </div>

        {page === 'custom' && selectedView && <Suspense fallback={<DashboardSkeleton columns={columns} rowHeight={60} margin={18} />}><CustomDashboard key={`${selectedView.id}:${editorSession}`} view={selectedView} views={views} isNew={Boolean(newView)} onDirtyChange={setCustomDirty}
          onSave={view => { storeViews(views.some(v => v.id === view.id) ? views.map(v => v.id === view.id ? view : v) : [...views, view]); setNewView(null); setCustomDirty(false) }}
          onCopy={view => { storeViews([...views, view]); setSelectedViewId(view.id) }}
          onDelete={() => { storeViews(views.filter(view => view.id !== selectedView.id)); setSelectedViewId(''); setPage('main'); setCustomDirty(false) }}
          onCancel={() => { setNewView(null); setPage('main'); setCustomDirty(false) }} /></Suspense>}
        <ViewDialog open={createOpen} onOpenChange={setCreateOpen}>
          <DialogContent
            closeLabel={zh ? '关闭' : 'Close'}
            onCloseAutoFocus={event => {
              event.preventDefault()
              const target = newView ? '.custom-view__heading input' : '.dash-toolbar__add'
              document.querySelector<HTMLElement>(target)?.focus()
            }}
          >
            <DialogTitle className="pr-8">{zh ? '新建视图' : 'New view'}</DialogTitle>
            <DialogDescription>{zh ? '每个视图都有独立的组件布局。' : 'Each view has its own widget layout.'}</DialogDescription>
            <form className="custom-view__create" onSubmit={event => { event.preventDefault(); createView() }}>
              <label className="widget-view-field" htmlFor="new-view-name">{zh ? '视图名字' : 'View name'}</label>
              <Input id="new-view-name" autoFocus maxLength={40} value={createName}
                aria-invalid={Boolean(createError)} aria-describedby={createError ? 'view-name-error' : undefined}
                onChange={event => { setCreateName(event.target.value); setCreateError('') }} />
              {createError && <p id="view-name-error" role="alert" className="custom-view__error">{createError}</p>}
              <label className="widget-view-field" htmlFor="view-template">{zh ? '从哪里开始' : 'Start from'}</label>
              <select id="view-template" value={createTemplate} onChange={event => setCreateTemplate(event.target.value)}>
                <option value="blank">{zh ? '空白视图' : 'Blank view'}</option>
                <option value="main">{zh ? '复制当前专注布局' : 'Current Focus layout'}</option>
                <option value="life">{zh ? '生活' : 'Life'}</option>
              </select>
              <div className="widget-view-footer">
                <small>{zh ? '下一步可添加组件' : 'Add widgets in the next step'}</small>
                <Button type="submit">{zh ? '创建视图' : 'Create view'}</Button>
              </div>
            </form>
          </DialogContent>
        </ViewDialog>
        <ViewDialog open={Boolean(pendingSwitch)} onOpenChange={open => { if (!open) setPendingSwitch(null) }}>
          <DialogContent
            className="max-w-md"
            closeLabel={zh ? '关闭' : 'Close'}
            onCloseAutoFocus={event => {
              event.preventDefault()
              // A fast Escape may already have returned focus from the next dialog.
              if (createOpen || document.activeElement !== document.body) return
              const editor = document.querySelector<HTMLInputElement>('.custom-view__heading input')
              const selected = document.querySelector<HTMLElement>('.dash-toolbar__select.is-active, .dash-toolbar__tab[aria-selected="true"]')
              const target = editor ?? selected
              target?.focus()
            }}
          >
            <DialogTitle className="pr-8">{zh ? '放弃未保存的修改？' : 'Discard unsaved changes?'}</DialogTitle>
            <DialogDescription>
              {newView
                ? (zh ? '新视图还未保存，放弃后将无法恢复。' : 'This new view has not been saved. Discarding it will remove the draft.')
                : (zh ? '放弃后将保留上次保存的视图。' : 'Your view will keep its last saved layout and name.')}
            </DialogDescription>
            <DialogFooter className="gap-y-2">
              <Button onClick={() => setPendingSwitch(null)}>{zh ? '继续编辑' : 'Keep editing'}</Button>
              <Button variant="outline" onClick={() => { pendingSwitch?.(); setPendingSwitch(null); setCustomDirty(false) }}>{zh ? '放弃修改' : 'Discard changes'}</Button>
            </DialogFooter>
          </DialogContent>
        </ViewDialog>

        <Suspense fallback={<DashboardSkeleton columns={columns} rowHeight={60} margin={18} />}>
          {page === 'life' && <LifeDashboard layoutEdit={layoutEdit} widgetsPanelOpen={widgetsPanelOpen} />}
          {page === 'news' && <NewsDashboard />}
        </Suspense>

        {symbolicError && <p role="alert">{symbolicError}</p>}
        {/* Main dashboard */}
        {page === 'main' && widgetsPanelOpen && (
          <div className="dashboard-widgets-anchor">
            <section id="dashboard-widgets" className="dashboard-widgets" aria-label={t('dashboard.manageVisibility')}>
              {cards.filter(card => canShowWidget(card) || layout.some(item => item.key === card.id)).map((card) => {
                const visible = layout.some((item) => item.key === card.id)
                const disableHide = visible && layout.length <= 1
                const switchId = `widget-toggle-${card.id}`
                return (
                  <div key={card.id} className="dashboard-widgets__row">
                    <Label htmlFor={switchId} className="dashboard-widgets__title">
                      {widgetTitle(card, zh)}
                    </Label>
                    <Switch
                      id={switchId}
                      checked={visible}
                      disabled={disableHide}
                      onCheckedChange={(checked) => handleWidgetToggle(card.id, checked)}
                      aria-label={t('dashboard.toggleVisibility', { name: widgetTitle(card, zh) })}
                    />
                  </div>
                )
              })}
            </section>
          </div>
        )}

        {page === 'main' && mounted && !layoutLoaded && (
          <DashboardSkeleton columns={columns} rowHeight={60} margin={18} />
        )}

        {page === 'main' && mounted && layoutLoaded && <div className="dashboard-view-surface" hidden={layoutEdit}><AdaptiveDashboardGrid layout={layout} cards={cards} columns={12} label={zh ? '专注组件' : 'Focus widgets'} /></div>}
        {page === 'main' && mounted && layoutLoaded && layoutEdit && (
          <div className="dashboard-layout-editor" aria-label={zh ? '编辑布局工作区' : 'Layout editor'}>
          <GridLayout
            className={`dashboard__grid${layoutEdit ? ' dashboard__grid--edit-mode' : ''}`}
            layout={responsiveLayout.map((item) => ({
              i: item.key,
              x: item.x,
              y: item.y,
              w: item.w,
              h: item.h,
              minW: isMobile ? 2 : 2,
              minH: 2,
              maxW: columns,
            }))}
            gridConfig={{
              cols: columns,
              rowHeight: 60,
              margin: [18, 18],
              containerPadding: isMobile ? [6, 12] : [18, 18],
              maxRows: 100,
            }}
            dragConfig={{ enabled: false }}
            resizeConfig={{ enabled: false }}
            positionStrategy={absoluteStrategy}
            width={Math.max(width, 1)}
          >
            {visibleCards.map((card) => (
              (() => {
                const discoveryTarget = DASHBOARD_CARD_DISCOVERY_TARGET_BY_ID[card.id]
                return (
                  <div
                    key={card.id}
                    className={`dashboard__item${layoutEdit ? ' is-layout-edit' : ''}${gridEdit.activeId === card.id ? ' is-dragging' : ''}`}
                    onPointerDownCapture={() => { if (discoveryTarget) markDiscoveryNewTargetSeen(discoveryTarget) }}
                  >
                    <LayoutPreview card={card} rect={responsiveLayout.find(item => item.key === card.id)} />
                    {discoveryTarget ? <DiscoveryNewBadge target={discoveryTarget} className="discovery-new-badge--card" /> : null}
                {layoutEdit && (
                  <>
                    <div
                      className="dashboard__edit-overlay"
                      {...gridEdit.dragProps(card.id)}
                      aria-label={widgetTitle(card, zh)}
                    />
                    <div
                      className="dashboard__resize-handle"
                      {...gridEdit.resizeProps(card.id)}
                    />
                  </>
                )}
                  </div>
                )
              })()
            ))}
          </GridLayout>
          </div>
        )}

        <ViewDialog open={Boolean(hideTarget?.open)} onOpenChange={open => {
          if (!open && !hideSubmitting) closeHideDialog()
        }}>
          <DialogContent
            className="max-w-md"
            closeLabel={zh ? '关闭' : 'Close'}
            onCloseAutoFocus={event => {
              event.preventDefault()
              const toggle = document.getElementById(`widget-toggle-${hideTarget?.id}`)
              const manage = document.querySelector<HTMLButtonElement>('button[aria-controls="dashboard-widgets"]')
              const target = toggle ?? manage
              target?.focus({ preventScroll: true })
            }}
          >
            <DialogTitle className="pr-8">{t('dashboard.hideWidget')}</DialogTitle>
            <DialogDescription>
              {zh ? `从仪表盘隐藏「${hideName}」？` : `Hide “${hideName}” from your dashboard? `}
              {requiresInstall
                ? (zh ? '如需恢复，请先在实验室重新安装。' : 'Reinstall it in Labs before restoring it.')
                : (zh ? '可随时在「管理组件」中恢复。' : 'You can restore it in Manage widgets.')}
            </DialogDescription>
            {hideError && <p role="alert">{zh ? '未能保存布局，请重试。' : 'Could not save the layout. Please try again.'}</p>}
            <DialogFooter className="gap-y-2">
              <Button variant="outline" onClick={closeHideDialog} disabled={hideSubmitting}>
                {t('tasks.cancel')}
              </Button>
              <Button onClick={() => void hideCard()} disabled={hideSubmitting}>
                {t('dashboard.hideWidget')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </ViewDialog>
    </main>
  )
}

export default DashboardPage
