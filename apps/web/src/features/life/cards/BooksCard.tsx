import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useWidgetSummary, WidgetExpandedContext } from '../../dashboard/widgetPresentation'
import type { BookItem } from '../../../data/models/types'
import { booksRepo } from '../../../data/repositories/booksRepo'
import { LibraryCardSurface } from '../components/LibraryCardSurface'
import { hydrateRemoteBookCandidate, matchLibraryBook, missingBookMetadata, searchRemoteBooks, type RemoteBookCandidate } from '../booksApi'
import { buildLibraryPresentationModel } from './lifeDesignAdapters'
import { useLifeI18n } from '../lifeI18n'

const toCreatePayload = (candidate: RemoteBookCandidate) => ({
  ...candidate,
  status: 'want-to-read' as const,
  progress: 0,
  subjects: candidate.subjects ?? [],
  lastSyncedAt: Date.now(),
})

const parseManualBook = (value: string) => {
  const text = value.trim()
  const separator = [' / ', ' - ', ' — ', ' -- '].find((item) => text.includes(item))
  if (!separator) return { title: text, authors: [] as string[] }
  const [title, authorLine] = text.split(separator, 2).map((item) => item.trim())
  return {
    title: title || text,
    authors: authorLine ? authorLine.split(/[,，、]/).map((item) => item.trim()).filter(Boolean) : [],
  }
}

const normalizeBookPatch = (patch: Partial<BookItem>): Partial<BookItem> => {
  // Moving back to a shelf keeps the reader's position. Only moving the
  // slider derives a status from progress.
  if (patch.status) return patch.status === 'finished' ? { ...patch, progress: 100 } : patch
  if (typeof patch.progress !== 'number') return patch
  if (patch.progress >= 100) return { ...patch, progress: 100, status: 'finished' }
  return { ...patch, status: patch.progress > 0 ? 'reading' : 'want-to-read' }
}

