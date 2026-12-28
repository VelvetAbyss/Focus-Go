import { NavLink, useLocation } from 'react-router-dom'
import { useNavigationSound } from '../../shared/sound/useNavigationSound'
import { playInterfaceSound } from '../../shared/sound/interactionSounds'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type Ref } from 'react'
import {
  Search,
  Languages,
  Users,
  ArrowLeftRight,
  Bot,
  Columns3,
  Orbit,
  Layers,
  Beaker,
  CalendarDays,
  Crown,
  Flame,
  House,
  ListTodo,
  MapPinned,
  Notebook,
  NotebookPen,
  PanelLeftClose,
  PanelLeftOpen,
  PanelsTopLeft,
  Settings,
  Sparkles,
  Timer,
  ListTree,
  ShieldCheck,
  type LucideIcon,
} from 'lucide-react'
import { BASE_NAV_ITEMS, ROUTES, type RouteKey } from '../routes/routes'
import SidebarUserPanel from './SidebarUserPanel'
import SyncSafetyStatus from './SyncSafetyStatus'
import ActiveIndicator from '../../shared/motion/ActiveIndicator'
import { useLabs } from '../../features/labs/LabsContext'
import { useLabsI18n } from '../../features/labs/labsI18n'
import { useI18n } from '../../shared/i18n/useI18n'
import type { FeatureKey } from '../../data/models/types'
import { mergeSidebarOrder, moveSidebarOrder, readSidebarOrder, splitSystemItems, writeSidebarOrder } from './sidebarOrder'
import { useIsAdmin } from '../../store/auth'
import SidebarPodcastPlayer from './SidebarPodcastPlayer'
import SidebarWhiteNoise from './SidebarWhiteNoise'
import SidebarFocusTimer from './SidebarFocusTimer'
import SidebarThemeToggle from './SidebarThemeToggle'
import SidebarSoundToggle from './SidebarSoundToggle'
import { transitionSidebar } from './sidebarTransition'
import './sidebar.css'
import { syncedPreferencesRepo, SYNCED_PREFERENCES_UPDATED_EVENT } from '../../data/repositories/syncedPreferencesRepo'
import { DiscoveryNewBadge } from '../../shared/ui/DiscoveryNewBadge'
import { markDiscoveryNewTargetSeen } from '../../shared/discovery/discoveryNewTargetActions'
import { SIDEBAR_DISCOVERY_TARGET_BY_ITEM_ID } from '../../shared/discovery/newTargets'

const PodcastCard = lazy(() => import('../../features/life/cards/PodcastCard'))

// Browsers cache failed module loads for the lifetime of the document.
// Give a reconnect one distinct, Vite-managed entry without reloading the editor.
const retryDragNav = import.meta.glob<typeof import('./SidebarDndNav')>(
  './SidebarDndNav.tsx', { query: '?reconnect' },
)['./SidebarDndNav.tsx']

type SidebarProps = {
  collapsed: boolean
  onToggle: () => void
  drawer?: boolean
  onOpenSearch?: () => void
}

const ICONS: Record<RouteKey, LucideIcon> = {
  dashboard: House,
  timeline: ListTree,
  projects: PanelsTopLeft,
  tasks: ListTodo,
  note: Notebook,
  calendar: CalendarDays,
  trips: MapPinned,
  focus: Timer,
  diary: NotebookPen,
  membership: Crown,
  settings: Settings,
  labs: Beaker,
  admin: ShieldCheck,
}

export type SidebarNavItem = {
  id: string
  to: string
  label: string
  Icon: LucideIcon
  end?: boolean
  extraClassName?: string
}

type StaticSidebarItemProps = {
  item: SidebarNavItem
  collapsed: boolean
}

const StaticSidebarItem = ({ item, collapsed }: StaticSidebarItemProps) => {
  const navigationSound = useNavigationSound(item.to)
  const discoveryTarget = SIDEBAR_DISCOVERY_TARGET_BY_ITEM_ID[item.id]

  return (
    <NavLink
      to={item.to}
      end={item.end}
      aria-label={item.label}
      title={collapsed ? item.label : undefined}
      className={({ isActive }) =>
        `focus-sidebar__item${item.extraClassName ? ` ${item.extraClassName}` : ''}${isActive ? ' is-active' : ''}`
      }
      onClick={(event) => {
        navigationSound(event)
        if (discoveryTarget) markDiscoveryNewTargetSeen(discoveryTarget)
      }}
    >
      <item.Icon size={18} aria-hidden="true" />
      {!collapsed ? <span className="sidebar-reveal">{item.label}</span> : null}
      {discoveryTarget ? <DiscoveryNewBadge target={discoveryTarget} /> : null}
    </NavLink>
  )
}

