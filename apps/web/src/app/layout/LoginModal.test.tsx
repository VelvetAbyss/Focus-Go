// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import LoginModal from './LoginModal'

const mocks = vi.hoisted(() => ({
  signInGoogle: vi.fn(),
  finishBetterAuthSession: vi.fn(),
}))

vi.mock('../../config/authClient', () => ({
  authClient: {
    signUp: vi.fn(),
    signInEmail: vi.fn(),
    signInUsername: vi.fn(),
    signInGoogle: mocks.signInGoogle,
  },
}))

vi.mock('../../config/authRuntime', () => ({
  finishBetterAuthSession: mocks.finishBetterAuthSession,
  getGoogleAuthCallbackURL: () => 'http://localhost:5173/?auth=google',
}))

vi.mock('../../features/payments/paymentFlow', () => ({
  consumePendingCheckout: vi.fn(() => null),
  startPremiumCheckout: vi.fn(),
}))

vi.mock('../../shared/i18n/useI18n', () => ({
  useI18n: () => ({ language: 'en' }),
}))

describe('LoginModal', () => {
  beforeEach(() => {
    localStorage.clear()
    mocks.signInGoogle.mockReset()
    mocks.finishBetterAuthSession.mockReset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('starts Google sign-in with the explicit OAuth return marker', async () => {
    mocks.signInGoogle.mockResolvedValue({ token: 'google-token', user: { id: 'user-1' } })
    mocks.finishBetterAuthSession.mockResolvedValue(undefined)
    render(<LoginModal onClose={vi.fn()} />)

    await userEvent.click(screen.getByRole('checkbox', { name: /I have read and agree/i }))
    await userEvent.click(screen.getByRole('button', { name: /continue with google/i }))

    await waitFor(() => {
      expect(mocks.signInGoogle).toHaveBeenCalledWith('http://localhost:5173/?auth=google', expect.objectContaining({ termsAccepted: true, privacyAcknowledged: true, locale: 'en' }))
    })
    expect(mocks.finishBetterAuthSession).toHaveBeenCalledWith('google-token', { id: 'user-1' })
  })
})

it('does not start Google registration before an explicit policy confirmation', async () => {
  mocks.signInGoogle.mockReset()
  render(<LoginModal onClose={vi.fn()} />)
  await userEvent.click(screen.getByRole('button', { name: /continue with google/i }))
  expect(mocks.signInGoogle).not.toHaveBeenCalled()
  expect(screen.getByText(/Google may create an account/)).toBeTruthy()
})

it('keeps provider progress on its own action and clears an old error on a mode change', async () => {
  const user = userEvent.setup()
  let fail!: (error: Error) => void
  mocks.signInGoogle.mockReturnValueOnce(new Promise((_, reject) => { fail = reject }))
  render(<LoginModal onClose={vi.fn()} />)
  const provider = screen.getByRole('button', { name: /continue with google/i })
  const submit = screen.getByRole('button', { name: 'Sign in' })
  const signup = screen.getByRole('tab', { name: 'Create account' })
  await user.click(screen.getByRole('checkbox', { name: /I have read and agree/i }))
  await user.click(provider)
  expect(provider).toHaveAttribute('aria-busy', 'true')
  expect(provider).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(mocks.signInGoogle).toHaveBeenCalledTimes(1)
  expect(submit).toHaveAttribute('aria-busy', 'false')
  expect(submit).toBeDisabled()
  expect(signup).toBeDisabled()
  fail(new Error('Provider unavailable'))
  expect(await screen.findByRole('alert')).toHaveTextContent('Provider unavailable')
  expect(provider).toHaveAttribute('aria-busy', 'false')
  expect(provider).toHaveFocus()
  await user.click(signup)
  expect(signup).toHaveAttribute('aria-selected', 'true')
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})
