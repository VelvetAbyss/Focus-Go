// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DateRangePicker } from './DateRangePicker'

vi.mock('../i18n/useI18n', async () => {
  const { mockUseI18n } = await import('../i18n/testMock')
  return { useI18n: mockUseI18n }
})

afterEach(cleanup)

describe('DateRangePicker', () => {
  const existing = { startDate: '2026-01-10', endDate: '2026-01-12' }

  it('waits for a second explicit pick even when the calendar supplies a full range', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<DateRangePicker onChange={onChange} />)
    const trigger = screen.getByRole('button', { name: /select range/i })
    expect(trigger.className).toContain('w-full')
    await user.click(trigger)
    expect(screen.getAllByRole('grid')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: /clear/i })).not.toBeInTheDocument()

    await user.click(screen.getByText('10'))
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByText(/choose end date/i)).toHaveAttribute('role', 'status')
    await user.click(screen.getByText('12'))
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith({
      startDate: expect.stringMatching(/-10$/),
      endDate: expect.stringMatching(/-12$/),
    })
  })

  it('replaces both endpoints and normalizes a reversed selection', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<DateRangePicker value={existing} onChange={onChange} />)
    await user.click(screen.getByRole('button', { name: /jan/i }))
    await user.click(screen.getByText('28'))
    expect(onChange).not.toHaveBeenCalled()
    await user.click(screen.getByText('21'))
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith({ startDate: '2026-01-21', endDate: '2026-01-28' })
  })

  it('discards a partial pick on Escape and accepts two picks on the same day', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<DateRangePicker value={existing} onChange={onChange} />)
    const trigger = screen.getByRole('button', { name: /jan/i })
    await user.click(trigger)
    await user.click(screen.getByText('15'))
    await user.keyboard('{Escape}')
    expect(onChange).not.toHaveBeenCalled()
    await user.click(trigger)
    await user.click(screen.getByText('10'))
    expect(onChange).not.toHaveBeenCalled()
    await user.click(screen.getByText('10'))
    expect(onChange).toHaveBeenCalledWith({ startDate: '2026-01-10', endDate: '2026-01-10' })
  })

  it('resets a partial pick if the saved range changes on another device', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    const view = render(<DateRangePicker value={existing} onChange={onChange} />)
    await user.click(screen.getByRole('button', { name: /jan/i }))
    await user.click(screen.getByText('18'))
    view.rerender(<DateRangePicker value={{ ...existing, endDate: '2026-01-14' }} onChange={onChange} />)
    await user.click(screen.getByText('24'))
    expect(onChange).not.toHaveBeenCalled()
    await user.click(screen.getByText('26'))
    expect(onChange).toHaveBeenCalledWith({ startDate: '2026-01-24', endDate: '2026-01-26' })
  })
})
