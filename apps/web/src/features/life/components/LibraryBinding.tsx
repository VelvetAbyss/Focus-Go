import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { BookItem } from '../../../data/models/types'
import { useMotionPreference } from '../../../shared/prefs/useMotionPreference'
import './libraryBinding.css'

// This only reflects the last acknowledged record. Dragging a preview never files a book.
export function LibraryBinding({ book, children }: { book: BookItem; children: ReactNode }) {
  return (
    <div className="life-library-cover reading-binding" data-shelf={book.status} aria-hidden>
      <div className="reading-shelf">
        <i />
        <i />
        <i />
        <i />
      </div>
      <div className="reading-volume">
        <div className="reading-paper">
          <i style={{ height: 16 + book.progress * 0.59 + '%' }} />
          <span>{book.progress}%</span>
        </div>
        <div className="reading-leaf">
          <div className="reading-jacket">{children}</div>
          <div className="reading-endpaper">
            <svg viewBox="0 0 100 99" fill="none" aria-hidden>
              <circle cx="50" cy="50" r="46" fill="#f0d69b" />
              <circle cx="59" cy="34" r="16" fill="#c35e44" />
              <path d="M4 53L31 24 50 46 76 35 96 53A46 46 0 0 1 4 53" fill="#8ba099" />
              <path d="M5 60Q27 38 53 60L93 65A46 46 0 0 1 5 60" fill="#365e57" />
              <path d="M71 53Q45 64 66 67T48 77L32 90" stroke="#ffeece" strokeWidth="2" />
              <path d="M25 59L29 36H34L38 59Z" fill="#fffbe8" />
              <path d="M26 36L31 30 37 36Z" fill="#aa4423" />
            </svg>
            {book.coverUrl && (
              <img
                src={book.coverUrl}
                alt=""
                onError={(e) => {
                  e.currentTarget.hidden = true
                }}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

// A shelf filter can unmount the old detail in the same commit as the save.
// Let the Finished tab receive that specific book without retaining its editor.
export function ShelfArrival({ selected, books }: { selected: BookItem | null; books: BookItem[] }) {
  const { reduceMotion } = useMotionPreference()
  const prior = useRef(selected)
  const [arrived, setArrived] = useState<BookItem | null>(null)
  useLayoutEffect(() => {
    const last = prior.current
    prior.current = selected
    if (!last || reduceMotion || last.status === 'finished' || last.id === selected?.id) return
    const saved = books.find((b) => b.id === last.id)
    if (saved?.status === 'finished') setArrived(saved)
  }, [selected, books, reduceMotion])
  if (!arrived || reduceMotion) return null
  return (
    <span
      className="reading-arrival"
      key={arrived.id}
      aria-hidden
      onAnimationEnd={(e) => {
        if (e.target === e.currentTarget) setArrived(null)
      }}
    >
      {arrived.coverUrl ? <img src={arrived.coverUrl} alt="" /> : Array.from(arrived.title.trim())[0]}
    </span>
  )
}