const BooksCard = () => {
  const { t } = useLifeI18n()
  const [open, setOpen] = useState(false)
  const [books, setBooks] = useState<BookItem[]>([])
  const [shelf, setShelf] = useState<'all' | BookItem['status']>('all')
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<RemoteBookCandidate[]>([])
  const [selectedBookId, setSelectedBookId] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [searching, setSearching] = useState(false)
  const [addingCandidateId, setAddingCandidateId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const searchRef = useRef<AbortController | null>(null)
  const addingRef = useRef(false)
  // A confirmed import can finish in the background once the reader moves on.
  const followImport = useRef(false)
  const keepSelection = () => { followImport.current = false }
  const writes = useRef(Promise.resolve())
  const enqueue = <T,>(write: () => Promise<T>) => {
    const result = writes.current.then(write)
    writes.current = result.then(() => undefined, () => undefined)
    return result
  }

  const visibleBooks = shelf === 'all' ? books : books.filter(book => book.status === shelf)
  const selectedBook = visibleBooks.find(book => book.id === selectedBookId) ?? visibleBooks[0] ?? null
  const expanded = useContext(WidgetExpandedContext)
  const designModel = useMemo(() => buildLibraryPresentationModel(books, t, expanded ? books.length : 3), [books, t, expanded])

  useWidgetSummary({ value: String(designModel.stats.reading), detail: t('life.library.reading'), items: designModel.previewRows.map(item => `${item.title} · ${item.progress}%`), progress: designModel.previewRows[0]?.progress })

  useEffect(() => {
    const loadBooks = async () => {
      setLoading(true)
      const rows = await booksRepo.list()
      setBooks(rows)
      setLoading(false)
    }
    void loadBooks()
    return () => searchRef.current?.abort()
  }, [])

  const clearSearch = () => {
    searchRef.current?.abort()
    searchRef.current = null
    setResults([])
    setSearching(false)
    setError(null)
  }

  const handleSearch = async () => {
    const nextQuery = query.trim()
    if (!nextQuery) return
    clearSearch()
    const request = new AbortController()
    searchRef.current = request
    setSearching(true)
    try {
      const found = await searchRemoteBooks(nextQuery, request.signal)
      if (request.signal.aborted) return
      setResults(found)
      if (!found.length) setError(t('life.library.noResults'))
    } catch {
      if (!request.signal.aborted) setError(t('life.library.searchFailed'))
    } finally {
      if (!request.signal.aborted) setSearching(false)
    }
  }

  const handleQuickAdd = async () => {
    const parsed = parseManualBook(query)
    if (!parsed.title || addingRef.current) return
    addingRef.current = true
    setError(null)
    try {
      const created = await enqueue(() => booksRepo.create({
        source: 'manual',
        sourceId: `manual:${crypto.randomUUID()}`,
        title: parsed.title,
        authors: parsed.authors,
        status: 'want-to-read',
        progress: 0,
        subjects: [],
        lastSyncedAt: Date.now(),
      }))
      setBooks((current) => [created, ...current.filter((item) => item.id !== created.id)])
      setSelectedBookId(created.id)
      setQuery(current => current === query ? '' : current)
    } catch {
      setError(t('life.library.saveFailed'))
    } finally {
      addingRef.current = false
    }
  }

  const handleAddBook = async (candidateId: string) => {
    const candidate = results.find((item) => `${item.source}-${item.sourceId}` === candidateId)
    const search = searchRef.current
    if (!candidate || !search || addingRef.current) return
    addingRef.current = true
    setError(null)
    followImport.current = true
    setAddingCandidateId(candidateId)
    try {
      const hydrated = await hydrateRemoteBookCandidate(candidate, search.signal)
      if (search.signal.aborted) return
      const saved = await enqueue(async () => {
        const match = matchLibraryBook(await booksRepo.list(), hydrated)
        if (search.signal.aborted) return
        if (match === 'ambiguous') return match
        if (!match) return booksRepo.create(toCreatePayload(hydrated))
        const patch = missingBookMetadata(match, hydrated)
        if (!Object.keys(patch).length) return match
        return booksRepo.update(match.id, { ...patch, lastSyncedAt: Date.now() })
      })
      if (saved === 'ambiguous') {
        if (search.signal.aborted) return
        setError(t('life.library.ambiguous'))
        return
      }
      if (!saved) throw new Error('Book no longer available')
      const selectImported = searchRef.current === search && followImport.current
      setBooks((current) => {
        const existing = current.find(item => item.id === saved.id)
        const book = existing ? { ...saved, reflection: existing.reflection } : saved
        if (!selectImported) {
          return existing ? current.map(item => item.id === saved.id ? book : item) : [...current, saved]
        }
        return [book, ...current.filter(item => item.id !== saved.id)]
      })
      if (searchRef.current === search) {
        clearSearch()
        setQuery('')
        if (selectImported) {
          setShelf(current => current === saved.status ? current : 'all')
          setSelectedBookId(saved.id)
        }
      }
    } catch {
      if (!search.signal.aborted) setError(t('life.library.saveFailed'))
    } finally {
      addingRef.current = false
      setAddingCandidateId(null)
    }
  }

  const handleBookPatch = async (patch: Partial<BookItem>) => {
    if (!selectedBook) return
    try {
      const change = normalizeBookPatch(patch)
      // Keep typing and IME composition independent of earlier write receipts.
      if (change.reflection !== undefined) {
        setBooks(current => current.map(item => item.id === selectedBook.id ? { ...item, reflection: change.reflection } : item))
      }
      const updated = await enqueue(() => booksRepo.update(selectedBook.id, change))
      if (!updated) throw new Error('Book no longer available')
      if (change.reflection === undefined) {
        setError(current => current === t('life.library.saveFailed') ? null : current)
        setBooks(current => current.map(item => item.id === updated.id ? { ...item, ...change } : item))
      }
    } catch {
      setError(t('life.library.saveFailed'))
    }
  }

  const handleRemove = async (id: string) => {
    clearSearch()
    try {
      await enqueue(() => booksRepo.remove(id))
      setBooks(current => current.filter(book => book.id !== id))
      setSelectedBookId(current => current === id ? null : current)
    } catch {
      setError(t('life.library.saveFailed'))
    }
  }

  return (
    <LibraryCardSurface
      model={designModel}
      books={books}
      selectedBook={selectedBook}
      visibleBooks={visibleBooks}
      shelf={shelf}
      onShelfChange={next => { keepSelection(); setShelf(next) }}
      open={open}
      loading={loading}
      query={query}
      searching={searching}
      error={error}
      results={results.map((item) => ({
        id: `${item.source}-${item.sourceId}`,
        title: item.title,
        authors: item.authors,
        coverUrl: item.coverUrl,
      }))}
      addingCandidateId={addingCandidateId}
      onOpen={() => setOpen(true)}
      onClose={() => { clearSearch(); setShelf('all'); setOpen(false) }}
      onQueryChange={(value) => { clearSearch(); setQuery(value) }}
      onSearch={() => void handleSearch()}
      onQuickAdd={() => void handleQuickAdd()}
      onClearResults={() => {
        if (addingRef.current) setResults([])
        else clearSearch()
      }}
      onSelectBook={id => { keepSelection(); setSelectedBookId(id) }}
      onDetailInteraction={keepSelection}
      onAddBook={(id) => void handleAddBook(id)}
      onPatchBook={handleBookPatch}
      onRemoveBook={(id) => void handleRemove(id)}
    />
  )
}

export default BooksCard
