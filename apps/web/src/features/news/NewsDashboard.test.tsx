// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import NewsDashboard from './NewsDashboard'
import { PreferencesProvider } from '../../shared/prefs/PreferencesProvider'
import { primeMessages } from '../../shared/i18n/translator'
import { enMessages } from '../../shared/i18n/messages/en'

const fetchApiMock = vi.fn()

vi.mock('../../shared/apiBase', () => ({
  fetchApi: (...args: unknown[]) => fetchApiMock(...args),
}))

const sources = [
  { id: 'zhihu', name: '知乎', category: 'hot', type: 'hottest', interval: 600000, home: 'https://zhihu.com', accent: '#3A3733' },
  { id: 'github', name: 'GitHub', category: 'tech', type: 'hottest', interval: 600000, home: 'https://github.com/trending', accent: '#3A3733' },
]

const sourcesWithForeign = [
  ...sources,
  { id: 'bbc_world', name: 'BBC World', category: 'world', type: 'realtime', interval: 600000, home: 'https://www.bbc.com/news/world', accent: '#8b2f3c', language: 'en', region: 'global', feedUrl: 'https://feeds.bbci.co.uk/news/world/rss.xml' },
  { id: 'cnbc_business', name: 'CNBC Business', category: 'finance', type: 'realtime', interval: 600000, home: 'https://www.cnbc.com/business/', accent: '#4e6d88', language: 'en', region: 'us', feedUrl: 'https://www.cnbc.com/id/10001147/device/rss/rss.html' },
]

const jsonResponse = (payload: unknown, ok = true, status = 200) => ({
  ok,
  status,
  json: async () => payload,
  text: async () => JSON.stringify(payload),
})

const pending = () => new Promise<never>(() => {})

