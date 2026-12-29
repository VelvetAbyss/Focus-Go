import { Link } from 'react-router-dom'
import { useEffect, useRef, useState } from 'react'
import { Users, ArrowLeftRight, Languages, Columns3, Orbit, Layers, Archive, LayoutGrid, Sparkles, Brain, Zap, Target, RotateCcw, PanelsTopLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { ROUTES } from '../../../app/routes/routes'
import { useLabs } from '../LabsContext'
import { useLabsI18n } from '../labsI18n'
import type { FeatureCatalogItem } from '../labsApi'
import { useToast } from '../../../shared/ui/toast/toast'
import '../labs.css'

const CHANGE_NOTICE = 'labs-change'
const SYMBOLIC_ROUTES: Record<string, string> = { bazi: ROUTES.BAZI, astrology: ROUTES.ASTROLOGY, tarot: ROUTES.TAROT }
const FEATURE_ICONS: Record<string, React.ElementType> = {
  crm: Users,
  bazi: Columns3, astrology: Orbit, tarot: Layers,
  translation: Languages,
  'currency-exchange': ArrowLeftRight,
  'ai-digest': Brain,
  'automation': Zap,
  'habit-tracker': Target,
  'project-workspace': PanelsTopLeft,
}

function showTools(id: string) {
  const group = document.getElementById(id)
  if (group instanceof HTMLDetailsElement) group.open = true
  const target = group?.querySelector<HTMLElement>('summary, a, button:not(:disabled)')
  target?.focus({ preventScroll: true })
  group?.scrollIntoView({ block: 'start' })
  target?.scrollIntoView({ block: 'nearest' })
}

const LabsPage = () => {
  const i18n = useLabsI18n()
  const { push, dismissByKey } = useToast()
  const pageRef = useRef<HTMLDivElement>(null)
  useEffect(() => () => dismissByKey?.(CHANGE_NOTICE), [dismissByKey])
  const { ready, catalog, install, remove, restore } = useLabs()
  const [removingFeature, setRemovingFeature] = useState<FeatureCatalogItem | null>(null)

  const [confirmOpen, setConfirmOpen] = useState(false)
  const [pending, setPending] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const error = <p className="labs-error" role="alert">{i18n.toast.failed}</p>

  const updateFeature = async (feature: FeatureCatalogItem, operation: 'install' | 'remove' | 'restore', keyboard = false) => {
    if (pending) return
    const key = feature.featureKey
    const trigger = document.activeElement
    if (operation !== 'remove') dismissByKey?.(CHANGE_NOTICE)
    setPending(key)
    setFailed(null)
    try {
      await { install, remove, restore }[operation](key)
      if (!pageRef.current?.isConnected) return
      const message = { install: i18n.toast.installed, remove: i18n.toast.removed, restore: i18n.toast.restored }[operation]
      push({ variant: operation === 'remove' ? 'info' : 'success', message, replaceKey: CHANGE_NOTICE })
      if (operation === 'remove') setConfirmOpen(false)
      else if (keyboard) {
        requestAnimationFrame(() => {
          // The source button unmounts when its tool changes sections.
          if (document.activeElement === trigger || document.activeElement === document.body) {
            document.getElementById(`labs-actions-${key}`)?.querySelector('a')?.focus()
          }
        })
      }
    } catch {
      if (!pageRef.current?.isConnected) return
      setFailed(key)
      if (operation !== 'remove') {
        requestAnimationFrame(() => {
          if (trigger instanceof HTMLButtonElement && document.activeElement === trigger) {
            trigger.scrollIntoView?.({ block: 'nearest', behavior: 'instant' })
          }
        })
      }
    } finally {
      setPending(null)
    }
  }

  if (!ready) {
    return <div className="module-page-shell">{i18n.labs.loading}</div>
  }

  const available = catalog.filter((item) => item.state === 'available' && !item.comingSoon)
  const previews = catalog.filter((item) => item.state === 'available' && item.comingSoon)
  const installed = catalog.filter((item) => item.state === 'installed')
  const removed = catalog.filter((item) => item.state === 'removed')

  const groups = [
    { id: 'labs-installed', label: i18n.labs.installed, count: installed.length },
    { id: 'labs-available', label: i18n.labs.available, count: available.length },
    { id: 'labs-removed', label: i18n.labs.removed, count: removed.length },
    { id: 'labs-previews', label: i18n.labs.comingSoon, count: previews.length },
  ]

  return (
    <div ref={pageRef} className="labs-page">
      <header className="labs-page__header">
        <h1 className="labs-page__title">{i18n.labs.title}</h1>
        <nav className="labs-page__stats" aria-label={i18n.labs.title}>
          {groups.map(({ id, label, count }) => (
            <button
              type="button"
              key={id}
              className="labs-page__stat"
              disabled={!count}
              aria-controls={count ? id : undefined}
              onClick={() => showTools(id)}
            >
              {label}
              <span key={count} className="labs-page__stat-value">{count}</span>
            </button>
          ))}
        </nav>
      </header>

      {installed.length > 0 && (
        <section id="labs-installed" className="labs-page__section" aria-label={i18n.labs.installed}>
          <div className="labs-page__section-label">
            <span>{i18n.labs.installed}</span>
            <span className="labs-page__section-count">{installed.length}</span>
          </div>
          <div className="labs-page__list">
            {installed.map((feature, i) => {
              const Icon = FEATURE_ICONS[feature.featureKey] ?? LayoutGrid
              return (
                <div
                  key={feature.featureKey}
                  className="labs-row labs-row--installed rounded-xl"
                  style={{ '--card-index': i } as React.CSSProperties}
                >
                  <div className="labs-row__icon">
                    <Icon size={16} strokeWidth={1.6} />
                  </div>
                  <div className="labs-row__info">
                    <span className="labs-row__title">{i18n.featureTitles[feature.featureKey] ?? feature.title}</span>
                    <span className="labs-row__desc">{i18n.featureDescriptions[feature.featureKey] ?? feature.description}</span>
                  </div>
                  <div className="labs-row__actions" id={`labs-actions-${feature.featureKey}`}>
                    {feature.featureKey === 'crm' ? (
                      <Button size="sm" asChild><Link to={ROUTES.CRM}>{i18n.labs.open}</Link></Button>
                    ) : feature.featureKey === 'currency-exchange' ? (
                      <Button size="sm" asChild><Link to={ROUTES.CURRENCY_EXCHANGE}>{i18n.labs.open}</Link></Button>
                    ) : feature.featureKey === 'translation' ? (
                      <Button size="sm" asChild>
                        <Link to={ROUTES.TRANSLATION}>{i18n.labs.openTranslation}</Link>
                      </Button>
                    ) : SYMBOLIC_ROUTES[feature.featureKey] ? (
                      <Button size="sm" asChild><Link to={SYMBOLIC_ROUTES[feature.featureKey]}>{i18n.labs.open}</Link></Button>
                    ) : feature.featureKey === 'habit-tracker' ? (
                      <Button size="sm" asChild>
                        <Link to={ROUTES.HABITS}>{i18n.labs.openHabits}</Link>
                      </Button>
                    ) : feature.featureKey === 'project-workspace' ? (
                      <Button size="sm" asChild>
                        <Link to={ROUTES.PROJECTS}>{i18n.labs.openProject}</Link>
                      </Button>
                    ) : (
                      <Button size="sm" disabled>{i18n.labs.comingSoon}</Button>
                    )}
                    <details className="labs-row-menu"><summary aria-label={i18n.labs.remove}>•••</summary>
                    <Button size="sm" variant="outline" disabled={!!pending} onClick={() => {
                      dismissByKey?.(CHANGE_NOTICE)
                      setFailed(null)
                      setRemovingFeature(feature)
                      setConfirmOpen(true)
                    }}>
                      {i18n.labs.remove}
                    </Button></details>
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      )}

      {available.length > 0 && (
        <section id="labs-available" className="labs-page__section" aria-label={i18n.labs.available}>
          <div className="labs-page__section-label">
            <span>{i18n.labs.available}</span>
            <span className="labs-page__section-count">{available.length}</span>
          </div>
          <div className="labs-page__grid--available">
            {available.map((feature, i) => {
              const Icon = FEATURE_ICONS[feature.featureKey] ?? Sparkles
              return (
                <div
                  key={feature.featureKey}
                  className="labs-card"
                  style={{ '--card-index': i } as React.CSSProperties}
                >
                  <div className="labs-card__icon-zone">
                    <div className="labs-card__icon-wrap">
                      <Icon size={22} strokeWidth={1.5} />
                    </div>
                  </div>
                  <div className="labs-card__body">
                    <h3 className="labs-card__title">{i18n.featureTitles[feature.featureKey] ?? feature.title}</h3>
                    <p className="labs-card__desc">{i18n.featureDescriptions[feature.featureKey] ?? feature.description}</p>
                  </div>
                  <div className="labs-card__foot">
                    {failed === feature.featureKey && error}
                    <Button
                      size="sm"
                      aria-disabled={!!pending}
                      aria-busy={pending === feature.featureKey}
                      onClick={event => void updateFeature(feature, 'install', event.detail === 0)}
                    >
                      {i18n.labs.install}
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      )}

      {previews.length > 0 && <details id="labs-previews" className="labs-previews">
        <summary>{i18n.labs.comingSoon} · {previews.length}</summary>
        {previews.map(item => <p key={item.featureKey}><strong>{i18n.featureTitles[item.featureKey] ?? item.title}</strong> · {i18n.featureDescriptions[item.featureKey] ?? item.description}</p>)}
      </details>}

      {removed.length > 0 && (
        <section id="labs-removed" className="labs-page__section" aria-label={i18n.labs.removed}>
          <div className="labs-page__section-label">
            <span>{i18n.labs.removed}</span>
            <span className="labs-page__section-count">{removed.length}</span>
          </div>
          <div className="labs-page__list labs-page__list--removed">
            {removed.map((feature, i) => {
              const Icon = FEATURE_ICONS[feature.featureKey] ?? Archive
              return (
                <div
                  key={feature.featureKey}
                  className="labs-row labs-row--removed"
                  style={{ '--card-index': i } as React.CSSProperties}
                >
                  <div className="labs-row__icon">
                    <Icon size={16} strokeWidth={1.6} />
                  </div>
                  <div className="labs-row__info">
                    <span className="labs-row__title">{i18n.featureTitles[feature.featureKey] ?? feature.title}</span>
                    <span className="labs-row__desc">{i18n.featureDescriptions[feature.featureKey] ?? feature.description}</span>
                  </div>
                  <div className="labs-row__actions" id={`labs-actions-${feature.featureKey}`}>
                    {failed === feature.featureKey && error}
                    {feature.comingSoon ? (
                      <Button size="sm" variant="secondary" disabled>{i18n.labs.comingSoon}</Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="secondary"
                        aria-disabled={!!pending}
                        aria-busy={pending === feature.featureKey}
                        onClick={event => void updateFeature(feature, 'restore', event.detail === 0)}
                      >
                        <RotateCcw size={13} strokeWidth={2} />
                        {i18n.labs.restore}
                      </Button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      )}

      <AlertDialog open={confirmOpen} onOpenChange={open => {
        if (!open && !pending) {
          setConfirmOpen(false)
          setFailed(null)
        }
      }}>
        <AlertDialogContent onCloseAutoFocus={event => {
          event.preventDefault()
          const target = document.getElementById(`labs-actions-${removingFeature?.featureKey}`)?.querySelector('button')
          target?.focus({ preventScroll: true })
          target?.scrollIntoView?.({ block: 'nearest', behavior: 'instant' })
        }}>
          <AlertDialogHeader>
            <AlertDialogTitle>{i18n.labs.removeTitle.replace('{name}', removingFeature ? i18n.featureTitles[removingFeature.featureKey] ?? removingFeature.title : '')}</AlertDialogTitle>
            <AlertDialogDescription>{i18n.labs.removeDesc}</AlertDialogDescription>
          </AlertDialogHeader>
          {failed === removingFeature?.featureKey && error}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={!!pending}>{i18n.labs.cancel}</AlertDialogCancel>
            <AlertDialogAction
              aria-disabled={!!pending}
              aria-busy={!!pending}
              onClick={event => {
                event.preventDefault()
                if (removingFeature) void updateFeature(removingFeature, 'remove')
              }}
            >
              {i18n.labs.remove}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

export default LabsPage
