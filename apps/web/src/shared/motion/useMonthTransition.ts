import { useLayoutEffect, useRef, type RefObject } from 'react'
import { useMotionPreference } from '../prefs/useMotionPreference'
import { DURATION, EASE } from './tokens'

// Follow the committed date, including keyboard navigation and jumps across years.
// Keep the grid mounted so focus and any in-progress edits survive rapid paging.
export function useMonthTransition(root: RefObject<HTMLElement | null>, month: Date) {
  const index = month.getFullYear() * 12 + month.getMonth()
  const previous = useRef(index)
  const { reduceMotion } = useMotionPreference()

  useLayoutEffect(() => {
    const direction = Math.sign(index - previous.current)
    previous.current = index
    if (!direction || reduceMotion || !root.current) return

    const parts = root.current.querySelectorAll<HTMLElement>('[data-month-part]')
    const animations = Array.from(parts, part => {
      const distance = part.dataset.monthPart === 'title' ? 6 : 12
      return part.animate?.([
        { opacity: 0.64, translate: direction * distance + 'px' },
        { opacity: 1, translate: '0px' },
      ], { duration: DURATION.base * 1000, easing: 'cubic-bezier(' + EASE.emphasized.join(',') + ')' })
    })
    return () => animations.forEach(animation => animation?.cancel())
  }, [index, reduceMotion, root])
}