const StaticSidebarNav = ({
  items,
  collapsed,
  ariaLabel,
  onRequestDragNav,
  navRef,
}: {
  items: SidebarNavItem[]
  collapsed: boolean
  ariaLabel: string
  navRef: Ref<HTMLElement>
  onRequestDragNav: () => void
}) => (
  <nav
    ref={navRef}
    className="focus-sidebar__nav"
    aria-label={ariaLabel}
    onPointerEnter={onRequestDragNav}
    onFocus={onRequestDragNav}
  >
    <ActiveIndicator selector=":scope > .focus-sidebar__item.is-active" />
    {items.map((item) => (
      <StaticSidebarItem key={item.id} item={item} collapsed={collapsed} />
    ))}
  </nav>
)

const Sidebar = ({ collapsed, onToggle, drawer = false, onOpenSearch }: SidebarProps) => {
  const { catalog } = useLabs()
  const i18n = useLabsI18n()
  const { t } = useI18n()
  const [savedOrder, setSavedOrder] = useState<string[]>(() => readSidebarOrder())
  const isAdmin = useIsAdmin()
  const { pathname } = useLocation()
  const [mainNav, setMainNav] = useState<HTMLElement | null>(null)
  const [dragNavReady, setDragNavReady] = useState(false)

  // Sorting is optional. Keep navigation and the current editor mounted if
  // the idle import races a disconnect, and try again after reconnecting.
  const [DragNav, setDragNav] = useState<typeof import('./SidebarDndNav').default | null>(null)
  useEffect(() => {
    if (drawer || !dragNavReady || DragNav) return
    let cancelled = false
    let attempted = false
    let pending = false
    let reconnected = false
    const load = () => {
      if (!navigator.onLine || cancelled) return
      if (pending) {
        reconnected = true
        return
      }
      pending = true
      const retry = attempted
      attempted = true
      const request = retry ? retryDragNav() : import('./SidebarDndNav')
      void request.then(({ default: Nav }) => {
        if (!cancelled) setDragNav(() => Nav)
      }).catch(() => {
        pending = false
        // The online event may arrive just before the failed request settles.
        if (reconnected && !retry) load()
      })
    }
    window.addEventListener('online', load)
    load()
    return () => {
      cancelled = true
      window.removeEventListener('online', load)
    }
  }, [drawer, dragNavReady, DragNav])

  // The static list and the lazy sortable list render different DOM nodes.
  const savedNav = useRef<{ scrollTop: number; href?: string }>({ scrollTop: 0 })
  const navRef = useCallback((nav: HTMLElement | null) => {
    if (!nav) return
    setMainNav(nav)
    const { scrollTop, href } = savedNav.current
    nav.scrollTop = scrollTop
    if (href && document.activeElement === document.body) {
      const links = nav.querySelectorAll<HTMLAnchorElement>('a[href]')
      Array.from(links).find(link => link.href === href)?.focus({ preventScroll: true })
    }
    return () => {
      const active = document.activeElement
      savedNav.current = {
        scrollTop: nav.scrollTop,
        href: active instanceof HTMLAnchorElement && nav.contains(active) ? active.href : undefined,
      }
    }
  }, [])

  const FEATURE_ICONS: Record<FeatureKey, LucideIcon> = {
    crm: Users,
    bazi: Columns3, astrology: Orbit, tarot: Layers,
    translation: Languages,
    'currency-exchange': ArrowLeftRight,
    'habit-tracker': Flame,
    'ai-digest': Sparkles,
    automation: Bot,
    'project-workspace': PanelsTopLeft,
  }

  const FEATURE_ROUTES: Record<FeatureKey, string> = {
    crm: ROUTES.CRM,
    bazi: ROUTES.BAZI, astrology: ROUTES.ASTROLOGY, tarot: ROUTES.TAROT,
    translation: ROUTES.TRANSLATION,
    'currency-exchange': ROUTES.CURRENCY_EXCHANGE,
    'habit-tracker': ROUTES.HABITS,
    'ai-digest': ROUTES.LABS,
    automation: ROUTES.LABS,
    'project-workspace': ROUTES.PROJECTS,
  }

  const navItems = BASE_NAV_ITEMS.map((item) => ({ key: item.key, to: item.to }))

  const featureItems = catalog
    .filter((feature) => !feature.requiresPremium)
    .map((feature) => ({
      id: `feature:${feature.featureKey}`,
      enabled: feature.state === 'installed',
      to: FEATURE_ROUTES[feature.featureKey],
      label: i18n.featureTitles[feature.featureKey] ?? feature.title,
      Icon: FEATURE_ICONS[feature.featureKey],
    }))

  const routeNavItems = useMemo(
    () =>
      navItems.map((item) => ({
        id: `route:${item.key}`,
        to: item.to,
        label: i18n.nav[item.key],
        Icon: ICONS[item.key],
        end: item.to === ROUTES.DASHBOARD,
      })),
    [i18n.nav, navItems],
  )

  const labsItem = useMemo<SidebarNavItem>(
    () => ({
      id: 'route:labs',
      to: ROUTES.LABS,
      label: i18n.nav.labs,
      Icon: Beaker,
    }),
    [i18n.nav.labs],
  )

  const adminItem = useMemo<SidebarNavItem>(
    () => ({
      id: 'route:admin',
      to: ROUTES.ADMIN,
      label: i18n.nav.admin,
      Icon: ShieldCheck,
    }),
    [i18n.nav.admin],
  )

  const visibleItemMap = useMemo(
    () =>
      new Map<string, SidebarNavItem>([
        ...routeNavItems.map((item) => [item.id, item] as const),
        ...featureItems.filter((item) => item.enabled).map((item) => [item.id, item] as const),
        [labsItem.id, labsItem],
        ...(isAdmin ? [[adminItem.id, adminItem] as const] : []),
      ]),
    [adminItem, featureItems, isAdmin, labsItem, routeNavItems],
  )

  const allKnownIds = useMemo(
    () => [
      ...BASE_NAV_ITEMS.map((item) => `route:${item.key}`),
      ...featureItems.map((item) => item.id),
      'route:labs',
      ...(isAdmin ? ['route:admin'] : []),
    ],
    [featureItems, isAdmin],
  )
  const mergedOrder = useMemo(() => mergeSidebarOrder(savedOrder, allKnownIds), [allKnownIds, savedOrder])
  const [orderedVisibleItems, systemItems] = useMemo(() => {
    const { main, system } = splitSystemItems(mergedOrder)
    const resolve = (ids: readonly string[]) =>
      ids.map((id) => visibleItemMap.get(id)).filter((item): item is SidebarNavItem => Boolean(item))
    return [resolve(main), resolve(system)]
  }, [mergedOrder, visibleItemMap])

  const navOrder = orderedVisibleItems.map(item => item.id).join(',')
  useEffect(() => {
    if (!mainNav || drawer) return
    const sidebar = mainNav.closest('aside')
    if (!sidebar) return
    const reveal = () => {
      // In short windows the entire sidebar scrolls instead of the list.
      const scroller = getComputedStyle(mainNav).overflowY === 'visible' ? sidebar : mainNav
      const current = scroller.querySelector<HTMLElement>(':focus')
        ?? mainNav.querySelector<HTMLElement>('.focus-sidebar__item.is-active')
      if (!current || mainNav.querySelector('.is-dragging')) return
      const row = current.getBoundingClientRect(), bounds = scroller.getBoundingClientRect()
      const inset = parseFloat(getComputedStyle(mainNav).scrollPaddingTop) || 0
      if (row.bottom > bounds.bottom - inset) scroller.scrollTop += row.bottom - bounds.bottom + inset
      else if (row.top < bounds.top + inset) scroller.scrollTop -= bounds.top + inset - row.top
    }
    const frame = requestAnimationFrame(reveal)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(reveal)
    observer?.observe(mainNav)
    observer?.observe(sidebar)
    return () => {
      cancelAnimationFrame(frame)
      observer?.disconnect()
    }
  }, [mainNav, drawer, pathname, navOrder])

  const handleOrderChange = (activeId: string, overId: string) => {
    const nextOrder = moveSidebarOrder(mergedOrder, activeId, overId)
    setSavedOrder(nextOrder)
    writeSidebarOrder(nextOrder)
    void syncedPreferencesRepo.persistFromLocal()
  }

  useEffect(() => {
    const refreshSavedOrder = () => setSavedOrder(readSidebarOrder())
    window.addEventListener(SYNCED_PREFERENCES_UPDATED_EVENT, refreshSavedOrder)
    return () => window.removeEventListener(SYNCED_PREFERENCES_UPDATED_EVENT, refreshSavedOrder)
  }, [])

  useEffect(() => {
    if (dragNavReady || typeof window === 'undefined') return
    if ('requestIdleCallback' in window) {
      const idleId = window.requestIdleCallback(() => setDragNavReady(true), { timeout: 4000 })
      return () => window.cancelIdleCallback(idleId)
    }
    const timeoutId = globalThis.setTimeout(() => setDragNavReady(true), 2500)
    return () => globalThis.clearTimeout(timeoutId)
  }, [dragNavReady])

  const mainModulesLabel = t('shell.mainModules')

  return (
    <aside
      className={`focus-sidebar ${collapsed ? 'is-collapsed' : ''}`}
      style={{ width: collapsed ? 80 : 220 }}
    >
      <div className="focus-sidebar__top">
        <div className="focus-sidebar__user focus-sidebar__user--top">
          <SidebarUserPanel collapsed={collapsed} />
        </div>
        <SyncSafetyStatus />
        <SidebarThemeToggle />
        <button
          type="button"
          className="focus-sidebar__toggle"
          onClick={() => {
            playInterfaceSound(collapsed ? 'on' : 'off')
            transitionSidebar(onToggle)
          }}
          aria-expanded={!collapsed}
          aria-label={collapsed ? t('shell.expandNav') : t('shell.collapseNav')}
          title={collapsed ? t('shell.expandNav') : t('shell.collapseNav')}
        >
          {collapsed ? <PanelLeftOpen size={16} aria-hidden="true" /> : <PanelLeftClose size={16} aria-hidden="true" />}
        </button>
      </div>

      {!drawer && onOpenSearch && (
        <button type="button" className="focus-sidebar__search" onClick={onOpenSearch}
          aria-haspopup="dialog" aria-keyshortcuts="Meta+k Control+k"
          aria-label={t('commandPalette.search')} title={t('commandPalette.search')}>
          <Search size={16} aria-hidden="true" />
          {!collapsed && <><span>{t('commandPalette.search')}</span>
            <kbd aria-hidden="true">{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}</kbd></>}
        </button>
      )}

      {DragNav && !drawer ? (
        <DragNav
          navRef={navRef}
          items={orderedVisibleItems}
          collapsed={collapsed}
          ariaLabel={mainModulesLabel}
          onOrderChange={handleOrderChange}
        />
      ) : (
        <StaticSidebarNav
          navRef={navRef}
          items={orderedVisibleItems}
          collapsed={collapsed}
          ariaLabel={mainModulesLabel}
          onRequestDragNav={() => setDragNavReady(true)}
        />
      )}

      <section className="focus-sidebar__tools" aria-label={t('shell.quickControls')}>
        <SidebarPodcastPlayer collapsed={collapsed} />
        <SidebarWhiteNoise collapsed={collapsed} />
        <SidebarFocusTimer collapsed={collapsed} />
      </section>

      <nav className="focus-sidebar__nav focus-sidebar__nav--system" aria-label={t('shell.systemNav')}>
        <ActiveIndicator selector=":scope > .focus-sidebar__item.is-active" />
        <SidebarSoundToggle collapsed={collapsed} />
        {systemItems.map((item) => (
          <StaticSidebarItem key={item.id} item={item} collapsed={collapsed} />
        ))}
      </nav>
      <Suspense fallback={null}>
        <PodcastCard standalone />
      </Suspense>

    </aside>
  )
}

export default Sidebar
