import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import type { Miniature } from './sceneSettings'
import './scenic-view.css'

type Props = { shape: Miniature; playing: boolean; day: string; children: ReactNode }

function Postmark({ day }: { day: string }) {
  const arc = useId()
  const [year, month, date] = day.split('-')
  return <svg className="scenic-postmark" viewBox="0 0 145 90" fill="none" stroke="currentColor">
    <defs><path id={arc} d="M79 46a25 25 0 0 1 50 0" /></defs>
    <g transform="rotate(-12 104 46)">
      <circle cx="104" cy="46" r="38" strokeWidth="1.6" />
      <circle cx="104" cy="46" r="34.5" />
      <path d="M71 36h66M71 55h66M88 66h9m14 0h9" />
      <path fill="currentColor" stroke="none" d="m104 59 1.5 4.8 5 .2-4 3 1.5 5-4-3-4 3 1.5-5-4-3 5-.2z" />
      <g fill="currentColor" stroke="none" textAnchor="middle" fontFamily="Georgia, serif" fontWeight="bold">
        <text fontSize="8.6" letterSpacing=".9"><textPath href={'#' + arc} startOffset="50%">FOCUS &amp; GO</textPath></text>
        <text x="104" y="49.5" fontSize="10.5">{year}.{month}.{date}</text>
      </g>
    </g>
    {[46, 53, 60].map(y => <path key={y} d={'M34 ' + y + 'q7 -5 14 0t14 0t14 0'} strokeWidth="1.2" opacity=".82"  />)}
  </svg>
}

// Each scene uses a single canvas. One continuous horizon passes behind all three panes.
export function ScenicArtwork({ shape, playing, day, children }: Props) {
  const clip = useId()
  return <div className="scenic-art" data-shape={shape} data-playing={playing} aria-hidden="true">
    {shape !== 'stamp' && <svg width="0" height="0" className="scenic-stencil">
      <defs><clipPath id={clip} clipPathUnits="objectBoundingBox">
        {shape === 'window' ? <>
          <rect width=".18" height="1" rx=".04" ry=".145" />
          <rect x=".202" width=".596" height="1" rx=".04" ry=".145" />
          <rect x=".82" width=".18" height="1" rx=".04" ry=".145" />
        </> : <path d="M0 .694Q.012 .60 .076 .60Q.057 .437 .134 .439Q.12 .242 .212 .251Q.248 .078 .329 .206Q.402 -.084 .50 .105Q.573 -.01 .627 .199Q.712 .031 .765 .285Q.828 .217 .846 .433Q.918 .343 .94 .59Q.984 .61 1 .706L.97 .708L.984 .728Q.957 .761 .914 .76Q.875 .906 .797 .85Q.765 .953 .684 .896Q.626 .985 .565 .932Q.467 1.036 .409 .93Q.333 1 .292 .89Q.20 .937 .166 .807Q.098 .865 .081 .755Q.023 .778 .033 .718Z" />}
      </clipPath></defs>
    </svg>}
    <div className="scenic-sheet">
      <div className="scenic-landscape" style={shape === 'stamp' ? undefined : { clipPath: 'url(#' + clip + ')' }}>{children}</div>
      {shape === 'window' && <div className="scenic-glass"><i /><i /><i /></div>}
    </div>
    {shape === 'stamp' && <Postmark day={day} />}
    {shape === 'paper' && <svg className="scenic-birds" viewBox="0 0 400 120" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.4">
      <path d="M39 36q5 -1 8 3q1 -5 7 -6m-30 16q4 -2 7 1q1 -4 5 -5m21 -19q4 -1 6 2q2 -5 6 -5" />
      <path d="M329 103h20m5 -3h13M40 89h9m4 2h24" opacity=".5" />
    </svg>}
  </div>
}

export function ScenicView({ shape, playing, day, children }: Props) {
  const root = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const frame = root.current
    const header = frame?.closest<HTMLElement>('.dash-header')
    if (!header || !frame || typeof ResizeObserver === 'undefined') return
    const date = header.querySelector<HTMLElement>('.dash-hero__day')!
    const hero = header.querySelector<HTMLElement>('.dash-hero')!
    const quote = header.querySelector<HTMLElement>('.dash-hero__quote')!
    const slot = header.querySelector<HTMLElement>('.dash-notes-anchor')!
    const place = () => {
      const box = header.getBoundingClientRect()
      if (!box.width || !header.offsetWidth) return
      const zoom = box.width / header.offsetWidth
      const available = hero.getBoundingClientRect()
      const end = quote.getBoundingClientRect()
      const hanger = slot.getBoundingClientRect()
      let left = (date.getBoundingClientRect().right - box.left) / zoom + 24
      let right = ((end.width ? end.left : available.right) - box.left) / zoom - 24
      // The hanging notes can be dragged away from their original grid slot.
      if (hanger.width) {
        const center = Number(slot.dataset.noteAnchorX ?? ((hanger.left + hanger.width / 2 - box.left) / zoom))
        if (center - left > right - center) right = Math.min(right, center - 70)
        else left = Math.max(left, center + 70)
      }
      const row = available.height / zoom
      const height = Math.min(134, row + (row >= 60 ? 4 : -6))
      const width = Math.min(right - left, height * (shape === 'stamp' ? 3.25 : 4.45), 476)
      frame.hidden = width < 112 || height < 33
      if (frame.hidden) return
      const h = Math.min(height, width / (shape === 'stamp' ? 2.45 : 2.9))
      frame.style.width = Math.floor(width) + 'px'
      frame.style.height = Math.floor(h) + 'px'
      frame.style.left = Math.round((left + right - width) / 2) + 'px'
      frame.style.top = Math.round((available.top - box.top + available.height / 2) / zoom - h / 2) + 'px'
    }
    const observer = new ResizeObserver(place)
    for (const node of [header, hero, date, quote, slot]) observer.observe(node)
    header.addEventListener('focusgo:notes-anchor-moved', place)
    place()
    return () => {
      observer.disconnect()
      header.removeEventListener('focusgo:notes-anchor-moved', place)
    }
  }, [shape])
  return <div ref={root} className="scenic-view" aria-hidden="true">
    <ScenicArtwork shape={shape} playing={playing} day={day}>{children}</ScenicArtwork>
  </div>
}
