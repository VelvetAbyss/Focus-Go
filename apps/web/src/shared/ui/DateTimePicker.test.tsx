// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DateTimePicker } from './DateTimePicker'

vi.mock('../i18n/useI18n', async () => {
  const { mockUseI18n } = await import('../i18n/testMock')
  return { useI18n: mockUseI18n }
})

vi.mock('@/components/ui/calendar', () => ({
  Calendar: ({ onSelect }: { onSelect?: (value: Date | undefined) => void }) => (
    <div data-testid="calendar-single">
      <button type="button" onClick={() => onSelect?.(new Date(2026, 0, 20, 12, 0, 0, 0))}>
        Choose date
      </button>
    </div>
  ),
}))

afterEach(() => {
  cleanup()
})

describe('DateTimePicker', () => {
  it('emits date key after date selection', async () => {
    const user = userEvent.setup()
    const onDateChange = vi.fn()

    render(<DateTimePicker dateValue={null} timeValue={null} onDateChange={onDateChange} onTimeChange={vi.fn()} />)

    await user.click(screen.getByRole('button', { name: /select date/i }))
    await user.click(screen.getByRole('button', { name: 'Choose date' }))

    expect(onDateChange).toHaveBeenCalledWith('2026-01-20')
  })

  it('emits HH:mm time value via the typed-time input', async () => {
    const user = userEvent.setup()
    const onTimeChange = vi.fn()

    render(<DateTimePicker dateValue={null} timeValue={null} onDateChange={vi.fn()} onTimeChange={onTimeChange} />)

    await user.click(screen.getByRole('button', { name: /^time$/i }))
    const typed = screen.getByPlaceholderText('HH:MM')
    await user.type(typed, '10:30{Enter}')

    expect(onTimeChange).toHaveBeenCalledWith('10:30')
  })

  it('does not render clear action', async () => {
    const user = userEvent.setup()

    render(<DateTimePicker dateValue="2026-01-20" timeValue="10:30" onDateChange={vi.fn()} onTimeChange={vi.fn()} />)

    await user.click(screen.getByRole('button', { name: /jan/i }))
    expect(screen.queryByRole('button', { name: /clear/i })).not.toBeInTheDocument()
  })

  it('uses fluid trigger width classes', () => {
    render(<DateTimePicker dateValue={null} timeValue={null} onDateChange={vi.fn()} onTimeChange={vi.fn()} />)
    const trigger = screen.getByRole('button', { name: /select date/i })
    expect(trigger.className).toContain('w-full')
    expect(trigger.className).not.toContain('w-[212px]')
  })

  it('renders quick-time presets', async () => {
    const user = userEvent.setup()
    render(<DateTimePicker dateValue={null} timeValue={null} onDateChange={vi.fn()} onTimeChange={vi.fn()} />)

    await user.click(screen.getByRole('button', { name: /^time$/i }))

    expect(screen.getByRole('button', { name: '09:00' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '12:00' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '00:05' })).not.toBeInTheDocument()
  })

  it('does not submit a draft or clear the reminder while moving to a preset', async () => {
    const user = userEvent.setup()
    const onTimeChange = vi.fn()
    render(<DateTimePicker timeValue="10:30" onDateChange={vi.fn()} onTimeChange={onTimeChange} />)
    await user.click(screen.getByRole('button', { name: 'Time' }))
    const input = screen.getByPlaceholderText('HH:MM')
    await user.clear(input)
    await user.tab()
    expect(screen.getByRole('button', { name: '09:00' })).toHaveFocus()
    expect(onTimeChange).not.toHaveBeenCalled()
    await user.keyboard('{Enter}')
    expect(onTimeChange).toHaveBeenCalledTimes(1)
    expect(onTimeChange).toHaveBeenCalledWith('09:00')
  })

  it('keeps the input draft while expanding and collapsing, and cancels on Escape', async () => {
    const user = userEvent.setup()
    const onTimeChange = vi.fn()
    render(<DateTimePicker onDateChange={vi.fn()} onTimeChange={onTimeChange} />)
    await user.click(screen.getByRole('button', { name: 'Time' }))
    const input = screen.getByPlaceholderText('HH:MM')
    await user.type(input, '945')
    const toggle = screen.getByRole('button', { name: 'Show all times' })
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('00:05')).toBeInTheDocument()
    await user.click(toggle)
    expect(input).toHaveValue('945')
    await user.keyboard('{Escape}')
    expect(input).not.toBeInTheDocument()
    expect(onTimeChange).not.toHaveBeenCalled()
  })

  it('commits valid shorthand once on outside click and rejects malformed input', async () => {
    const user = userEvent.setup()
    const onTimeChange = vi.fn()
    render(<><DateTimePicker onDateChange={vi.fn()} onTimeChange={onTimeChange} /><button>Outside</button></>)
    await user.click(screen.getByRole('button', { name: 'Time' }))
    const input = screen.getByPlaceholderText('HH:MM')
    for (const text of ['25:90', '12:345', '1:2', '9am']) {
      await user.clear(input)
      await user.type(input, text + '{Enter}')
      expect(input).toHaveAttribute('aria-invalid', 'true')
      expect(onTimeChange).not.toHaveBeenCalled()
    }
    await user.clear(input)
    await user.type(input, '930')
    await user.click(screen.getByText('Outside'))
    expect(onTimeChange).toHaveBeenCalledTimes(1)
    expect(onTimeChange).toHaveBeenCalledWith('09:30')
  })

  it('clears an existing reminder time on explicit empty submission', async () => {
    const user = userEvent.setup()
    const onTimeChange = vi.fn()
    render(<DateTimePicker timeValue="10:30" onDateChange={vi.fn()} onTimeChange={onTimeChange} />)
    await user.click(screen.getByRole('button', { name: 'Time' }))
    await user.clear(screen.getByPlaceholderText('HH:MM'))
    await user.keyboard('{Enter}')
    expect(onTimeChange).toHaveBeenCalledTimes(1)
    expect(onTimeChange).toHaveBeenCalledWith(null)
  })
})
