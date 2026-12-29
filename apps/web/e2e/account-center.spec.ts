import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'
let apiProcess: ChildProcess, webProcess: ChildProcess, apiBase: string
const waitForPort = (child: ChildProcess) => new Promise<number>((done, reject) => {
  let output = ''
  const timeout = setTimeout(() => reject(new Error(`Account API timeout: ${output}`)), 15_000)
  child.stdout?.on('data', chunk => { output += String(chunk); const match = output.match(/\{"port":(\d+)\}/); if (match) { clearTimeout(timeout); done(Number(match[1])) } })
  child.stderr?.on('data', chunk => { output += String(chunk) })
  child.on('exit', code => { clearTimeout(timeout); reject(new Error(`Account API exit ${code}: ${output}`)) })
})
test.beforeAll(async () => {
  apiProcess = spawn(process.execPath, [resolve('focus-go-api/test/fixtures/account-browser-server.js')], { cwd: resolve('focus-go-api') })
  apiBase = `http://127.0.0.1:${await waitForPort(apiProcess)}`
  webProcess = spawn(process.execPath, [resolve('../../node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '5186', '--strictPort'], { cwd: process.cwd(), env: { ...process.env, VITE_API_BASE: apiBase, VITE_AUTH_API_BASE: `${apiBase}/api/auth` } })
  for (let attempt = 0; attempt < 100; attempt++) {
    try { if ((await fetch('http://127.0.0.1:5186/')).ok) return } catch { /* wait for Vite */ }
    if (webProcess.exitCode !== null) throw new Error('Account Vite exited')
    await new Promise(done => setTimeout(done, 200))
  }
  throw new Error('Account Vite timed out')
})
test.afterAll(() => { webProcess?.kill('SIGTERM'); apiProcess?.kill('SIGTERM') })
const signIn = async (path: string, body: Record<string, string>) => {
  const response = await fetch(`${apiBase}/api/auth/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:5186' }, body: JSON.stringify(path === 'sign-up/email' ? { ...body, policyAcceptance: { termsAccepted: true, privacyAcknowledged: true, termsVersion: '2026-10-19', privacyVersion: '2026-10-19', locale: 'en' } } : body) })
  expect(response.ok, await response.text()).toBe(true)
  const cookie = response.headers.getSetCookie().find(value => value.startsWith('better-auth.session_token='))!
  expect(cookie).toBeTruthy()
  return { name: 'better-auth.session_token', value: cookie.split(';')[0].split('=').slice(1).join('='), url: apiBase }
}
test('account export keeps focus, flushes editors and abandons a closed panel', async ({ page, context }) => {
  await context.addCookies([await signIn('sign-up/email', {
    email: `backup-${crypto.randomUUID()}@example.test`, name: 'Backup Test', password: 'fixture-password-123',
  })])
  await page.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
  await page.goto('/workspace/settings')
  await page.locator('.sidebar-user-panel--signed-in').click()
  const dialog = page.locator('.acct-center-v2')
  await dialog.getByRole('button', { name: 'Account settings', exact: true }).click()
  await dialog.getByRole('button', { name: 'Data & privacy' }).click()
  const button = dialog.getByRole('button', { name: 'Export local data' })
  const message = dialog.locator('#account-export-result')
  await page.evaluate(() => {
    window.addEventListener('focusgo:prepare-update', event => {
      const detail = (event as CustomEvent).detail
      detail.waitUntil(Promise.reject(new Error('Fixture write failed')))
    }, { once: true })
  })
  await button.press('Enter')
  await expect(message).toHaveText('Failed to export backup.')
  await expect(button).toBeFocused()
  await Promise.all([page.waitForEvent('download'), button.press('Enter')])
  await expect(message).toHaveText('ZIP backup download started.')
  await expect(button).toBeFocused()
  await page.evaluate(() => {
    window.addEventListener('focusgo:prepare-update', event => {
      document.body.dataset.flushing = 'yes'
      const detail = (event as CustomEvent).detail
      detail.waitUntil(new Promise(resolve => window.addEventListener('release-fixture', resolve, { once: true })))
    }, { once: true })
  })
  const downloads: string[] = []
  page.on('download', download => downloads.push(download.suggestedFilename()))
  await button.click()
  await expect(page.locator('body')).toHaveAttribute('data-flushing', 'yes')
  await expect(button).toHaveAttribute('aria-busy', 'true')
  await expect(button).toBeFocused()
  await dialog.locator('.acct-subpanel-back').click()
  await page.evaluate(() => window.dispatchEvent(new Event('release-fixture')))
  await dialog.getByRole('button', { name: 'Account settings', exact: true }).click()
  await dialog.getByRole('button', { name: 'Data & privacy' }).click()
  await expect(button).toBeEnabled()
  await expect(message).toHaveCount(0)
  await Promise.all([page.waitForEvent('download'), button.click()])
  expect(downloads).toHaveLength(1)
})

test('settings waits for editors and cancels a backup if the device owner changes during compression', async ({ page, context }) => {
  await context.addCookies([await signIn('sign-up/email', {
    email: `settings-${crypto.randomUUID()}@example.test`, name: 'Settings Test', password: 'fixture-password-123',
  })])
  await page.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
  await page.goto('/workspace/settings?section=data')
  await expect(page.getByRole('switch', { name: 'Toggle cloud sync' })).toBeVisible()
  const button = page.getByRole('button', { name: 'Export ZIP' })
  const result = page.locator('#backup-export-result')
  const downloads: string[] = []
  page.on('download', item => downloads.push(item.suggestedFilename()))
  await page.evaluate(() => {
    window.addEventListener('focusgo:prepare-update', event => {
      const { detail } = event as CustomEvent<{ waitUntil: (promise: Promise<unknown>) => void }>
      detail.waitUntil(Promise.reject(new Error('Fixture editor write failed')))
    }, { once: true })
  })
  await button.click()
  await expect(result).toHaveText('Failed to export backup.')
  await expect(button).toBeFocused()
  await page.evaluate(() => {
    const create = URL.createObjectURL
    const revoke = URL.revokeObjectURL
    let archive: string
    URL.createObjectURL = blob => {
      const url = create(blob)
      if (blob instanceof Blob && blob.type === 'application/zip') {
        archive = url
        localStorage.setItem('focusgo:local-account-owner', 'peer-owner')
      }
      return url
    }
    URL.revokeObjectURL = url => {
      if (url === archive) document.body.dataset.archiveReleased = 'yes'
      revoke(url)
    }
  })
  await button.press('Enter')
  await expect(page.locator('body')).toHaveAttribute('data-archive-released', 'yes')
  await expect(result).toHaveText('The account on this device changed. Check your account before trying again.')
  await expect(button).toBeEnabled()
  expect(downloads).toEqual([])
})

test('account panels retain keyboard focus through navigation and a failed retry', async ({ browser }) => {
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } })
  try {
    await context.addCookies([await signIn('sign-up/email', {
      email: `focus-${crypto.randomUUID()}@example.test`, name: 'Focus Test', password: 'fixture-password-123',
    })])
    await context.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
    const page = await context.newPage()
    await page.goto('http://127.0.0.1:5186/workspace/settings')
    const menu = page.getByRole('button', { name: 'Open navigation' })
    await menu.click()
    await page.locator('.sidebar-user-panel--signed-in').click()
    const dialog = page.locator('.acct-center-v2')
    const growth = dialog.getByRole('button', { name: 'Growth review' })
    const back = dialog.locator('.acct-subpanel-back')
    await growth.click()
    await expect(back).toBeFocused()
    await back.press('Enter')
    await expect(growth).toBeFocused()

    await dialog.getByRole('button', { name: 'Account settings', exact: true }).click()
    let offline = true
    let release!: () => void
    const pending = new Promise<void>(resolve => { release = resolve })
    let hold = false
    await page.route('**/user/account', async route => {
      if (hold) await pending
      if (offline) await route.abort('failed')
      else await route.continue()
    })
    const email = dialog.getByRole('button', { name: 'Email & Login' })
    await email.click()
    const retry = dialog.locator('.acct-load-error button')
    await expect(retry).toBeVisible()
    // Wait for the panel's entrance to settle before comparing screen coordinates.
    await retry.hover()
    await dialog.evaluate(async root => {
      const content = root.querySelector('.acct-center-content')
      const entrances = [...root.getAnimations(), ...(content?.getAnimations() ?? [])]
      await Promise.all(entrances.map(animation => animation.finished))
    })
    const initial = await retry.boundingBox()
    hold = true
    try {
      await retry.click()
      await expect(retry).toHaveAttribute('aria-busy', 'true')
      await expect(retry).toBeFocused()
      expect(await retry.boundingBox()).toEqual(initial)
    } finally {
      release()
    }
    await expect(retry).toHaveAttribute('aria-busy', 'false')
    await expect(retry).toBeFocused()
    offline = false
    await retry.press('Enter')
    await expect(email).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(menu).toBeFocused()
  } finally {
    await context.close()
  }
})

test('real profile sync, offline save, password and deletion', async ({ browser }) => {
  const credentials = { email: `account-${crypto.randomUUID()}@example.test`, password: 'original-password-123' }
  const cookieA = await signIn('sign-up/email', { ...credentials, name: 'Account Test' }), cookieB = await signIn('sign-in/email', credentials)
  const a = await browser.newContext({ serviceWorkers: 'block' }), b = await browser.newContext({ serviceWorkers: 'block' })
  a.setDefaultTimeout(15_000); b.setDefaultTimeout(15_000)
  await mkdir('artifacts/account-center', { recursive: true })
  try {
    await a.addCookies([cookieA]); await b.addCookies([cookieB])
    for (const context of [a,b]) await context.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
    const page = await a.newPage(), other = await b.newPage()
    const errors: string[] = []; page.on('pageerror', error => errors.push(error.message))
    await page.goto('/workspace/settings'); await other.goto('/workspace/settings')
    await page.locator('.sidebar-user-panel--signed-in').click()
    await page.screenshot({ path: 'artifacts/account-center/menu-desktop.png' })
    await page.keyboard.press('Tab')
    expect(await page.getByRole('dialog').evaluate(el => el.contains(document.activeElement))).toBe(true)
    await page.keyboard.press('Escape'); await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.locator('.sidebar-user-panel--signed-in')).toBeFocused()
    await page.locator('.sidebar-user-panel--signed-in').click()
    await page.getByRole('button', { name: 'Account settings', exact: true }).click()
    await expect(page.getByRole('dialog').getByRole('status')).toContainText('Profile synced')
    await page.getByLabel('Display Name', { exact: true }).fill('Cloud Name')
    await page.locator('#account-bio').fill('Saved on both devices')
    const avatar = await page.evaluate(() => { const canvas = document.createElement('canvas'); canvas.width = canvas.height = 32; const ctx = canvas.getContext('2d')!; ctx.fillStyle = '#1b4f4a'; ctx.fillRect(0,0,32,32); return canvas.toDataURL('image/png').split(',')[1] })
    await page.locator('input[type=file]').setInputFiles({ name: 'avatar.png', mimeType: 'image/png', buffer: Buffer.from(avatar, 'base64') })
    await expect(page.locator('.acct-edit-avatar-img')).toBeVisible()
    await page.getByRole('button', { name: 'Save Changes', exact: true }).click()
    await expect(page.getByRole('dialog').getByRole('status')).toContainText('Profile synced')
    await other.reload(); await expect(other.locator('.sidebar-user-panel__name')).toHaveText('Cloud Name')
    await a.setOffline(true)
    await page.locator('#account-bio').fill('Offline draft retained')
    await page.getByRole('button', { name: 'Save Changes', exact: true }).click()
    await expect(page.getByRole('dialog').getByRole('status')).toContainText('Saved locally')
    await a.setOffline(false); await expect(page.getByRole('dialog').getByRole('status')).toContainText('Profile synced')
    await other.reload(); await other.locator('.sidebar-user-panel--signed-in').click(); await other.getByRole('button', { name: 'Account settings', exact: true }).click()
    await expect(other.locator('#account-bio')).toHaveValue('Offline draft retained')
    await expect(other.locator('.acct-edit-avatar-img')).toHaveAttribute('src', /^data:image\/jpeg;base64,/)
    await page.screenshot({ path: 'artifacts/account-center/profile-desktop.png' })
    await page.getByRole('navigation', { name: 'Account settings' }).getByRole('button', { name: 'Account Security' }).click()
    await expect(page.getByText('This device', { exact: true })).toBeVisible()
    await page.getByLabel('Current password', { exact: true }).fill(credentials.password)
    await page.getByLabel('New password (8–128 characters)', { exact: true }).fill('updated-password-456')
    await page.getByRole('button', { name: 'Change password', exact: true }).click()
    await expect(page.getByRole('dialog').getByRole('status')).toContainText('Password updated')
    expect((await b.request.get(apiBase + '/user/profile')).status()).toBe(401)
    await page.screenshot({ path: 'artifacts/account-center/security-desktop.png' })
    await page.setViewportSize({ width: 390, height: 844 }); await page.evaluate(() => document.documentElement.dataset.theme = 'dark')
    await page.screenshot({ path: 'artifacts/account-center/security-mobile-dark.png' })
    expect(await page.locator('[role="dialog"]').evaluate(el => el.scrollWidth > el.clientWidth)).toBe(false)
    await page.getByRole('navigation', { name: 'Account settings' }).getByRole('button', { name: 'Data & privacy' }).click()
    await page.getByRole('button', { name: 'Request account deletion', exact: true }).click()
    await page.getByLabel('Enter your account email to confirm').fill(credentials.email)
    await page.getByLabel('Current password', { exact: true }).fill('wrong-password')
    await page.getByRole('button', { name: 'Disable account & request deletion' }).click()
    await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Check your current password')
    await expect(page.locator('.sidebar-user-panel--signed-in')).toBeAttached()
    expect((await a.request.get(apiBase + '/user/profile')).status()).toBe(200)
    await page.getByLabel('Current password', { exact: true }).fill('updated-password-456')
    await page.getByRole('button', { name: 'Disable account & request deletion' }).click()
    await page.locator('.focus-shell__mobile-bar [aria-controls="workspace-navigation"]').click()
    await expect(page.locator('.sidebar-user-panel--guest')).toBeVisible()
    expect((await a.request.get(apiBase + '/user/profile')).status()).toBe(401)
    expect(errors).toEqual([])
  } finally { await a.close(); await b.close() }
})

test('Chinese account layout preserves note text zoom after reload', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' })
  context.setDefaultTimeout(15_000)
  const cookie = await signIn('sign-up/email', { email: `zoom-${crypto.randomUUID()}@example.test`, password: 'test-only-password-123', name: '中文账号' })
  try {
    await context.addCookies([cookie]); await context.addInitScript(() => localStorage.setItem('workbench.ui.language', 'zh'))
    const page = await context.newPage(); await page.goto('/note')
    await page.getByRole('button', { name: '新建笔记', exact: true }).first().click()
    await page.getByRole('button', { name: '外观', exact: true }).click()
    const appearance = page.locator('[data-note-floating-panel="appearance"]')
    const zoom = appearance.locator('input[type=range]').last()
    await zoom.focus(); await zoom.press('ArrowRight')
    await expect(page.locator('.note-editor__content')).toHaveCSS('zoom', '1.05')
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.locator('.note-editor__content')).toHaveCSS('zoom', '1.05')
    await page.locator('.sidebar-user-panel--signed-in').click()
    await page.getByRole('button', { name: '账户设置', exact: true }).click()
    await expect(page.getByRole('dialog').getByRole('status')).toContainText('资料已同步')
    await page.screenshot({ path: 'artifacts/account-center/profile-chinese.png' })
    await page.getByRole('button', { name: '关闭', exact: true }).click()
    await expect(page.locator('.note-editor__content')).toHaveCSS('zoom', '1.05')
  } finally { await context.close() }
})


test('public policies have bilingual, archived and mobile views without sign-in', async ({ page }) => {
  await mkdir('artifacts/policy-foundation', { recursive: true })
  await page.goto('/legal/terms-of-service?lang=en')
  await expect(page.getByRole('heading', { name: 'Terms of Service', exact: true })).toBeVisible()
  await expect(page.getByText(/Focus&Go is operated personally by Dylan Feng/)).toBeVisible()
  await expect(page.locator('.app-shell, .login-modal-backdrop')).toHaveCount(0)
  await page.screenshot({ path: 'artifacts/policy-foundation/terms-english.png', fullPage: true })
  await page.getByRole('button', { name: '中文', exact: true }).click()
  await expect(page.getByRole('heading', { name: '服务条款', exact: true })).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: 'artifacts/policy-foundation/terms-chinese-mobile.png', fullPage: true })
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false)
  await page.getByRole('link', { name: /2026-03-30/ }).click()
  await expect(page.getByRole('note')).toContainText('历史文本，已停用')
  await page.goto('/legal/privacy-policy?lang=en')
  await expect(page.getByRole('heading', { name: 'Privacy Policy', exact: true })).toBeVisible()
  await page.goto('/legal/privacy-policy?lang=en&version=unknown')
  await expect(page.getByRole('heading', { name: 'Policy edition not found' })).toBeVisible()
})

test('registration records explicit confirmation and legacy notice remains optional', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' })
  await context.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
  try {
    const page = await context.newPage()
    await page.goto('/')
    await page.locator('.focus-shell__mobile-bar [aria-controls="workspace-navigation"]').click()
    await page.locator('.sidebar-user-panel--guest').click()
    const dialog = page.locator('.login-modal')
    await dialog.getByRole('tab', { name: 'Create account', exact: true }).click()
    const submit = dialog.locator('button[type=submit]')
    await expect(submit).toBeDisabled()
    const email = `policy-${crypto.randomUUID()}@example.test`
    await dialog.getByLabel('Email', { exact: true }).fill(email)
    await dialog.getByLabel('Username', { exact: true }).fill('policy_user')
    await dialog.locator('input[autocomplete=new-password]').fill('test-only-password-123')
    const terms = dialog.getByRole('link', { name: 'Terms of Service', exact: true })
    const [policyPage] = await Promise.all([context.waitForEvent('page'), terms.click()])
    await expect(policyPage.getByRole('heading', { name: 'Terms of Service', exact: true })).toBeVisible()
    await policyPage.close()
    await expect(dialog.getByLabel('Email', { exact: true })).toHaveValue(email)
    await dialog.locator('.policy-confirmation input[type=checkbox]').check()
    await expect(submit).toBeEnabled()
    await mkdir('artifacts/policy-foundation', { recursive: true })
    await dialog.screenshot({ path: 'artifacts/policy-foundation/registration-mobile.png' })
    expect(await dialog.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(false)
    await submit.click()
    await expect(dialog).toBeHidden()
    await page.locator('.focus-shell__mobile-bar [aria-controls="workspace-navigation"]').click()
    await expect(page.locator('.sidebar-user-panel--signed-in')).toBeVisible()
    const current = await context.request.get(apiBase + '/user/policy')
    expect(current.status()).toBe(200)
    const status = await current.json()
    expect(status.acceptance).toMatchObject({ termsVersion: '2026-10-19', privacyVersion: '2026-10-19', locale: 'en', source: 'email-registration' })
    expect(status.acceptance.acceptedAt).toBeGreaterThan(Date.now() - 120_000)
    expect((await context.request.post(apiBase + '/__test/reset-policy-confirmation')).ok()).toBe(true)
    await page.reload()
    const notice = page.getByRole('complementary', { name: 'Policy update' })
    await expect(notice).toBeVisible()
    await notice.getByRole('button', { name: 'Later', exact: true }).click()
    expect((await (await context.request.get(apiBase + '/user/policy')).json()).acceptance).toBeNull()
    await page.reload()
    await notice.locator('summary').click()
    await expect(notice.getByRole('button', { name: 'Confirm this edition' })).toBeDisabled()
    await notice.locator('input[type=checkbox]').check()
    await notice.screenshot({ path: 'artifacts/policy-foundation/legacy-confirmation-mobile.png' })
    await notice.getByRole('button', { name: 'Confirm this edition' }).click()
    await expect(notice).toHaveCount(0)
    expect((await (await context.request.get(apiBase + '/user/policy')).json()).acceptance.source).toBe('account-confirmation')
  } finally { await context.close() }
})
