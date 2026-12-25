import { useEffect, useRef } from 'react'
import { useMotionPreference } from '../../../../shared/prefs/useMotionPreference'

// Sample actual glyphs once per transition. The accessible, live clock stays underneath.
function glyphs(text: string, face: string, size: number) {
  const sheet = document.createElement('canvas')
  sheet.width = 480
  sheet.height = 144
  const g = sheet.getContext('2d', { willReadFrequently: true })
  if (!g) return []
  g.font = '500 ' + size + 'px ' + face
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(text, 240, 72, 448)
  const pixels = g.getImageData(0, 0, 480, 144).data
  const dots: [number, number][] = []
  for (let x = 0; x < 480; x += 2)
    for (let y = 0; y < 144; y += 2) if (pixels[4 * (480 * y + x) + 3] > 88) dots.push([x - 240, y - 72])
  return dots
}

type Props = { title: string; clock: string; reverse?: boolean; onFinish?: () => void }

export function FocusInk({ title, clock, reverse, onFinish }: Props) {
  const { reduceMotion } = useMotionPreference()
  const canvas = useRef<HTMLCanvasElement>(null)
  const done = useRef(onFinish)
  done.current = onFinish
  useEffect(() => {
    const el = canvas.current
    const ctx = el?.getContext('2d')
    if (!el || !ctx || reduceMotion) {
      done.current?.()
      return
    }
    let frame = 0
    let cancelled = false
    function finish() {
      if (cancelled) return
      cancelled = true
      cancelAnimationFrame(frame)
      window.clearTimeout(timeout)
      if (el) el.hidden = true
      done.current?.()
    }
    // A suspended tab or unavailable canvas must never keep the picker open.
    const timeout = window.setTimeout(finish, reverse ? 450 : 900)
    try {
      const css = getComputedStyle(el)
      const letters = Array.from(title).slice(0, 22).join('')
      const from = glyphs(letters, css.fontFamily, 50)
      const to = glyphs(
        clock,
        css.getPropertyValue('--font-numeral') || 'serif',
        clock.length > 5 ? 114 : 130,
      )
      if (!from.length || !to.length) {
        finish()
        return
      }
      const count = Math.min(1500, Math.max(from.length, to.length))
      const dots = Array.from({ length: count }, (_, i) => ({
        a: from[Math.floor((i * from.length) / count)],
        b: to[Math.floor((i * to.length) / count)],
        radius: 16 + ((i * 31) % 97) * 0.87 + (i % 23),
        spin: (i % 2 ? 1 : -1) * (0.83 + (i % 29) / 20),
      }))
      ctx.fillStyle = css.color
      el.hidden = false
      const start = performance.now()
      const paint = (now: number) => {
        const t = Math.max(0, (now - start) / (reverse ? 300 : 650))
        if (t >= 1) {
          finish()
          return
        }
        const p = reverse ? 1 - t : t
        ctx.clearRect(0, 0, 480, 300)
        ctx.globalAlpha = Math.min(1, (1 - t) * 9)
        for (const { a, b, radius, spin } of dots) {
          const u = Math.min(1, Math.max(0, (p - 0.12 - a[0] / 3000) / 0.76))
          const k = u * u * (3 - 2 * u)
          const r = radius * Math.sin(Math.PI * k)
          const theta = spin * (k * 3.4 + 0.85)
          ctx.fillRect(
            240 + a[0] + (b[0] - a[0]) * k + r * Math.cos(theta),
            150 + a[1] + (b[1] - a[1]) * k + r * Math.sin(theta),
            2.55,
            2.55,
          )
        }
        frame = requestAnimationFrame(paint)
      }
      paint(start)
    } catch {
      finish()
    }
    return () => {
      cancelled = true
      cancelAnimationFrame(frame)
      window.clearTimeout(timeout)
    }
  }, [title, clock, reverse, reduceMotion])
  return reduceMotion ? null : (
    <canvas ref={canvas} className="fg-clock-ink" width="480" height="300" aria-hidden="true" />
  )
}
