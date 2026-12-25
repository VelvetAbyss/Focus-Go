import { useLayoutEffect, useRef } from 'react'
import { useMotionPreference } from '../../../shared/prefs/useMotionPreference'
import type { ViewMode } from './Itinerary'

// Match the real nodes across views, keeping drag-and-drop's own transform untouched.
export function useItinerarySwitch(view: ViewMode) {
  const { reduceMotion } = useMotionPreference()
  const container = useRef<HTMLElement>(null)
  const before = useRef(new Map<string, DOMRect>())
  const capture = (next: ViewMode) => {
    const positions = before.current
    positions.clear()
    if (reduceMotion || next === view || view === 'map' || next === 'map') return
    container.current?.querySelectorAll<HTMLElement>('[data-route-item]').forEach((el) => {
      const box = el.getBoundingClientRect()
      if (box.bottom > 0 && box.top < window.innerHeight) positions.set(el.dataset.routeItem!, box)
    })
  }
  useLayoutEffect(() => {
    const positions = before.current
    if (!positions.size) return
    if (reduceMotion) {
      positions.clear()
      return
    }
    const moves: Animation[] = []
    const nodes = container.current?.querySelectorAll<HTMLElement>('[data-route-item]')
    const targets = Array.from(nodes ?? []).map((el) => ({ el, box: el.getBoundingClientRect() }))
    for (const { el, box } of targets) {
      const origin = positions.get(el.dataset.routeItem!)
      if (!el.animate || box.bottom < 0 || box.top > window.innerHeight || !box.width) continue
      const x = origin ? origin.left - box.left : 0
      const y = origin ? origin.top - box.top : 14
      const dx = Math.min(80, Math.max(-80, x))
      const dy = Math.min(320, Math.max(-320, y))
      const move = el.animate(
        [
          { translate: dx + 'px ' + dy + 'px', opacity: origin ? 0.68 : 0, scale: origin ? '0.985' : '1' },
          { translate: '0px 0px', opacity: 1, scale: '1' },
        ],
        {
          duration: 395,
          delay: Math.min(4, moves.length) * 28,
          fill: 'backwards',
          easing: 'cubic-bezier(.21,.79,.22,1)',
        },
      )
      moves.push(move)
    }
    positions.clear()
    return () => moves.forEach((m) => m.cancel())
  }, [view, reduceMotion])
  return { container, capture }
}
