import { PolicyConfirmationFields } from '../../shared/legal/PolicyConfirmationFields'
import { policyConfirmation } from '../../shared/legal/policies'
import { X, LogIn, UserPlus, Mail, KeyRound, Eye, EyeOff } from 'lucide-react'
import type { FormEvent, RefObject } from 'react'
import { useLayoutEffect, useRef, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import ActiveIndicator from '../../shared/motion/ActiveIndicator'
import { navigateTabs } from '../../shared/ui/tabNavigation'
import { authClient, desktopOAuthCallbackURL } from '../../config/authClient'
import { finishBetterAuthSession, getGoogleAuthCallbackURL } from '../../config/authRuntime'
import { getPlatform } from '../../platform'
import { useI18n } from '../../shared/i18n/useI18n'

type LoginModalProps = {
  onClose: () => void
  /** Opened because the session expired: say so, and that nothing local was lost. */
  reason?: 'expired'
  /** The triggering action may disappear with its parent popover. */
  returnFocusRef?: RefObject<HTMLButtonElement | null>
}

type Mode = 'login' | 'signup'

const looksLikeEmail = (value: string) => /\S+@\S+\.\S+/.test(value)

const REMEMBER_KEY = 'fg_remembered_account'

const LoginModal = ({ onClose, reason, returnFocusRef }: LoginModalProps) => {
  const { language } = useI18n()
  const [policyAccepted, setPolicyAccepted] = useState(false)
  const [mode, setMode] = useState<Mode>('login')
  const [account, setAccount] = useState(() => localStorage.getItem(REMEMBER_KEY) ?? '')
  const [email, setEmail] = useState('')
  const [username, setUsername] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [rememberMe, setRememberMe] = useState(() => localStorage.getItem(REMEMBER_KEY) !== null)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState<'form' | 'google' | null>(null)
  const loading = pending !== null

  const selectMode = (next: Mode) => {
    if (mode === next || loading) return
    setError(null)
    setMode(next)
  }

  const triggerRef = useRef<HTMLElement | null>(null)
  const errorRef = useRef<HTMLParagraphElement>(null)

  useLayoutEffect(() => {
    const alert = errorRef.current
    if (!alert) return
    // In short dialogs the message can push the focused action below the fold.
    const action = alert.closest('.login-modal__content')?.querySelector('.login-modal__cta:focus, .login-modal__google:focus')
    action?.scrollIntoView?.({ block: 'nearest' })
    alert.scrollIntoView?.({ block: 'nearest' })
  }, [error])

  const copy = {
    eyebrow: 'Focus&go',
    title: reason === 'expired'
      ? (language === 'zh' ? '登录已过期' : 'Your session expired')
      : mode === 'signup' ? (language === 'zh' ? '创建你的账号' : 'Create your account') : (language === 'zh' ? '登录你的账号' : 'Sign in to your account'),
    subtitle: reason === 'expired'
      ? (language === 'zh' ? '重新登录后继续同步，这台设备上的数据都还在。' : 'Sign in again to keep syncing. Everything on this device is still here.')
      : mode === 'signup'
        ? (language === 'zh' ? '注册时填写邮箱和用户名，登录时任选其一。' : 'Register with an email and a username. Use either to sign in.')
        : (language === 'zh' ? '使用邮箱、用户名或 Google 继续。' : 'Continue with email, username, or Google.'),
    account: language === 'zh' ? '邮箱或用户名' : 'Email or username',
    email: language === 'zh' ? '邮箱' : 'Email',
    username: language === 'zh' ? '用户名' : 'Username',
    name: language === 'zh' ? '显示名称（可选）' : 'Display name (optional)',
    password: language === 'zh' ? '密码' : 'Password',
    login: language === 'zh' ? '登录' : 'Sign in',
    signup: language === 'zh' ? '创建账号' : 'Create account',
    google: language === 'zh' ? '使用 Google 继续' : 'Continue with Google',
    passwordHint: language === 'zh' ? '至少 8 个字符。' : 'At least 8 characters.',
    rememberMe: language === 'zh' ? '记住我' : 'Remember me',
    showPassword: language === 'zh' ? '显示密码' : 'Show password',
    hidePassword: language === 'zh' ? '隐藏密码' : 'Hide password',
  }

  const finishAuth = async (token?: string, user?: unknown) => {
    if (!token || !user) throw new Error(language === 'zh' ? '登录响应缺少会话。' : 'Missing session in auth response.')
    await finishBetterAuthSession(token, user)
    onClose()
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (loading) return
    setError(null)
    setPending('form')
    try {
      if (mode === 'signup') {
        if (!policyAccepted) throw new Error(language === 'zh' ? '请先阅读并确认当前条款和隐私告知。' : 'Please read and confirm the current terms and privacy notice.')
        const result = await authClient.signUp({
          email: email.trim(),
          username: username.trim(),
          name: name.trim() || username.trim() || email.trim(),
          password,
          policyAcceptance: policyConfirmation(language),
        })
        await finishAuth(result.token, result.user)
      } else if (looksLikeEmail(account.trim())) {
        const result = await authClient.signInEmail({ email: account.trim(), password, rememberMe })
        if (rememberMe) {
          localStorage.setItem(REMEMBER_KEY, account.trim())
        } else {
          localStorage.removeItem(REMEMBER_KEY)
        }
        await finishAuth(result.token, result.user)
      } else {
        const result = await authClient.signInUsername({ username: account.trim(), password })
        if (rememberMe) {
          localStorage.setItem(REMEMBER_KEY, account.trim())
        } else {
          localStorage.removeItem(REMEMBER_KEY)
        }
        await finishAuth(result.token, result.user)
      }
    } catch (err) {
      setError(err instanceof Error && err.message === 'POLICY_CONFIRMATION_REQUIRED' ? (language === 'zh' ? '政策版本已变化，请刷新页面、阅读新版后重新确认。' : 'The policy edition changed. Refresh, review the new edition and confirm again.') : err instanceof Error ? err.message : (language === 'zh' ? '登录失败。' : 'Sign in failed.'))
    } finally {
      setPending(null)
    }
  }

  const handleGoogle = async () => {
    if (loading) return
    if (!policyAccepted) { setError(language === 'zh' ? 'Google 首次登录可能创建账号，请先阅读并确认条款和隐私告知。' : 'Google may create an account on first sign-in. Read and confirm the terms and privacy notice first.'); return }
    setError(null)
    setPending('google')
    try {
      // Desktop: route the callback to the server endpoint that deep-links back,
      // and open the provider in the system browser (Google blocks embedded
      // webviews). The global deep-link handler completes the session on return.
      const platform = getPlatform()
      const callbackURL = platform.isDesktop ? await desktopOAuthCallbackURL() : getGoogleAuthCallbackURL()
      const result = await authClient.signInGoogle(callbackURL, policyConfirmation(language))
      if (result.url) {
        if (platform.isDesktop) {
          await platform.openExternal(result.url)
          setPending(null)
          return
        }
        window.location.href = result.url
        return
      }
      await finishAuth(result.token, result.user)
    } catch (err) {
      setError(err instanceof Error && err.message === 'POLICY_CONFIRMATION_REQUIRED' ? (language === 'zh' ? '政策版本已变化，请刷新页面、阅读新版后重新确认。' : 'The policy edition changed. Refresh, review the new edition and confirm again.') : err instanceof Error ? err.message : (language === 'zh' ? 'Google 登录失败。' : 'Google sign in failed.'))
      setPending(null)
    }
  }

  return (
    <Dialog.Root open onOpenChange={open => { if (!open) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="login-modal-backdrop">
          <Dialog.Content
            className="login-modal login-modal--auth"
            aria-modal="true"
            onOpenAutoFocus={() => {
              triggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
            }}
            onCloseAutoFocus={event => {
              event.preventDefault()
              // Focusing a restricted guest action would immediately open the same dialog.
              const trigger = returnFocusRef?.current ?? triggerRef.current
              const gated = trigger?.closest('[data-auth-gated]') && !trigger.closest('[data-auth-preview-allowed="true"]')
              const target = gated || trigger?.closest('[inert]') || !trigger?.isConnected || trigger === document.body
                ? document.querySelector<HTMLElement>('.focus-shell__mobile-bar [aria-controls="workspace-navigation"], .sidebar-user-panel--guest')
                : trigger
              target?.focus({ preventScroll: true })
            }}
          >
        <div className="login-modal__bar">
          <p className="login-modal__eyebrow">{copy.eyebrow}</p>
          <button type="button" className="login-modal__close" onClick={onClose} aria-label={language === 'zh' ? '关闭' : 'Close'}>
            <X size={15} />
          </button>
        </div>

        <div className="login-modal__content">
          <div className="login-modal__header">
            <Dialog.Title className="login-modal__title">{copy.title}</Dialog.Title>
            <Dialog.Description className="login-modal__subtitle">{copy.subtitle}</Dialog.Description>
          </div>

          <div className="login-modal__tabs" role="tablist" aria-label={copy.title} onKeyDown={navigateTabs}>
            <ActiveIndicator />
            <button type="button" role="tab" aria-selected={mode === 'login'} tabIndex={mode === 'login' ? 0 : -1} className={mode === 'login' ? 'is-active' : ''} disabled={loading} onClick={() => selectMode('login')}>
              {copy.login}
            </button>
            <button type="button" role="tab" aria-selected={mode === 'signup'} tabIndex={mode === 'signup' ? 0 : -1} className={mode === 'signup' ? 'is-active' : ''} disabled={loading} onClick={() => selectMode('signup')}>
              {copy.signup}
            </button>
          </div>

          <form className="login-modal__form" onSubmit={(event) => void handleSubmit(event)}>
            {mode === 'signup' ? (
              <>
                <label className="login-modal__field fg-reveal">
                  <span>{copy.email}</span>
                  <div>
                    <Mail size={14} />
                    <input value={email} onChange={(event) => setEmail(event.target.value)} type="email" autoComplete="email" required />
                  </div>
                </label>
                <label className="login-modal__field fg-reveal">
                  <span>{copy.username}</span>
                  <div>
                    <UserPlus size={14} />
                    <input value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" required minLength={3} maxLength={30} />
                  </div>
                </label>
                <label className="login-modal__field fg-reveal">
                  <span>{copy.name}</span>
                  <div>
                    <LogIn size={14} />
                    <input value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" />
                  </div>
                </label>
              </>
            ) : (
              <label className="login-modal__field fg-reveal">
                <span>{copy.account}</span>
                <div>
                  <Mail size={14} />
                  <input value={account} onChange={(event) => setAccount(event.target.value)} autoComplete="username" required />
                </div>
              </label>
            )}

            <label className="login-modal__field">
              <span className="login-modal__password-label">
                {copy.password}
                {mode === 'signup' && <small>{copy.passwordHint}</small>}
              </span>
              <div>
                <KeyRound size={14} />
                <input
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  required
                  minLength={8}
                  maxLength={128}
                />
                <button
                  type="button"
                  className="login-modal__pw-toggle"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? copy.hidePassword : copy.showPassword}
                >
                  {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
            </label>

            {mode === 'login' && (
              <label className="login-modal__remember">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                />
                <span>{copy.rememberMe}</span>
              </label>
            )}

            <PolicyConfirmationFields language={language} checked={policyAccepted} onChange={setPolicyAccepted} required={mode === 'signup'} disabled={loading} />
            {error ? <p ref={errorRef} role="alert" className="login-modal__error fg-reveal">{error}</p> : null}

            <button type="submit" className="login-modal__cta" aria-busy={pending === 'form'}
              aria-disabled={pending === 'form' || undefined} disabled={pending === 'google' || (mode === 'signup' && !policyAccepted)}>
              {pending === 'form' ? (
                <span className="login-modal__spinner" />
              ) : mode === 'signup' ? (
                <UserPlus size={14} />
              ) : (
                <LogIn size={14} />
              )}
              {pending === 'form' ? (language === 'zh' ? '请稍候…' : 'Please wait…') : (mode === 'signup' ? copy.signup : copy.login)}
            </button>
          </form>

          <div className="login-modal__divider">
            <span>{language === 'zh' ? '或' : 'or'}</span>
          </div>

          <button type="button" className="login-modal__google fg-action" aria-busy={pending === 'google'}
            aria-disabled={pending === 'google' || undefined} disabled={pending === 'form'} onClick={() => void handleGoogle()}>
            <GoogleIcon />
            {copy.google}
          </button>
        </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

const GoogleIcon = () => (
  <svg width="16" height="16" viewBox="0 0 18 18" xmlns="http://www.w3.org/2000/svg">
    <path d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844c-.209 1.125-.843 2.078-1.796 2.717v2.258h2.908c1.702-1.567 2.684-3.875 2.684-6.615z" fill="#4285F4"/>
    <path d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18z" fill="#34A853"/>
    <path d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332z" fill="#FBBC05"/>
    <path d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58z" fill="#EA4335"/>
  </svg>
)

export default LoginModal
