import { useEffect, useRef } from 'react'
import { Link, useLocation, useNavigate, type LinkProps } from 'react-router-dom'
import { readCustomViews } from '../dashboard/customViews'
import { ArrowLeft } from 'lucide-react'
import { useSymbolicCopy } from './useSymbolic'

type Origin = {
  key: string
  view: string | null
  to: string
  entry: 'heading' | 'art' | 'body'
}

// The last tool can restore its trigger on either browser Back or the in-page arrow.
// Only the original history entry can consume it, even if several views share a card.
let pending: Origin | undefined

export function WidgetLink({ to, entry = 'body', ...props }: LinkProps & { to: string; entry?: Origin['entry'] }) {
  const { key, pathname, search } = useLocation()
  const ref = useRef<HTMLAnchorElement>(null)
  const view = new URLSearchParams(search).get('view')
  const origin: Origin = { key, view, to, entry }
  const state = pathname === '/' && to !== '/labs' ? { symbolicWidgetOrigin: origin } : undefined

  useEffect(() => {
    if (pending?.key !== key || pending.to !== to || pending.entry !== entry) return
    const frame = requestAnimationFrame(() => {
      const link = ref.current
      if (!link || pending?.key !== key) return
      pending = undefined
      if (document.activeElement !== document.body) return
      const glance = link.closest('[data-widget]')?.querySelector<HTMLElement>('.widget-glance')
      const trigger = glance ?? link
      trigger.focus({ preventScroll: true })
      trigger.scrollIntoView({ block: 'nearest', behavior: 'instant' })
    })
    return () => cancelAnimationFrame(frame)
  }, [key, to, entry])

  return <Link {...props} ref={ref} to={to} state={state} />
}

export function WidgetBackLink() {
  const { text } = useSymbolicCopy()
  const navigate = useNavigate()
  const origin: Origin | undefined = useLocation().state?.symbolicWidgetOrigin
  const view = origin?.view && readCustomViews().find(item => item.id === origin.view)
  const backTo = view ? '/?' + new URLSearchParams({ view: view.id }) : origin ? '/' : '/labs'
  const label = view ? view.name : origin ? text('仪表盘', 'Dashboard') : text('实验室', 'Labs')

  useEffect(() => { pending = origin }, [origin])

  return (
    <Link to={backTo} replace={!!origin} onClick={event => {
      // Only a widget push has a matching previous entry. Keep native open-in-tab behavior.
      if (!origin || (origin.view && !view) || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
      event.preventDefault()
      navigate(-1)
    }}>
      <ArrowLeft size={14} /><span>{label}</span>
    </Link>
  )
}