describe('NewsDashboard', () => {
  beforeEach(() => {
    primeMessages('en', enMessages)
    window.localStorage.clear()
    fetchApiMock.mockReset()
  })

  afterEach(() => {
    cleanup()
  })

  it('renders successful source stories as external links', async () => {
    fetchApiMock.mockImplementation((path: string) => {
      if (path === '/news/sources') return Promise.resolve(jsonResponse({ sources }))
      if (path.includes('id=zhihu')) {
        return Promise.resolve(jsonResponse({
          status: 'success',
          id: 'zhihu',
          updatedTime: 1000,
          items: [{ id: '1', title: '第一条新闻', url: 'https://example.com/1', extra: { info: '100 万热度' } }],
        }))
      }
      return Promise.resolve(jsonResponse({ status: 'success', id: 'github', updatedTime: 1000, items: [] }))
    })

    render(
      <PreferencesProvider>
        <NewsDashboard />
      </PreferencesProvider>,
    )

    const link = await screen.findByRole('link', { name: /第一条新闻/ })
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('shows empty and error states per source', async () => {
    fetchApiMock.mockImplementation((path: string) => {
      if (path === '/news/sources') return Promise.resolve(jsonResponse({ sources }))
      if (path.includes('id=zhihu')) return Promise.resolve(jsonResponse({ status: 'success', id: 'zhihu', updatedTime: 1000, items: [] }))
      return Promise.resolve(jsonResponse({ error: 'bad' }, false, 500))
    })

    render(
      <PreferencesProvider>
        <NewsDashboard />
      </PreferencesProvider>,
    )

    await waitFor(() => expect(screen.getByText('No sources yet')).toBeInTheDocument())
    await waitFor(() => expect(screen.getByText('Could not load right now')).toBeInTheDocument())
  })

  it('shows a loading animation instead of empty state while source stories are loading', async () => {
    fetchApiMock.mockImplementation((path: string) => {
      if (path === '/news/sources') return Promise.resolve(jsonResponse({ sources }))
      if (path.includes('id=zhihu')) return pending()
      if (path.includes('id=github')) return pending()
      return pending()
    })

    render(
      <PreferencesProvider>
        <NewsDashboard />
      </PreferencesProvider>,
    )

    expect(await screen.findByText('知乎')).toBeInTheDocument()
    expect(screen.getAllByRole('status', { name: 'Loading news' })).toHaveLength(2)
    expect(screen.queryByText('No sources yet')).not.toBeInTheDocument()
  })

  it('shows the shared page loading state while the source list is still loading', async () => {
    fetchApiMock.mockImplementation((path: string) => {
      if (path === '/news/sources') return pending()
      return pending()
    })

    render(
      <PreferencesProvider>
        <NewsDashboard />
      </PreferencesProvider>,
    )

    expect(await screen.findByTestId('news-source-loader')).toBeInTheDocument()
    expect(screen.getByText('Loading')).toBeInTheDocument()
    expect(screen.queryByText('No sources yet')).not.toBeInTheDocument()
  })

  it('keeps source loading active after a stale source-list request is aborted', async () => {
    let finishRequest!: () => void
    fetchApiMock.mockImplementation((path: string, init?: RequestInit) => {
      if (path !== '/news/sources') return pending()
      const signal = init?.signal
      return new Promise((resolve, reject) => {
        signal?.addEventListener('abort', () => {
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
        })
        finishRequest = () => resolve(jsonResponse({ sources }))
      })
    })

    const { unmount } = render(
      <PreferencesProvider>
        <NewsDashboard />
      </PreferencesProvider>,
    )
    unmount()
    render(
      <PreferencesProvider>
        <NewsDashboard />
      </PreferencesProvider>,
    )

    expect(await screen.findByTestId('news-source-loader')).toBeInTheDocument()
    expect(screen.queryByText('No sources yet')).not.toBeInTheDocument()
    await waitFor(() => expect(finishRequest).toBeDefined())
    finishRequest()
    expect(await screen.findByText('知乎')).toBeInTheDocument()
  })

  it('persists source preferences when sources are toggled', async () => {
    fetchApiMock.mockImplementation((path: string) => {
      if (path === '/news/sources') return Promise.resolve(jsonResponse({ sources }))
      return Promise.resolve(jsonResponse({ status: 'success', id: 'zhihu', updatedTime: 1000, items: [] }))
    })

    render(
      <PreferencesProvider>
        <NewsDashboard />
      </PreferencesProvider>,
    )

    const [sourceManagerButton] = await screen.findAllByRole('button', { name: 'Manage sources' })
    fireEvent.click(sourceManagerButton)
    const manager = screen.getByLabelText('Manage news sources')
    fireEvent.click(within(manager).getByRole('button', { name: 'GitHub' }))

    const stored = JSON.parse(window.localStorage.getItem('focusgo.news.preferences.v1') ?? '{}')
    expect(stored.enabledSourceIds).not.toContain('github')
  })

  it('shows the international category and filters world sources', async () => {
    fetchApiMock.mockImplementation((path: string) => {
      if (path === '/news/sources') return Promise.resolve(jsonResponse({ sources: sourcesWithForeign }))
      if (path.includes('id=bbc_world')) {
        return Promise.resolve(jsonResponse({
          status: 'success',
          id: 'bbc_world',
          updatedTime: 1000,
          items: [{ id: '1', title: 'BBC story', url: 'https://www.bbc.com/news/world-1' }],
        }))
      }
      return Promise.resolve(jsonResponse({ status: 'success', id: 'other', updatedTime: 1000, items: [] }))
    })

    render(
      <PreferencesProvider>
        <NewsDashboard />
      </PreferencesProvider>,
    )

    fireEvent.click(await screen.findByRole('tab', { name: /World/ }))

    expect(await screen.findByText('BBC World')).toBeInTheDocument()
    expect(screen.queryByText('知乎')).not.toBeInTheDocument()
  })

  it('groups world, tech, and finance sources in the source manager', async () => {
    fetchApiMock.mockImplementation((path: string) => {
      if (path === '/news/sources') return Promise.resolve(jsonResponse({ sources: sourcesWithForeign }))
      return Promise.resolve(jsonResponse({ status: 'success', id: 'source', updatedTime: 1000, items: [] }))
    })

    render(
      <PreferencesProvider>
        <NewsDashboard />
      </PreferencesProvider>,
    )

    const [sourceManagerButton] = await screen.findAllByRole('button', { name: 'Manage sources' })
    fireEvent.click(sourceManagerButton)
    const manager = screen.getByLabelText('Manage news sources')

    expect(within(manager).getByText('World')).toBeInTheDocument()
    expect(within(manager).getByText('Tech')).toBeInTheDocument()
    expect(within(manager).getByText('Finance')).toBeInTheDocument()
    // Match the source toggle exactly — each row also has an "Add <name> to Custom" star button.
    expect(within(manager).getByRole('button', { name: 'BBC World' })).toBeInTheDocument()
    expect(within(manager).getByRole('button', { name: 'GitHub' })).toBeInTheDocument()
    expect(within(manager).getByRole('button', { name: 'CNBC Business' })).toBeInTheDocument()
  })

  it('loads old stored preferences that do not include the world category', async () => {
    window.localStorage.setItem('focusgo.news.preferences.v1', JSON.stringify({
      enabledSourceIds: ['zhihu'],
      sourceOrder: ['zhihu'],
      density: 'compact',
      selectedCategory: 'hot',
    }))
    fetchApiMock.mockImplementation((path: string) => {
      if (path === '/news/sources') return Promise.resolve(jsonResponse({ sources: sourcesWithForeign }))
      return Promise.resolve(jsonResponse({ status: 'success', id: 'zhihu', updatedTime: 1000, items: [] }))
    })

    render(
      <PreferencesProvider>
        <NewsDashboard />
      </PreferencesProvider>,
    )

    expect(await screen.findByRole('tab', { name: /Trending/, selected: true })).toBeInTheDocument()
    expect(screen.getByText('知乎')).toBeInTheDocument()
    expect(screen.queryByText('BBC World')).not.toBeInTheDocument()
  })
})
