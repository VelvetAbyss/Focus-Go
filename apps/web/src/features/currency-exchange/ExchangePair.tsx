import { useLayoutEffect, useRef, type ReactNode } from 'react'

interface PairProps {
  base: string
  selected: string
  turns: number
  reduced: boolean
  children: ReactNode
}

// Keep quote data independent of the animation. Never carry a stale price into the reverse pair.
export function ExchangePair({ base, selected, turns, reduced, children }: PairProps) {
  const pair = useRef<HTMLDivElement>(null)
  const previous = useRef({ base, selected, turns })
  useLayoutEffect(() => {
    const last = previous.current
    previous.current = { base, selected, turns }
    if (reduced || last.turns === turns || last.base !== selected || last.selected !== base) return
    const [left, right] = pair.current?.querySelectorAll<HTMLElement>('.exchange-side') ?? []
    if (!left?.animate || !right?.animate) return
    const a = left.getBoundingClientRect()
    const b = right.getBoundingClientRect()
    const distance = b.left - a.left
    if (!distance) return
    const height = Math.max(a.height, b.height)
    const fly = (el: HTMLElement, dx: number, sign: number) => {
      // Lift before crossing. At the midpoint there's room for both cards and the equals sign.
      const frame = (x: number, y: number, scale: number) => ({
        transform: `translate(${dx * x}px, ${height * sign * y}px) scale(${scale})`,
      })
      return el.animate(
        [
          frame(1, 0, 1),
          frame(0.9, 0.32, 0.87),
          frame(0.72, 0.47, 0.78),
          frame(0.5, 0.52, 0.76),
          frame(0.28, 0.47, 0.78),
          frame(0.1, 0.32, 0.87),
          frame(0, 0, 1),
        ],
        { duration: 550, easing: 'cubic-bezier(.28,.13,.24,1)' },
      )
    }
    const moves = [fly(left, distance, 1), fly(right, -distance, -1)]
    return () => moves.forEach((m) => m.cancel())
  }, [base, selected, turns, reduced])

  return (
    <div ref={pair} className="currency-rate">
      <span className="exchange-side">
        <span>1</span> <span className="exchange-code">{base}</span>
      </span>
      <span className="exchange-sign">=</span>
      <span className="exchange-side">
        <strong>{children}</strong> <span className="exchange-code">{selected}</span>
      </span>
    </div>
  )
}
