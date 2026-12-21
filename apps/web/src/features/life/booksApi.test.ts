import { afterEach, describe, expect, it, vi } from 'vitest'
import { matchLibraryBook, missingBookMetadata, searchRemoteBooks, type RemoteBookCandidate } from './booksApi'

const book = (id: string, overrides: Partial<RemoteBookCandidate> = {}) => ({
  id, source: 'manual' as const, sourceId: id, title: 'Book', authors: ['Author'], subjects: [], ...overrides,
})

describe('matching a remote edition to a local book', () => {
  it('returns the original row, even when the first book also has no ISBN', () => {
    const wrong = book('first', { title: 'Other' })
    const target = book('second')
    expect(matchLibraryBook([wrong, target], book('remote'))).toBe(target)
    expect(matchLibraryBook([book('a', { authors: ['Other'] })], book('b'))).toBeUndefined()
    expect(matchLibraryBook([target, book('third')], book('remote'))).toBe('ambiguous')
  })

  it('prefers an exact ISBN regardless of shelf order and refuses conflicting IDs', () => {
    const edition = book('second', { isbn13: '978-0-00-000000-2' })
    const result = book('r', { isbn13: '9780000000002' })
    expect(matchLibraryBook([book('first'), edition], result)).toBe(edition)
    expect(matchLibraryBook([edition], book('r', { isbn13: '9780000000003' }))).toBeUndefined()
    expect(matchLibraryBook([{ ...edition, googleBooksId: 'one' }], { ...result, googleBooksId: 'two' })).toBe('ambiguous')
  })

  it('does not equate missing authors or different work identifiers', () => {
    const result = book('r', { authors: [], openLibraryKey: '/works/one' })
    expect(matchLibraryBook([book('a', { authors: [] })], result)).toBe('ambiguous')
    expect(matchLibraryBook([{ ...result, openLibraryKey: '/works/two' }], result)).toBeUndefined()
    expect(matchLibraryBook([result], result)).toBe(result)
  })

  it('only fills gaps without replacing reading history or existing metadata', () => {
    const local = { ...book('b'), subjects: ['History'], summary: 'My summary', reflection: 'My notes', progress: 70 }
    const candidate = book('remote', { publisher: 'Publisher', summary: 'Short', subjects: [], isbn13: undefined })
    expect(missingBookMetadata(local, candidate)).toEqual({ publisher: 'Publisher' })
  })
})

describe('book sources', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('distinguishes unavailable sources from empty results and accepts partial success', async () => {
    const fetch = vi.fn().mockRejectedValue(new Error('offline'))
    vi.stubGlobal('fetch', fetch)
    await expect(searchRemoteBooks('Book')).rejects.toThrow()
    fetch.mockResolvedValueOnce(Response.json({ docs: [] }))
    await expect(searchRemoteBooks('Book')).resolves.toEqual([])
    fetch.mockResolvedValueOnce(Response.json({ docs: [{ title: 'Available' }] }))
    await expect(searchRemoteBooks('Book')).resolves.toMatchObject([{ title: 'Available' }])
  })
})
