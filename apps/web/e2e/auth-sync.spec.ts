import { spawn, type ChildProcess } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'

let apiProcess: ChildProcess
let webProcess: ChildProcess
let apiBase: string

const startApi = async () => {
  const script = resolve(process.cwd(), 'focus-go-api/test/fixtures/sync-auth-browser-server.js')
  apiProcess = spawn(process.execPath, [script], { cwd: resolve(process.cwd(), 'focus-go-api') })
  let buffer = ''
  const port = await new Promise<number>((resolvePort, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Sync test API did not start: ${buffer}`)), 15_000)
    apiProcess.stderr?.on('data', chunk => { buffer += String(chunk) })
    apiProcess.stdout?.on('data', (chunk) => {
      buffer += String(chunk)
      const match = buffer.match(/\{"port":(\d+)\}/)
      if (match) {
        clearTimeout(timeout)
        resolvePort(Number(match[1]))
      }
    })
    apiProcess.on('exit', (code) => {
      clearTimeout(timeout)
      reject(new Error(`Sync test API exited ${code}: ${buffer}`))
    })
  })
  apiBase = `http://127.0.0.1:${port}`
}

const startWeb = async () => {
  const vite = resolve(process.cwd(), '../../node_modules/vite/bin/vite.js')
  webProcess = spawn(process.execPath, [vite, '--host', '127.0.0.1', '--port', '5178', '--strictPort'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      VITE_API_BASE: apiBase,
      VITE_AUTH_API_BASE: `${apiBase}/api/auth`,
    },
  })
  let lastError: unknown = null
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const response = await fetch('http://127.0.0.1:5178/')
      if (response.ok) return
    } catch (error) {
      lastError = error
    }
    if (webProcess.exitCode !== null) break
    await new Promise((resolveWait) => setTimeout(resolveWait, 200))
  }
  throw new Error(`Sync test Web did not start: ${String(lastError)}`)
}

const authRequest = async (path: string, body: Record<string, string>) => {
  const response = await fetch(`${apiBase}/api/auth/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:5178' },
    body: JSON.stringify(body),
  })
  expect(response.ok, await response.text()).toBe(true)
  const cookie = response.headers.getSetCookie().find((value) => value.startsWith('better-auth.session_token='))
  expect(cookie).toBeTruthy()
  const token = cookie!.split(';')[0].split('=').slice(1).join('=')
  return { name: 'better-auth.session_token', value: token, url: apiBase }
}

test.beforeAll(async () => {
  await startApi()
  await startWeb()
})

test.afterAll(async () => {
  webProcess?.kill('SIGTERM')
  apiProcess?.kill('SIGTERM')
})

test('two signed-in browsers keep legacy offline edits as reviewable conflict copies', async ({ browser }) => {
  test.setTimeout(120_000)
  const credentials = { email: `sync-${crypto.randomUUID()}@example.test`, password: 'test-only-password-1234' }
  const cookieA = await authRequest('sign-up/email', { ...credentials, name: 'Sync Browser Test' })
  const cookieB = await authRequest('sign-in/email', credentials)
  const contextA = await browser.newContext({ acceptDownloads: true, serviceWorkers: 'block' })
  const contextB = await browser.newContext({ acceptDownloads: true, serviceWorkers: 'block' })
  try {
    await contextA.addCookies([cookieA])
    await contextB.addCookies([cookieB])
    for (const context of [contextA, contextB]) {
      await context.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
    }
    const pageA = await contextA.newPage()
    const pageB = await contextB.newPage()
    await pageA.goto('/note')
    await pageA.getByRole('button', { name: 'New note' }).first().click()
    const editorA = pageA.locator('.note-editor .ProseMirror')
    await editorA.fill('Initial shared note')
    const noteId = new URL(pageA.url()).searchParams.get('note')!
    await expect.poll(async () => pageA.evaluate(async (id) =>
      (await (await import('/src/data/db/index.ts')).db.notes.get(id))?.contentMd, noteId,
    )).toContain('Initial shared note')
    await pageA.evaluate(async () => (await import('/src/data/sync/rxdb.ts')).runRxdbSyncCycle())

    await pageB.goto('/workspace/settings')
    await pageB.evaluate(async () => (await import('/src/data/sync/rxdb.ts')).runRxdbSyncCycle())
    await pageB.goto(`/note?note=${noteId}`)
    const editorB = pageB.locator('.note-editor .ProseMirror')
    await expect(editorB).toContainText('Initial shared note')

    await contextB.setOffline(true)
    await editorB.fill('Second device offline edit')
    await expect.poll(async () => pageB.evaluate(async (id) =>
      (await (await import('/src/data/db/index.ts')).db.notes.get(id))?.contentMd, noteId,
    )).toContain('Second device offline edit')
    // Unmount the upgraded CRDT editor before simulating a legacy record.
    await pageB.getByRole('button', { name: 'New note' }).first().click()
    await expect(pageB).not.toHaveURL(new RegExp(`note=${noteId}`))
    // Simulate a pre-CRDT client: its text is still preserved as a conflict copy.
    await pageB.evaluate(async (id) => {
      await (await import('/src/data/db/index.ts')).db.notes.update(id, { crdtState: '', updatedAt: Date.now() })
    }, noteId)

    await editorA.fill('First device online edit')
    await expect.poll(async () => pageA.evaluate(async (id) =>
      (await (await import('/src/data/db/index.ts')).db.notes.get(id))?.contentMd, noteId,
    )).toContain('First device online edit')
    await pageA.evaluate(async () => (await import('/src/data/sync/rxdb.ts')).runRxdbSyncCycle())

    await contextB.setOffline(false)
    await pageB.evaluate(async () => (await import('/src/data/sync/rxdb.ts')).runRxdbSyncCycle())
    await expect.poll(async () => pageB.evaluate(async () =>
      (await (await import('/src/data/db/index.ts')).db.syncConflicts.toArray()).filter(item => item.entityType === 'notes').length,
    )).toBe(1)
    await expect.poll(async () => pageB.evaluate(async (id) =>
      (await (await import('/src/data/db/index.ts')).db.notes.get(id))?.contentMd, noteId,
    )).toContain('First device online edit')
    await pageB.goto(`/note?note=${noteId}`)
    await expect(editorB).toContainText('First device online edit')
    await pageB.reload()
    await expect(pageB.locator('.note-editor .ProseMirror')).toContainText('First device online edit')
    await pageB.getByRole('link', { name: 'Settings', exact: true }).click()
    await expect(pageB).toHaveURL(/\/settings/)
    await pageB.getByRole('tab', { name: /Data/ }).click()
    await expect(pageB.getByRole('heading', { name: 'Sync conflict copies' })).toBeVisible()
    const conflictId = await pageB.evaluate(async () => (await (await import('/src/data/db/index.ts')).db.syncConflicts.toArray()).find(item => item.entityType === 'notes')?.id)
    const conflictCard = pageB.getByTestId(`sync-conflict-${conflictId}`)
    await conflictCard.getByText('Compare copies').click()
    await expect(conflictCard.getByTestId('conflict-local-preview')).toContainText('Second device offline edit')
    await expect(conflictCard.getByTestId('conflict-remote-preview')).toContainText('First device online edit')
    const downloadPromise = pageB.waitForEvent('download')
    await conflictCard.getByRole('button', { name: 'Download both copies' }).click()
    const download = await downloadPromise
    const savedPath = await download.path()
    const conflict = JSON.parse(await readFile(savedPath!, 'utf8'))
    expect(conflict.localDocument.contentMd).toContain('Second device offline edit')
    expect(conflict.remoteDocument.contentMd).toContain('First device online edit')
    await conflictCard.getByRole('button', { name: 'Save local version as new note' }).click()
    await expect.poll(async () => pageB.evaluate(async () =>
      (await (await import('/src/data/db/index.ts')).db.syncConflicts.toArray()).find(item => item.entityType === 'notes')?.resolvedAt,
    )).toBeGreaterThan(0)
    const recoveredId = await pageB.evaluate(async () =>
      (await (await import('/src/data/db/index.ts')).db.syncConflicts.toArray()).find(item => item.entityType === 'notes')?.restoredEntityId,
    )
    expect(recoveredId).toBeTruthy()
    expect(recoveredId).not.toBe(noteId)
    expect(await pageB.evaluate(async (id) =>
      (await (await import('/src/data/db/index.ts')).db.notes.get(id))?.contentMd, recoveredId,
    )).toContain('Second device offline edit')
    expect(await pageB.evaluate(async (id) =>
      (await (await import('/src/data/db/index.ts')).db.notes.get(id))?.contentMd, noteId,
    )).toContain('First device online edit')
    await conflictCard.getByRole('button', { name: 'Open recovered note' }).click()
    await expect(pageB).toHaveURL(new RegExp(`note=${recoveredId}`))
    await expect(pageB.locator('.note-editor .ProseMirror')).toContainText('Second device offline edit')
  } finally {
    await contextA.close().catch(() => {})
    await contextB.close().catch(() => {})
  }
})

test('realtime notifications deliver edits and offline CRDT edits converge across two signed-in browsers', async ({ browser }) => {
  test.setTimeout(180_000)
  const credentials = { email: `crdt-${crypto.randomUUID()}@example.test`, password: 'test-only-password-1234' }
  const cookieA = await authRequest('sign-up/email', { ...credentials, name: 'CRDT Browser Test' })
  const cookieB = await authRequest('sign-in/email', credentials)
  const contexts = await Promise.all([browser.newContext({ serviceWorkers: 'block' }), browser.newContext({ serviceWorkers: 'block' })])
  const syncLog: string[] = []
  try {
    await contexts[0].addCookies([cookieA]); await contexts[1].addCookies([cookieB])
    for (const context of contexts) await context.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
    const a = await contexts[0].newPage(); const b = await contexts[1].newPage()
    for (const [label, page] of [['A', a], ['B', b]] as const) {
      page.on('console', message => { if (message.text().includes('[sync]')) syncLog.push(`${label}: ${message.text()}`) })
      page.on('pageerror', error => syncLog.push(`${label} ERROR: ${error.message}`))
    }
    await a.goto('/note')
    await a.getByRole('button', { name: 'New note' }).first().click()
    const first = a.locator('.note-editor .ProseMirror')
    await first.fill('Shared baseline')
    const id = new URL(a.url()).searchParams.get('note')!
    await expect.poll(() => a.evaluate(async noteId => (await (await import('/src/data/db/index.ts')).db.notes.get(noteId))?.crdtState, id)).toBeTruthy()
    await a.evaluate(async () => (await import('/src/data/sync/rxdb.ts')).runRxdbSyncCycle())
    await b.goto('/workspace/settings')
    await b.evaluate(async () => (await import('/src/data/sync/rxdb.ts')).runRxdbSyncCycle())
    await b.goto(`/note?note=${id}`)
    const second = b.locator('.note-editor .ProseMirror')
    await expect(second).toContainText('Shared baseline')
    await first.press('ControlOrMeta+End'); await first.press('End'); await first.pressSequentially(' realtime')
    // No manual sync: local commit + authenticated invalidation must suffice.
    await expect(second).toContainText('Shared baseline realtime', { timeout: 20_000 })
    await contexts[1].setOffline(true)
    await second.press('ControlOrMeta+End'); await second.press('End'); await second.pressSequentially(' BBBB')
    await expect.poll(() => b.evaluate(async noteId => (await (await import('/src/data/db/index.ts')).db.notes.get(noteId))?.contentMd, id)).toContain('BBBB')
    await first.press('ControlOrMeta+Home'); await first.press('Home'); await first.pressSequentially('AAAA ')
    await expect.poll(() => a.evaluate(async noteId => (await (await import('/src/data/db/index.ts')).db.notes.get(noteId))?.contentMd, id)).toContain('AAAA')
    await a.evaluate(async () => (await import('/src/data/sync/rxdb.ts')).runRxdbSyncCycle())
    await contexts[1].setOffline(false)
    try {
      await expect(first).toContainText('BBBB', { timeout: 30_000 })
      await expect(second).toContainText('AAAA', { timeout: 30_000 })
    } catch (error) {
      for (const [label, page] of [['A', a], ['B', b]] as const) {
        const diagnostic = await page.evaluate(async noteId => {
          const { db } = await import('/src/data/db/index.ts')
          const { isNoteCrdtSnapshot } = await import('/src/data/sync/noteCrdt.ts')
          const note = await db.notes.get(noteId)
          return { note, valid: note ? isNoteCrdtSnapshot(note) : false, pending: await db.pendingSyncChanges.toArray(), conflicts: await db.syncConflicts.toArray(), state: await db.syncState.toArray() }
        }, id)
        await test.info().attach(`sync-${label}.json`, { body: JSON.stringify(diagnostic, null, 2), contentType: 'application/json' })
      }
      throw error
    }
    await expect.poll(async () => first.innerText()).toBe(await second.innerText())
    await b.reload()
    await expect(b.locator('.note-editor .ProseMirror')).toContainText('AAAA')
    await expect(b.locator('.note-editor .ProseMirror')).toContainText('BBBB')
    await expect.poll(() => b.evaluate(async noteId => (await (await import('/src/data/db/index.ts')).db.pendingSyncChanges.toArray()).filter(item => item.entityType === 'notes' && item.entityId === noteId).length, id)).toBe(0)
    await b.screenshot({ path: resolve(process.cwd(), '../../artifacts/sync-upgrade-2026-10-16/two-device-merged.png'), fullPage: true })
    expect(await b.evaluate(async () => (await (await import('/src/data/db/index.ts')).db.syncConflicts.toArray()).filter(item => item.entityType === 'notes').length)).toBe(0)
  } finally {
    await test.info().attach('sync-log.json', { body: JSON.stringify(syncLog, null, 2), contentType: 'application/json' })
    for (const [index, context] of contexts.entries()) {
      const page = context.pages()[0]
      if (page) {
        const state = await page.evaluate(async () => {
          const { db } = await import('/src/data/db/index.ts')
          const { isNoteCrdtSnapshot } = await import('/src/data/sync/noteCrdt.ts')
          const notes = await db.notes.toArray()
          return { notes, valid: notes.map(note => isNoteCrdtSnapshot(note)), pending: await db.pendingSyncChanges.toArray(), conflicts: await db.syncConflicts.toArray(), state: await db.syncState.toArray() }
        }).catch(error => ({ error: String(error) }))
        await test.info().attach(`final-device-${index}.json`, { body: JSON.stringify(state, null, 2), contentType: 'application/json' })
      }
    }
    await Promise.all(contexts.map(context => context.close()))
  }
})

test('Chinese narrow dark conflict recovery works with keyboard and reduced motion', async ({ browser }) => {
  test.setTimeout(60_000)
  const credentials = { email: `sync-mobile-${crypto.randomUUID()}@example.test`, password: 'test-only-password-1234' }
  const cookie = await authRequest('sign-up/email', { ...credentials, name: 'Sync Mobile Test' })
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  })
  try {
    await context.addCookies([cookie])
    await context.addInitScript(() => {
      localStorage.setItem('workbench.ui.language', 'zh')
      localStorage.setItem('focusgo.theme', 'dark')
    })
    const page = await context.newPage()
    await page.goto('/workspace/settings')
    await expect.poll(async () => page.evaluate(async () =>
      (await import('/src/store/auth.ts')).getAuth()?.user?.id ?? null,
    )).not.toBeNull()
    await page.getByRole('button', { name: '全部', exact: true }).press('Enter')
    await page.getByRole('tab', { name: /数据/ }).click()
    await expect(page.getByRole('button', { name: '全部', exact: true })).toHaveAttribute('aria-expanded', 'false')
    const cloud = page.getByRole('switch', { name: '切换云同步' })
    if (await cloud.isChecked()) await cloud.click()
    await expect(cloud).not.toBeChecked()
    const peer = await context.newPage()
    await peer.goto('/workspace/settings?section=data')
    await expect(peer.getByRole('switch', { name: '切换云同步' })).toBeVisible()
    await peer.evaluate(async () => {
      const accountId = (await import('/src/store/auth.ts')).getAuth()!.user!.id
      await (await import('/src/data/sync/conflicts.ts')).recordSyncConflict(
        accountId,
        'notes',
        { id: 'mobile-conflict', title: '窄屏笔记', contentMd: '本机保留的段落', updatedAt: 100 },
        { id: 'mobile-conflict', title: '窄屏笔记', contentMd: '云端当前段落', tags: ['草稿'], deletedAt: 200, updatedAt: 200 },
      )
    })
    // A local write in another tab must appear without reloading or syncing.
    await page.bringToFront()
    await expect(page.getByText('冲突时的云端版本 · 已移入回收站')).toBeVisible()
    const compare = page.getByText('对照两份内容', { exact: true })
    await compare.focus()
    await compare.press('Enter')
    await expect(page.getByTestId('conflict-local-preview')).toContainText('本机保留的段落')
    await expect(page.getByTestId('conflict-remote-preview')).toContainText('云端当前段落')
    await expect(page.getByTestId('conflict-remote-preview')).toContainText('标签 · 草稿')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
    expect(await page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(true)
    await page.screenshot({ path: test.info().outputPath('conflict-390-zh-dark.png'), fullPage: true })
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: '下载两份内容' }).click()
    expect((await download).suggestedFilename()).toMatch(/^focusgo-conflict-.*[.]json$/)
    await page.getByRole('button', { name: '标记已查看' }).click()
    await expect(peer.getByText(/· 已查看$/)).toBeVisible()
    await peer.close()
    const restore = page.getByRole('button', { name: '将本机版本另存为新笔记' })
    await restore.focus()
    await restore.press('Enter')
    const openCopy = page.getByRole('button', { name: '打开恢复的笔记' })
    await expect(openCopy).toBeFocused()
    await openCopy.evaluate(async button => {
      const { db } = await import('/src/data/db/index.ts')
      const item = (await db.syncConflicts.toArray()).find(row => row.entityId === 'mobile-conflict')
      if (!item?.restoredEntityId) throw new Error('Expected a recovered copy')
      // Fail just the Open action, leaving background sync reads untouched.
      button.addEventListener('click', () => {
        const get = IDBObjectStore.prototype.get
        IDBObjectStore.prototype.get = function (key) {
          if (this.name !== 'notes' || key !== item.restoredEntityId) return get.call(this, key)
          IDBObjectStore.prototype.get = get
          throw new DOMException('Temporary read failure', 'UnknownError')
        }
      }, { capture: true, once: true })
    })
    await openCopy.press('Enter')
    await expect(page.getByText('暂时无法读取副本，请再次尝试打开。')).toBeInViewport({ ratio: 1 })
    await expect(openCopy).toBeFocused()
    await expect(restore).toHaveCount(0)
    await page.evaluate(async () => {
      const { db } = await import('/src/data/db/index.ts')
      const item = (await db.syncConflicts.toArray()).find(row => row.entityId === 'mobile-conflict')
      if (!item?.restoredEntityId) throw new Error('Expected a recovered copy')
      await db.notes.update(item.restoredEntityId, { deletedAt: Date.now(), updatedAt: Date.now() })
    })
    const before = page.url()
    await openCopy.click()
    await expect(page.getByText(/暂时无法打开恢复的笔记/).first()).toBeVisible()
    await expect(page).toHaveURL(before)
    await expect(page.getByRole('button', { name: '下载两份内容' })).toBeEnabled()
    await expect(restore).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
    await restore.press('Enter')
    await expect(openCopy).toBeFocused()
    await openCopy.press('Enter')
    await expect(page.locator('.note-editor .ProseMirror')).toContainText('本机保留的段落')
    await page.reload()
    await expect(page.locator('.note-editor .ProseMirror')).toContainText('本机保留的段落')
    const copies = await page.evaluate(async () => {
      const { db } = await import('/src/data/db/index.ts')
      return (await db.notes.toArray()).filter(note => note.contentMd.includes('本机保留的段落'))
        .map(note => ({ id: note.id, trashed: Boolean(note.deletedAt) }))
    })
    expect(copies).toHaveLength(2)
    expect(copies.find(copy => !copy.trashed)?.id).toBe(new URL(page.url()).searchParams.get('note'))
    expect(copies.some(copy => copy.trashed)).toBe(true)
  } finally {
    await context.close().catch(() => {})
  }
})

test('data safety: unsent tasks survive logout/switch/reset attempts, then restore after clearing site data', async ({ browser }) => {
  test.setTimeout(180_000)
  const credentials = { email: `safety-${crypto.randomUUID()}@example.test`, password: 'test-only-password-1234' }
  const cookie = await authRequest('sign-up/email', { ...credentials, name: 'Data Safety Test' })
  const context = await browser.newContext({ acceptDownloads: true, serviceWorkers: 'block' })
  try {
    await context.addCookies([cookie])
    await context.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
    const page = await context.newPage()
    let destructiveRequests = 0
    page.on('request', request => { if (request.url().includes('/sign-out') || (request.method() === 'DELETE' && request.url().endsWith('/user/data'))) destructiveRequests++ })
    console.log('DATA SAFETY: initial page')
    await page.goto('/workspace/settings?section=data')
    await expect(page.getByTestId('sync-safety-status')).toContainText('Cloud confirmed', { timeout: 45000 })
    // Disable automatic scheduling and fail upload, without blocking auth or browser navigation.
    await page.getByRole('switch', { name: 'Toggle cloud sync' }).uncheck()
    console.log('DATA SAFETY: offline')
    await context.setOffline(true)
    console.log('DATA SAFETY: create task')
    const task = await page.evaluate(async () => {
      const { createDexieDatabaseService } = await import('/src/data/services/DexieDatabaseService.ts')
      return createDexieDatabaseService().tasks.add({ title: 'Inspect Bestbuy image quality – recovery sentinel', description: 'Compare full-size originals and listing thumbnails', status: 'todo', priority: null, dueDate: '2026-10-21', tags: ['image-quality'], subtasks: [{ id: 'sentinel-step', title: 'Check the original image', done: false }] })
    })
    await expect(page.getByTestId('sync-safety-status')).toContainText(/Saved on device.*pending/)
    await page.screenshot({ path: resolve(process.cwd(), '../../artifacts/sync-safety-2026-10-20/offline-pending-status.png'), fullPage: true })
    console.log('DATA SAFETY: attempt logout')
    await page.locator('.sidebar-user-panel').click()
    const account = page.getByRole('dialog')
    await account.getByRole('button', { name: 'Sign out', exact: true }).click()
    await expect(page.getByTestId('data-safety-notice')).toBeVisible()
    expect(await page.evaluate(async id => (await (await import('/src/data/db/index.ts')).db.tasks.get(id))?.title, task.id)).toBe(task.title)
    await account.getByRole('button', { name: 'Switch Account', exact: true }).click()
    await expect(page.getByTestId('data-safety-notice')).toBeVisible()
    expect((await context.cookies()).some(c => c.name === cookie.name && c.value === cookie.value)).toBe(true)
    console.log('DATA SAFETY: export')
    await page.screenshot({ path: resolve(process.cwd(), '../../artifacts/sync-safety-2026-10-20/unsent-task-protected.png'), fullPage: true })
    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Export device backup', exact: true }).click()
    const backup = await downloadPromise
    expect((await readFile((await backup.path())!)).length).toBeGreaterThan(100)
    // Inspect the exported ZIP manifest: the sentinel and its durable upload record are both present.
    const JSZip = (await import('jszip')).default
    const zip = await JSZip.loadAsync(await readFile((await backup.path())!))
    const manifest = JSON.parse(await zip.file('manifest.json')!.async('string'))
    expect(manifest.db.tables.tasks.find((row: { id: string }) => row.id === task.id)?.title).toBe(task.title)
    expect(manifest.db.tables.pending_sync_changes.some((row: { entityId: string }) => row.entityId === task.id)).toBe(true)
    console.log('DATA SAFETY: reset guard')
    await page.keyboard.press('Escape')
    const desktop = page.viewportSize()!
    await page.setViewportSize({ width: 320, height: 568 })
    const reset = page.getByRole('button', { name: 'Reset App' })
    const dialog = page.getByRole('alertdialog')
    await reset.click()
    await expect(dialog).toContainText('cloud')
    await expect(dialog).toContainText('attachments')
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(reset).toBeFocused()
    await reset.click()
    await dialog.getByRole('button', { name: 'Confirm reset', exact: true }).click()
    const notice = page.getByTestId('data-safety-notice')
    const exportCopy = notice.getByRole('button', { name: 'Export device backup' })
    await expect(exportCopy).toBeFocused()
    await expect(exportCopy).toBeInViewport({ ratio: 0.98 })
    await notice.getByRole('button', { name: 'Keep data & return' }).click()
    await expect(reset).toBeFocused()
    await page.setViewportSize(desktop)
    expect(await page.evaluate(async id => !!await (await import('/src/data/db/index.ts')).db.tasks.get(id), task.id)).toBe(true)
    expect(destructiveRequests).toBe(0)
    console.log('DATA SAFETY: reconnect')
    await context.setOffline(false)
    await page.getByRole('switch', { name: 'Toggle cloud sync' }).check()
    await expect(page.getByTestId('sync-safety-status')).toContainText('Cloud confirmed', { timeout: 45000 })
    // Actual browser site-data removal in an isolated test context. No production user data is touched.
    console.log('DATA SAFETY: clear site data')
    const cdp = await context.newCDPSession(page)
    await page.goto('about:blank')
    await cdp.send('Storage.clearDataForOrigin', { origin: 'http://127.0.0.1:5178', storageTypes: 'all' })
    await context.clearCookies()
    await expect.poll(async () => cdp.send('Storage.getUsageAndQuota', { origin: 'http://127.0.0.1:5178' }).then(r => r.usage)).toBe(0)
    const newCookie = await authRequest('sign-in/email', credentials)
    await context.addCookies([newCookie])
    console.log('DATA SAFETY: restore')
    await page.goto('/tasks')
    // Restoration is asynchronous. Verify persisted recovery before opening a
    // deep link, which the board discards if its first local load is empty.
    await expect.poll(async () => page.evaluate(async id =>
      (await (await import('/src/data/db/index.ts')).db.tasks.get(id))?.title, task.id,
    ), { timeout: 45000 }).toBe(task.title)
    console.log('DATA SAFETY: persisted task restored')
    await page.goto(`/tasks?task=${task.id}`)
    await expect(page.locator('.task-detail-title-input')).toHaveValue(task.title, { timeout: 45000 })
    const safetyBounds = await page.getByTestId('sync-status-trigger').boundingBox()
    const sidebarBounds = await page.locator('aside.focus-sidebar').boundingBox()
    const headingBounds = await page.locator('.tasks-workspace-header').boundingBox()
    expect(safetyBounds!.height).toBeLessThan(50)
    expect(safetyBounds!.x + safetyBounds!.width).toBeLessThanOrEqual(sidebarBounds!.x + sidebarBounds!.width)
    // The task drawer traps keyboard focus until dismissed.
    await page.keyboard.press('Escape')
    await page.getByTestId('sync-status-trigger').focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('.sidebar-sync__popover')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Sync & backup' })).toBeVisible()
    await page.screenshot({ animations: 'disabled', path: 'artifacts/sidebar-sync-status/details.png' })
    await page.keyboard.press('Escape')
    await expect(page.locator('.sidebar-sync__popover')).not.toBeVisible()
    await expect(page.getByTestId('sync-status-trigger')).toBeFocused()
    await page.screenshot({ animations: 'disabled', path: 'artifacts/sidebar-sync-status/sidebar.png' })
    await page.locator('.focus-sidebar__toggle').click()
    await page.getByTestId('sync-status-trigger').click()
    await expect(page.locator('.sidebar-sync__popover')).toBeVisible()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    expect(await page.locator('.sidebar-sync__popover').evaluate(el => getComputedStyle(el).animationName)).toBe('none')
    await page.screenshot({ animations: 'disabled', path: 'artifacts/sidebar-sync-status/collapsed.png' })
    await page.keyboard.press('Escape')
    await page.locator('.sidebar-theme-toggle').click()
    await page.getByTestId('sync-status-trigger').click()
    await expect(page.locator('.sidebar-sync__popover')).toBeVisible()
    await page.screenshot({ animations: 'disabled', path: 'artifacts/sidebar-sync-status/dark.png' })
    await page.keyboard.press('Escape')
    expect(headingBounds!.y + headingBounds!.height).toBeLessThan(page.viewportSize()!.height)
    const restored = await page.evaluate(async id => (await (await import('/src/data/db/index.ts')).db.tasks.get(id)), task.id)
    expect(restored?.id).toBe(task.id)
    expect(restored?.title).toBe(task.title)
    expect(restored).toMatchObject({ description: task.description, dueDate: task.dueDate, tags: task.tags, subtasks: task.subtasks, status: task.status, createdAt: task.createdAt })
    await page.goto(`/tasks?task=${task.id}`)
    await expect(page.locator('.task-detail-title-input')).toHaveValue(task.title)
    await page.screenshot({ path: resolve(process.cwd(), '../../artifacts/sync-safety-2026-10-20/cleared-site-restored-task.png'), fullPage: true })
    const previewCookie = await authRequest('sign-up/email', { email: `sidebar-${crypto.randomUUID()}@example.test`, password: 'test-only-password-1234', name: 'Dylan' })
    const preview = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } })
    try {
      await preview.addCookies([previewCookie])
      await preview.addInitScript(() => localStorage.setItem('workbench.ui.language', 'zh'))
      const previewPage = await preview.newPage()
      await previewPage.goto('/tasks')
      await expect(previewPage.getByTestId('sync-safety-status')).toContainText('云端已确认', { timeout: 45000 })
      await previewPage.getByTestId('sync-status-trigger').click()
      await expect(previewPage.locator('.sidebar-sync__popover')).toBeVisible()
      await previewPage.screenshot({ animations: 'disabled', path: 'artifacts/sidebar-sync-status/preview-zh.png', clip: { x: 0, y: 0, width: 600, height: 350 } })
      await previewPage.setViewportSize({ width: 390, height: 844 })
      // The desktop anchor moves into a closed navigation drawer. Dismiss
      // its old portal, then exercise the actual mobile navigation path.
      await expect(previewPage.locator('.sidebar-sync__popover')).toBeHidden()
      await previewPage.getByRole('button', { name: '打开导航', exact: true }).click()
      await expect(previewPage.locator('#workspace-navigation')).toBeVisible()
      await previewPage.getByTestId('sync-status-trigger').click()
      await expect(previewPage.locator('.sidebar-sync__popover')).toBeVisible()
      await expect.poll(async () => {
        const bounds = await previewPage.locator('.sidebar-sync__popover').boundingBox()
        return !!bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390
      }).toBe(true)
      await previewPage.screenshot({ animations: 'disabled', path: 'artifacts/sidebar-sync-status/mobile.png' })
    } finally { await preview.close() }
  } finally { await context.close() }
})


test('data safety: interrupted reset preserves local content and rebuilds the wiped cloud', async ({ browser }) => {
  test.setTimeout(120_000)
  const cookie = await authRequest('sign-up/email', { email: `reset-safety-${crypto.randomUUID()}@example.test`, password: 'test-only-password-1234', name: 'Reset Safety Test' })
  const context = await browser.newContext({ serviceWorkers: 'block' })
  try {
    await context.addCookies([cookie])
    await context.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
    const page = await context.newPage()
    await page.goto('/workspace/settings?section=data')
    await expect(page.getByTestId('sync-safety-status')).toContainText('Cloud confirmed', { timeout: 45000 })
    const task = await page.evaluate(async () => {
      const { createDexieDatabaseService } = await import('/src/data/services/DexieDatabaseService.ts')
      return createDexieDatabaseService().tasks.add({ title: 'Inspect Bestbuy image quality – recovery sentinel', status: 'todo', priority: null, tags: [], subtasks: [] })
    })
    await expect.poll(async () => page.evaluate(async id =>
      (await (await import('/src/data/sync/client.ts')).syncApi.rxdbPull({ entityType: 'tasks', checkpoint: null, limit: 100 })).documents.some(row => row.id === id), task.id,
    )).toBe(true)
    // A committed server wipe with a bad response must retain local content,
    // invalidate confirmation, and rebuild server data when sync is re-enabled.
    await expect(page.getByTestId('sync-safety-status')).toContainText('Cloud confirmed', { timeout: 45000 })
    await page.getByRole('switch', { name: 'Toggle cloud sync' }).uncheck()
    await page.getByRole('button', { name: 'Reset App' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Confirm reset', exact: true }).click()
    await expect(page.getByTestId('data-safety-notice')).toContainText('Cloud data may have been deleted')
    expect(await page.evaluate(async () => (await (await import('/src/data/db/index.ts')).db.syncState.get('cloud-sync'))?.lastCloudConfirmedAt)).toBeNull()
    expect(await page.evaluate(async id => (await (await import('/src/data/db/index.ts')).db.tasks.get(id))?.title, task.id)).toBe(task.title)
    expect(await page.evaluate(async () => (await (await import('/src/data/sync/client.ts')).syncApi.rxdbPull({ entityType: 'tasks', checkpoint: null, limit: 100 })).documents.length)).toBe(0)
    await page.getByRole('switch', { name: 'Toggle cloud sync' }).check()
    await expect(page.getByTestId('sync-safety-status')).toContainText('Cloud confirmed', { timeout: 45000 })
    expect(await page.evaluate(async () => (await (await import('/src/data/sync/client.ts')).syncApi.rxdbPull({ entityType: 'tasks', checkpoint: null, limit: 100 })).documents.some(row => row.title === 'Inspect Bestbuy image quality – recovery sentinel'))).toBe(true)

  } finally { await context.close() }
})

test('data safety: image upload placeholders survive opening, editing and reloading a synced note', async ({ page }) => {
  const cookie = await authRequest('sign-up/email', { email: `image-schema-${crypto.randomUUID()}@example.test`, password: 'test-only-password-1234', name: 'Image Schema Test' })
  await page.context().addCookies([cookie])
  await page.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/note')
  const noteId = await page.evaluate(async () => {
    const { notesRepo } = await import('/src/data/repositories/notesRepo.ts')
    const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8l8AAAAASUVORK5CYII='
    const note = await notesRepo.create({
      title: 'Image upload schema regression', collection: 'all-notes', tags: [],
      contentMd: '# Image upload schema regression\n\nBefore the upload\n\nAfter the upload',
      contentJson: { type: 'doc', content: [
        { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Image upload schema regression' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Before the upload' }] },
        { type: 'imageUpload', attrs: { accept: 'image/*', limit: 3, maxSize: 10485760 } },
        { type: 'image', attrs: { src: image, alt: 'Existing attachment' } },
        { type: 'paragraph', content: [{ type: 'text', text: 'After the upload' }] },
      ] },
    })
    return note.id
  })
  await page.goto(`/note?note=${noteId}`)
  const editor = page.locator('.note-editor .ProseMirror')
  await expect(editor).toContainText('Before the upload')
  await expect(editor).toContainText('After the upload')
  await expect(editor.locator('.tiptap-image-upload')).toBeVisible()
  await expect(editor.locator('img[alt="Existing attachment"]')).toBeVisible()
  await editor.locator('p').last().click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type(' - continued after opening')
  await expect.poll(async () => page.evaluate(async id => {
    const { db } = await import('/src/data/db/index.ts')
    const note = await db.notes.get(id)
    return { saved: note?.contentMd.includes('continued after opening'), crdt: !!note?.crdtState }
  }, noteId)).toEqual({ saved: true, crdt: true })
  await page.reload()
  await expect(editor).toContainText('After the upload - continued after opening')
  await expect(editor.locator('.tiptap-image-upload')).toBeVisible()
  await expect(editor.locator('img[alt="Existing attachment"]')).toBeVisible()
  expect(await editor.locator('img[alt="Existing attachment"]').evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true)
  expect(await page.evaluate(async id => {
    const { db } = await import('/src/data/db/index.ts')
    return (await db.notes.get(id))?.title
  }, noteId)).toBe('Image upload schema regression')
  expect(await page.evaluate(async id => {
    const { db } = await import('/src/data/db/index.ts')
    return (await db.notes.get(id))?.contentJson?.content
  }, noteId)).toEqual(expect.arrayContaining([
    expect.objectContaining({ type: 'imageUpload', attrs: { accept: 'image/*', limit: 3, maxSize: 10485760 } }),
    expect.objectContaining({ type: 'image', attrs: expect.objectContaining({ alt: 'Existing attachment' }) }),
  ]))
  expect(errors).toEqual([])
  await page.screenshot({ path: '../../artifacts/note-image-upload-2026-10-20/reopened-note.png', fullPage: true })
})

test('data safety: CRM customers, deals and follow-up tasks sync between two signed-in browsers', async ({ browser }) => {
  test.setTimeout(120_000)
  const credentials = { email: `crm-${crypto.randomUUID()}@example.test`, password: 'test-only-password-1234' }
  const cookieA = await authRequest('sign-up/email', { ...credentials, name: 'CRM Sync Test' })
  const cookieB = await authRequest('sign-in/email', credentials)
  const contextA = await browser.newContext({ serviceWorkers: 'block' })
  const contextB = await browser.newContext({ serviceWorkers: 'block' })
  try {
    await contextA.addCookies([cookieA])
    await contextB.addCookies([cookieB])
    for (const context of [contextA, contextB]) {
      await context.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
    }
    const pageA = await contextA.newPage()
    const pageB = await contextB.newPage()
    await pageA.goto('/labs')
    await pageA.locator('.labs-card').filter({ hasText: 'Customer workspace' }).getByRole('button', { name: 'Install', exact: true }).click()
    await pageA.locator('.labs-row').filter({ hasText: 'Customer workspace' }).getByRole('link', { name: 'Open', exact: true }).click()
    await pageA.getByRole('button', { name: 'New customer', exact: true }).click()
    await pageA.getByLabel('Company name *').fill('CRM sync example')
    await pageA.getByRole('button', { name: 'Save customer', exact: true }).click()
    await expect(pageA.getByRole('heading', { name: 'CRM sync example', exact: true })).toBeVisible()
    const customerUrl = new URL(pageA.url()).pathname + new URL(pageA.url()).search
    await pageA.getByLabel('Conversation notes', { exact: true }).fill('Discussed annual supply')
    await pageA.getByLabel('Next follow-up', { exact: true }).fill('Send proposal')
    await pageA.getByLabel('Follow-up date *').fill('2027-01-12')
    await pageA.getByRole('button', { name: 'Log & schedule', exact: true }).click()
    await expect(pageA.locator('.crm-task-row')).toContainText('Send proposal')
    await pageA.getByRole('button', { name: 'Add opportunity', exact: true }).click()
    await pageA.getByLabel('Name *', { exact: true }).fill('Annual supply')
    await pageA.getByLabel('Amount', { exact: true }).fill('250')
    await pageA.getByRole('button', { name: 'Save opportunity', exact: true }).click()
    await expect(pageA.locator('.crm-deal-row')).toContainText('Annual supply')
    await pageA.evaluate(async () => (await import('/src/data/sync/rxdb.ts')).runRxdbSyncCycle())

    await pageB.goto('/labs')
    // The first navigation can still be restoring the session cookie.
    // Never race that account transition with an explicit sync cycle.
    await expect(pageB.getByTestId('sync-safety-status')).toContainText('Cloud confirmed', { timeout: 45000 })
    await pageB.evaluate(async () => (await import('/src/data/sync/rxdb.ts')).runRxdbSyncCycle())
    await pageB.goto(customerUrl)
    await expect(pageB.getByRole('heading', { name: 'CRM sync example', exact: true })).toBeVisible()
    await expect(pageB.locator('.crm-task-row')).toContainText('Send proposal')
    await expect(pageB.locator('.crm-deal-row')).toContainText('Annual supply')
    await expect(pageB.locator('.crm-history')).toContainText('Discussed annual supply')
    const listTop = await pageB.locator('.crm-list-pane').evaluate(element => element.scrollTop)
    await pageB.locator('.crm-detail').hover()
    await pageB.mouse.wheel(0, 600)
    await expect.poll(() => pageB.locator('.crm-detail').evaluate(element => element.scrollTop)).toBeGreaterThan(0)
    expect(await pageB.locator('.crm-list-pane').evaluate(element => element.scrollTop)).toBe(listTop)
    expect(await pageB.locator('.focus-shell__route-layer').evaluate(element => element.scrollTop)).toBe(0)
    await pageB.getByRole('button', { name: 'Complete follow-up CRM sync example · Send proposal', exact: true }).click()
    await expect(pageB.locator('.crm-task-row')).toHaveCount(0)
    await pageB.evaluate(async () => (await import('/src/data/sync/rxdb.ts')).runRxdbSyncCycle())
    await pageA.evaluate(async () => (await import('/src/data/sync/rxdb.ts')).runRxdbSyncCycle())
    await expect(pageA.locator('.crm-task-row')).toHaveCount(0)
  } finally {
    await contextA.close()
    await contextB.close()
  }
})

test('data safety: expired session pauses once and same-account sign-in uploads preserved edits', async ({ browser }) => {
  test.setTimeout(150_000)
  const credentials = { email: `expiry-${crypto.randomUUID()}@example.test`, password: 'test-only-password-1234' }
  const cookie = await authRequest('sign-up/email', { ...credentials, name: 'Session Recovery Test' })
  const context = await browser.newContext({ serviceWorkers: 'block' })
  try {
    await context.addCookies([cookie])
    await context.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
    const page = await context.newPage()
    await page.goto('/workspace/settings?section=data')
    await expect(page.getByTestId('sync-safety-status')).toContainText('Cloud confirmed', { timeout: 45000 })
    await page.getByRole('switch', { name: 'Toggle cloud sync' }).uncheck()
    const task = await page.evaluate(async () => {
      const { createDexieDatabaseService } = await import('/src/data/services/DexieDatabaseService.ts')
      return createDexieDatabaseService().tasks.add({ title: 'Preserve this edit across session expiry', description: 'Not uploaded yet', status: 'todo', priority: null, tags: [], subtasks: [] })
    })
    // Revoke the isolated server session without invoking client logout or data clearing.
    await page.evaluate(async () => { await (await import('/src/config/authClient.ts')).authClient.signOut() })
    let syncRequests = 0
    page.on('request', request => { if (request.url().includes('/sync/rxdb/')) syncRequests++ })
    await page.getByRole('switch', { name: 'Toggle cloud sync' }).check()
    await expect(page.getByRole('button', { name: 'Sign in again', exact: true })).toBeVisible({ timeout: 45000 })
    await expect(page.getByText('Your session has expired. Sync is paused and local changes are preserved. Sign in to the same account to resume.', { exact: true })).toBeVisible()
    expect(await page.evaluate(async id => (await (await import('/src/data/db/index.ts')).db.tasks.get(id))?.title, task.id)).toBe(task.title)
    await expect.poll(() => page.evaluate(async () => (await import('/src/data/db/index.ts')).db.pendingSyncChanges.count())).toBeGreaterThan(0)
    await page.getByTestId('sync-status-trigger').click()
    const status = page.locator('.sidebar-sync__popover')
    await expect(status).toContainText('Sign in to the same account')
    await expect(status).toContainText('pending')
    await expect(status).not.toContainText('automatic retry', { ignoreCase: true })
    await expect(status.getByRole('button', { name: 'Retry upload' })).toHaveCount(0)
    await page.keyboard.press('Escape')
    const stoppedAt = syncRequests
    await page.evaluate(() => { window.dispatchEvent(new Event('online')); window.dispatchEvent(new Event('focus')) })
    await page.waitForTimeout(1500)
    expect(syncRequests).toBe(stoppedAt)
    await page.getByTestId('sync-status-trigger').click()
    await status.getByRole('button', { name: 'Sign in again' }).press('Enter')
    const login = page.locator('.login-modal')
    await login.locator('input[autocomplete="username"]').fill(credentials.email)
    await login.locator('input[autocomplete="current-password"]').fill(credentials.password)
    await login.locator('button[type="submit"]').click()
    await expect(login).not.toBeVisible()
    await expect(page.getByTestId('sync-safety-status')).toContainText('Cloud confirmed', { timeout: 45000 })
    expect(await page.evaluate(async id => (await (await import('/src/data/db/index.ts')).db.tasks.get(id))?.title, task.id)).toBe(task.title)
    const cloudHasTask = await page.evaluate(async id => {
      const { syncApi } = await import('/src/data/sync/client.ts')
      const result = await syncApi.rxdbPull({ entityType: 'tasks', checkpoint: null, limit: 100 })
      return result.documents.some(row => row.id === id)
    }, task.id)
    expect(cloudHasTask).toBe(true)
  } finally { await context.close() }
})

test('data safety: large notes cross a 1 MiB proxy limit and preserve pending content on interruption', async ({ browser }) => {
  test.setTimeout(150_000)
  const cookie = await authRequest('sign-up/email', { email: `large-${crypto.randomUUID()}@example.test`, password: 'test-only-password-1234', name: 'Large Note Test' })
  const context = await browser.newContext({ serviceWorkers: 'block' })
  try {
    await context.addCookies([cookie])
    await context.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
    const page = await context.newPage()
    await page.goto('/workspace/settings?section=data')
    await expect(page.getByTestId('sync-safety-status')).toContainText('Cloud confirmed', { timeout: 45000 })
    await page.getByRole('switch', { name: 'Toggle cloud sync' }).uncheck()
    const noteId = await page.evaluate(async () => {
      const { notesRepo } = await import('/src/data/repositories/notesRepo.ts')
      // Incompressible content reproduces an image-heavy note's wire size.
      const parts: string[] = []
      for (let part = 0; part < 20; part++) {
        const bytes = crypto.getRandomValues(new Uint8Array(65536))
        let binary = ''; for (const byte of bytes) binary += String.fromCharCode(byte)
        parts.push(btoa(binary))
      }
      const contentMd = parts.join('')
      const note = await notesRepo.create({ title: 'Large sync regression', collection: 'all-notes', tags: [], contentMd, contentJson: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: contentMd }] }] } })
      return note.id
    })
    let interrupt = true
    const sizes: number[] = []
    await page.route('**/sync/**', async route => {
      const request = route.request()
      if (request.method() !== 'POST') return route.continue()
      const size = request.postDataBuffer()?.byteLength ?? 0
      sizes.push(size)
      if (size > 1024 * 1024) return route.fulfill({ status: 413, contentType: 'text/html', body: '<h1>Request Entity Too Large</h1>' })
      if (interrupt && request.url().endsWith('/blobs/chunk') && JSON.parse(request.postData() ?? '{}').offset >= 262144) return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
      await route.continue()
    })
    await expect(page.evaluate(async () => (await import('/src/data/sync/rxdb.ts')).runRxdbSyncCycle())).rejects.toThrow()
    const pending = await page.evaluate(async id => {
      const { db } = await import('/src/data/db/index.ts')
      return { length: (await db.notes.get(id))?.contentMd.length, pending: (await db.pendingSyncChanges.toArray()).some(change => change.entityId === id) }
    }, noteId)
    expect(pending.length).toBeGreaterThan(1024 * 1024)
    expect(pending.pending).toBe(true)
    interrupt = false
    await page.evaluate(async () => (await import('/src/data/sync/rxdb.ts')).runRxdbSyncCycle())
    expect(await page.evaluate(async id => {
      const { db } = await import('/src/data/db/index.ts')
      const { syncApi } = await import('/src/data/sync/client.ts')
      const { decodeSyncPayload, createBlobMap } = await import('/src/data/sync/content.ts')
      const result = await syncApi.rxdbPull({ entityType: 'notes', checkpoint: null, limit: 100 })
      const remote = result.documents.find(doc => doc.id === id)
      const restored = await decodeSyncPayload('notes', remote!, createBlobMap(result.blobs))
      return { same: restored.contentMd === (await db.notes.get(id))?.contentMd, pending: (await db.pendingSyncChanges.toArray()).some(change => change.entityId === id) }
    }, noteId)).toEqual({ same: true, pending: false })
    expect(Math.max(...sizes)).toBeLessThan(1024 * 1024)
  } finally { await context.close() }
})

test('data safety: a failed push retains the latest edit and retry delivers it once', async ({ browser }) => {
  test.setTimeout(120_000)
  const credentials = { email: `retry-${crypto.randomUUID()}@example.test`, password: 'test-only-password-1234' }
  const cookie = await authRequest('sign-up/email', { ...credentials, name: 'Retry Test' })
  const context = await browser.newContext({ serviceWorkers: 'block' })
  try {
    await context.addCookies([cookie])
    await context.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
    const page = await context.newPage()
    await page.goto('/tasks')
    const status = page.getByTestId('sync-safety-status')
    await expect(status).toContainText('Cloud confirmed', { timeout: 45000 })
    const confirmed = () => page.evaluate(async () =>
      (await (await import('/src/data/db/index.ts')).db.syncState.get('cloud-sync'))?.lastCloudConfirmedAt)
    let rejected = 0
    let offline = true
    await page.route('**/sync/rxdb/push', route => {
      if (offline && route.request().method() === 'POST' && route.request().postDataJSON().entityType === 'tasks') {
        rejected++
        return route.fulfill({ status: 503, json: { message: 'Temporary failure' } })
      }
      return route.continue()
    })
    const task = await page.evaluate(async () => {
      const { createDexieDatabaseService } = await import('/src/data/services/DexieDatabaseService.ts')
      return createDexieDatabaseService().tasks.add({ title: 'First edit', description: '', status: 'todo', priority: null, tags: [], subtasks: [] })
    })
    await expect.poll(() => rejected, { timeout: 30000 }).toBeGreaterThan(0)
    await expect(status).toContainText('Sync failed')
    const previous = await confirmed()
    await page.evaluate(async task => {
      const { createDexieDatabaseService } = await import('/src/data/services/DexieDatabaseService.ts')
      await createDexieDatabaseService().tasks.update({ ...task, title: 'Last edit' })
    }, task)
    await expect(status).toContainText('pending')
    await page.getByTestId('sync-status-trigger').click()
    await expect(page.locator('.sidebar-sync__popover')).toContainText('Saved on device')
    expect(await confirmed()).toBe(previous)
    const retried = page.waitForRequest(request => request.url().endsWith('/sync/rxdb/push')
      && request.method() === 'POST' && request.postDataJSON().entityType === 'tasks', { timeout: 10000 })
    offline = false
    await Promise.all([retried, page.getByRole('button', { name: 'Retry upload' }).click()])
    await expect(status).toContainText('Cloud confirmed', { timeout: 45000 })
    expect(await confirmed()).toBeGreaterThan(previous!)
    const result = await page.evaluate(async id => {
      const { db } = await import('/src/data/db/index.ts')
      const { syncApi } = await import('/src/data/sync/client.ts')
      const remote = await syncApi.rxdbPull({ entityType: 'tasks', checkpoint: null, limit: 100 })
      return {
        cloud: remote.documents.filter(row => row.id === id).map(row => row.title),
        local: (await db.tasks.get(id))?.title,
        pending: await db.pendingSyncChanges.count(),
      }
    }, task.id)
    expect(result).toEqual({ cloud: ['Last edit'], local: 'Last edit', pending: 0 })
  } finally { await context.close() }
})

test('settings: sync failure details stay private and keyboard retry waits for local saves', async ({ browser }) => {
  test.setTimeout(120_000)
  const email = `sync-feedback-${crypto.randomUUID()}@example.test`
  const cookie = await authRequest('sign-up/email', { email, password: 'test-only-password-1234', name: 'Sync Test' })
  const context = await browser.newContext({ serviceWorkers: 'block' })
  try {
    await context.addCookies([cookie])
    await context.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
    const page = await context.newPage()
    await page.goto('/workspace/settings?section=data')
    const status = page.getByTestId('sync-safety-status')
    const sync = page.getByRole('button', { name: 'Sync now', exact: true })
    const confirmed = () => page.evaluate(async () =>
      (await (await import('/src/data/db/index.ts')).db.syncState.get('cloud-sync'))?.lastCloudConfirmedAt)
    await expect(status).toContainText('Cloud confirmed', { timeout: 45000 })
    const previous = await confirmed()
    let failing = true
    await page.route('**/sync/rxdb/pull', route => failing && route.request().method() === 'POST'
      ? route.fulfill({ status: 503, json: { error: 'private-marker; notes: Sync request failed: 413' } })
      : route.continue())
    await sync.click()
    const details = page.locator('.settings-sync-issue')
    await expect(details.locator('summary')).toBeVisible({ timeout: 30000 })
    await page.setViewportSize({ width: 320, height: 568 })
    await details.locator('summary').press('Enter')
    await expect(details.locator('p')).toBeInViewport({ ratio: 0.98 })
    await expect(details.locator('summary')).toBeFocused()
    await page.setViewportSize({ width: 1280, height: 720 })
    await expect(details).toContainText('HTTP 503')
    expect((await details.textContent())?.match(/503/g)).toHaveLength(1)
    await expect(page.locator('body')).not.toContainText(/private-marker|HTTP 413|Sync request failed/)
    expect(await confirmed()).toBe(previous)

    await page.evaluate(() => {
      window.addEventListener('focusgo:prepare-update', event => {
        const { detail } = event as CustomEvent<{ waitUntil: (promise: Promise<unknown>) => void }>
        detail.waitUntil(new Promise(resolve => window.addEventListener('release-fixture', resolve, { once: true })))
      }, { once: true })
    })
    failing = false
    await sync.press('Enter')
    await expect(sync).toHaveAttribute('aria-busy', 'true')
    await expect(sync).toBeDisabled()
    await expect(sync).toBeFocused()
    await page.keyboard.press('Space')
    expect(await confirmed()).toBe(previous)
    await page.evaluate(() => window.dispatchEvent(new Event('release-fixture')))
    await expect(status).toContainText('Cloud confirmed', { timeout: 45000 })
    await expect(sync).toBeEnabled()
    await expect(sync).toBeFocused()
    await expect(details).toHaveCount(0)
    expect(await confirmed()).toBeGreaterThan(previous!)
  } finally { await context.close() }
})

test('data safety: a rate limit survives reload and a second tab retries the newest edit once', async ({ browser }) => {
  test.setTimeout(120_000)
  const email = `limit-${crypto.randomUUID()}@example.test`
  const cookie = await authRequest('sign-up/email', { email, password: 'test-only-password-1234', name: 'Limited Test' })
  const context = await browser.newContext({ serviceWorkers: 'block' })
  try {
    await context.addCookies([cookie])
    await context.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
    const page = await context.newPage()
    await page.goto('/tasks')
    const status = page.getByTestId('sync-safety-status')
    await expect(status).toContainText('Cloud confirmed', { timeout: 45000 })
    const settings = await context.newPage()
    await settings.goto('/workspace/settings?section=data')
    const sync = settings.getByRole('button', { name: 'Sync now', exact: true })
    await expect(sync).toBeEnabled({ timeout: 30000 })
    const pushes: string[] = []
    let until = 0
    let resumedAt = 0
    const early: string[] = []
    await context.route('**/sync/rxdb/*', route => {
      const request = route.request()
      if (request.method() !== 'POST') return route.continue()
      const body = request.postDataJSON()
      if (until && Date.now() < until && Date.now() > until - 9500) early.push(body.entityType)
      if (request.url().endsWith('/push') && body.entityType === 'tasks') {
        pushes.push(body.rows[0].newDocumentState.title)
        if (until) resumedAt = Date.now()
        if (!until) {
          until = Date.now() + 10_000
          return route.fulfill({ status: 429, json: { error: 'sync_rate_limited', retryAfterSeconds: 10 } })
        }
      }
      return route.continue()
    })
    const task = await page.evaluate(async () => {
      const { createDexieDatabaseService } = await import('/src/data/services/DexieDatabaseService.ts')
      return createDexieDatabaseService().tasks.add({ title: 'Initial', description: '', status: 'todo', priority: null, tags: [], subtasks: [] })
    })
    await expect(status).toContainText('retry automatically at', { timeout: 20000 })
    await expect(sync).toBeDisabled()
    await expect(settings.getByText(/Too many requests.*retry automatically/).filter({ visible: true }).last()).toBeVisible()
    const saved = await page.evaluate(async task => {
      const { createDexieDatabaseService } = await import('/src/data/services/DexieDatabaseService.ts')
      await createDexieDatabaseService().tasks.update({ ...task, title: 'Revised' })
      window.dispatchEvent(new Event('online'))
      return (await (await import('/src/data/db/index.ts')).db.syncState.get('cloud-sync'))?.lastCloudConfirmedAt
    }, task)
    await page.reload()
    await expect(status).toContainText('pending')
    await expect(status).toContainText('retry automatically at')
    expect(await page.evaluate(async () =>
      (await (await import('/src/data/db/index.ts')).db.syncState.get('cloud-sync'))?.lastCloudConfirmedAt)).toBe(saved)
    await page.close()
    await expect(settings.getByTestId('sync-safety-status')).toContainText('Cloud confirmed', { timeout: 30000 })
    await expect(sync).toBeEnabled()
    expect(early).toEqual([])
    expect(pushes).toEqual(['Initial', 'Revised'])
    expect(resumedAt).toBeGreaterThanOrEqual(until)
    expect(resumedAt - until).toBeLessThan(5000)
    const result = await settings.evaluate(async id => {
      const { db } = await import('/src/data/db/index.ts')
      const { syncApi } = await import('/src/data/sync/client.ts')
      const remote = await syncApi.rxdbPull({ entityType: 'tasks', checkpoint: null, limit: 100 })
      return {
        cloud: remote.documents.filter(row => row.id === id).map(row => row.title),
        pending: await db.pendingSyncChanges.count(),
        limit: (await db.syncState.get('cloud-sync'))?.rateLimit,
      }
    }, task.id)
    expect(result).toEqual({ cloud: ['Revised'], pending: 0, limit: null })
  } finally { await context.close() }
})

test('data safety: trash and restore reach a second browser as reversible changes', async ({ browser }) => {
  test.setTimeout(120_000)
  const credentials = { email: `trash-${crypto.randomUUID()}@example.test`, password: 'test-only-password-1234' }
  const cookieA = await authRequest('sign-up/email', { ...credentials, name: 'Trash Sync Test' })
  const cookieB = await authRequest('sign-in/email', credentials)
  const first = await browser.newContext({ serviceWorkers: 'block' })
  const second = await browser.newContext({ serviceWorkers: 'block' })
  try {
    await first.addCookies([cookieA])
    await second.addCookies([cookieB])
    const [a, b] = await Promise.all([first.newPage(), second.newPage()])
    for (const page of [a, b]) {
      await page.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
      await page.goto('/tasks')
      await expect(page.getByTestId('sync-safety-status')).toContainText('Cloud confirmed', { timeout: 45000 })
    }
    const ids = await a.evaluate(async () => {
      const { createDexieDatabaseService } = await import('/src/data/services/DexieDatabaseService.ts')
      const { notes, diary } = createDexieDatabaseService()
      const note = await notes.create()
      await notes.update(note.id, { title: 'Keep this note' })
      const entry = await diary.add({ dateKey: '2026-12-21', entryAt: Date.now(), contentMd: 'Keep this entry', tags: [] })
      return { note: note.id, entry: entry.id }
    })
    const check = async (trashed: boolean) => {
      await a.evaluate(async () => (await import('/src/data/sync/rxdb.ts')).runRxdbSyncCycle(['notes', 'diaryEntries']))
      await expect.poll(() => b.evaluate(async ({ note, entry }) => {
        const { runRxdbSyncCycle } = await import('/src/data/sync/rxdb.ts')
        await runRxdbSyncCycle(['notes', 'diaryEntries'])
        const { db } = await import('/src/data/db/index.ts')
        const n = await db.notes.get(note)
        const d = await db.diaryEntries.get(entry)
        return [n?.title, d?.contentMd, !!n?.deletedAt, !!d?.deletedAt]
      }, ids), { timeout: 25000 }).toEqual(['Keep this note', 'Keep this entry', trashed, trashed])
    }
    await check(false)
    await a.evaluate(async ({ note, entry }) => {
      const { notes, diary } = (await import('/src/data/services/DexieDatabaseService.ts')).createDexieDatabaseService()
      await notes.softDelete(note)
      await diary.softDeleteById(entry)
    }, ids)
    await check(true)
    await a.evaluate(async ({ note, entry }) => {
      const { notes, diary } = (await import('/src/data/services/DexieDatabaseService.ts')).createDexieDatabaseService()
      await notes.restore(note)
      await diary.restoreById(entry)
    }, ids)
    await check(false)
    await expect.poll(() => a.evaluate(async () => (await import('/src/data/db/index.ts')).db.pendingSyncChanges.count())).toBe(0)
  } finally { await Promise.all([first.close(), second.close()]) }
})

test('data safety: a failed device write is recovered after reloading without a second edit', async ({ browser }) => {
  test.setTimeout(120_000)
  const credentials = { email: `recovery-${crypto.randomUUID()}@example.test`, password: 'test-only-password-1234' }
  const cookieA = await authRequest('sign-up/email', { ...credentials, name: 'Write Recovery Test' })
  const cookieB = await authRequest('sign-in/email', credentials)
  const first = await browser.newContext({ serviceWorkers: 'block' })
  const second = await browser.newContext({ serviceWorkers: 'block' })
  try {
    await first.addCookies([cookieA])
    await second.addCookies([cookieB])
    const [a, b] = await Promise.all([first.newPage(), second.newPage()])
    for (const page of [a, b]) {
      await page.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
      await page.goto('/tasks')
      await expect(page.getByTestId('sync-safety-status')).toContainText('Cloud confirmed', { timeout: 45000 })
    }
    const title = 'Recover this task after reload'
    // Simulate a full device only at the final app write. The real RxDB
    // checkpoint and recovery marker must survive destroying this page.
    await b.evaluate(async title => {
      const { db } = await import('/src/data/db/index.ts')
      const put = db.tasks.put.bind(db.tasks)
      db.tasks.put = (row, key) => {
        if (row.title === title) throw new DOMException('Simulated storage limit', 'QuotaExceededError')
        return put(row, key)
      }
    }, title)
    const id = await a.evaluate(async title => {
      const { createDexieDatabaseService } = await import('/src/data/services/DexieDatabaseService.ts')
      const task = await createDexieDatabaseService().tasks.add({ title, status: 'todo', priority: null, tags: [], subtasks: [] })
      await (await import('/src/data/sync/rxdb.ts')).runRxdbSyncCycle(['tasks'])
      return task.id
    }, title)
    const status = b.getByTestId('sync-safety-status')
    await expect(status).toContainText('not yet saved on this device', { timeout: 30000 })
    await expect(status).not.toContainText('Cloud confirmed')
    const read = () => b.evaluate(async id => {
      const { db } = await import('/src/data/db/index.ts')
      const state = await db.syncState.get('cloud-sync')
      return { title: (await db.tasks.get(id))?.title ?? null, pending: !!state?.pendingRemoteApplies?.tasks?.ids.includes(id) }
    }, id)
    expect(await read()).toEqual({ title: null, pending: true })
    await b.getByTestId('sync-status-trigger').click()
    await expect(b.getByRole('button', { name: 'Retry sync' })).toBeVisible()
    await b.reload()
    await expect.poll(read, { timeout: 45000 }).toEqual({ title, pending: false })
    await expect(status).toContainText('Cloud confirmed', { timeout: 45000 })
    await expect(b.getByText(title, { exact: true }).first()).toBeVisible()
  } finally { await Promise.all([first.close(), second.close()]) }
})

test('data safety: two tabs in one offline browser retain both edits after reconnect and reload', async ({ browser }) => {
  test.setTimeout(120_000)
  const credentials = { email: `tabs-${crypto.randomUUID()}@example.test`, password: 'test-only-password-1234' }
  const cookie = await authRequest('sign-up/email', { ...credentials, name: 'Same Browser Test' })
  const context = await browser.newContext({ serviceWorkers: 'block' })
  try {
    await context.addCookies([cookie])
    await context.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
    const [a, b] = await Promise.all([context.newPage(), context.newPage()])
    await a.goto('/note')
    await a.getByRole('button', { name: 'New note' }).first().click()
    const first = a.locator('.note-editor .ProseMirror')
    await first.fill('Shared baseline')
    const id = new URL(a.url()).searchParams.get('note')!
    const read = (page: typeof a) => page.evaluate(async id => {
      const { db } = await import('/src/data/db/index.ts')
      const { isNoteCrdtSnapshot } = await import('/src/data/sync/noteCrdt.ts')
      const note = await db.notes.get(id)
      const pending = (await db.pendingSyncChanges.toArray()).filter(row => row.entityId === id).length
      return { body: note?.contentMd, valid: !!note && isNoteCrdtSnapshot(note), pending }
    }, id)
    await expect.poll(async () => (await read(a)).valid).toBe(true)
    await a.evaluate(async () => (await import('/src/data/sync/rxdb.ts')).runRxdbSyncCycle())
    await b.goto(`/note?note=${id}`)
    const second = b.locator('.note-editor .ProseMirror')
    await expect(second).toContainText('Shared baseline')
    await expect.poll(async () => (await read(b)).valid).toBe(true)
    await context.setOffline(true)
    await first.click()
    await first.press('ControlOrMeta+Home')
    await first.pressSequentially('AAAA ')
    await expect.poll(async () => (await read(a)).body).toContain('AAAA')
    await second.click()
    await second.press('ControlOrMeta+End')
    await second.pressSequentially(' BBBB')
    await expect.poll(async () => (await read(b)).body).toContain('BBBB')
    const offline = await read(b)
    expect(offline.pending).toBeGreaterThan(0)
    expect(offline.body).toContain('AAAA')
    await context.setOffline(false)
    await expect.poll(async () => (await read(a)).pending, { timeout: 30000 }).toBe(0)
    await b.reload()
    await expect(second).toContainText('Shared baseline')
    const saved = await read(b)
    expect(saved).toEqual({ body: offline.body, valid: true, pending: 0 })
    for (const mark of ['AAAA', 'BBBB', 'Shared baseline']) {
      expect(saved.body?.split(mark)).toHaveLength(2)
      await expect(second).toContainText(mark)
    }
  } finally { await context.close() }
})

test('data safety: reading a remote blank note never uploads it and clearing a note removes its old body', async ({ browser }) => {
  test.setTimeout(120_000)
  const credentials = { email: `empty-${crypto.randomUUID()}@example.test`, password: 'test-only-password-1234' }
  const cookies = [await authRequest('sign-up/email', { ...credentials, name: 'Empty Note Test' }), await authRequest('sign-in/email', credentials)]
  const clients = await Promise.all(cookies.map(() => browser.newContext({ serviceWorkers: 'block' })))
  try {
    const [a, b] = await Promise.all(clients.map(async (client, i) => {
      await client.addCookies([cookies[i]])
      await client.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
      return client.newPage()
    }))
    const open = async (page: typeof a) => {
      await page.goto('/tasks')
      await expect(page.getByTestId('sync-safety-status')).toContainText('Cloud confirmed', { timeout: 45000 })
    }
    await open(a)
    const id = await a.evaluate(async () => {
      const { notes } = (await import('/src/data/services/DexieDatabaseService.ts')).createDexieDatabaseService()
      const note = await notes.create()
      await (await import('/src/data/sync/rxdb.ts')).runRxdbSyncCycle(['notes'])
      return note.id
    })
    await open(b)
    const inspect = () => b.evaluate(async id => {
      const { db } = await import('/src/data/db/index.ts')
      const { notes } = (await import('/src/data/services/DexieDatabaseService.ts')).createDexieDatabaseService()
      const note = (await notes.list()).find(n => n.id === id)
      await notes.listTrash()
      const pending = await db.pendingSyncChanges.where('[entityType+entityId]').equals(['notes', id]).count()
      const conflicts = (await db.syncConflicts.toArray()).filter(row => row.entityId === id).length
      return { body: note?.contentMd, json: note?.contentJson, crdt: !!note?.crdtState, pending, conflicts }
    }, id)
    const blank = { body: '', json: null, crdt: false, pending: 0, conflicts: 0 }
    expect(await inspect()).toEqual(blank)
    const update = async (text: string) => {
      await a.evaluate(async ({ id, text }) => {
        const { notes } = (await import('/src/data/services/DexieDatabaseService.ts')).createDexieDatabaseService()
        await notes.update(id, { contentMd: text, contentJson: text ? { type: 'doc', content: [{ type: 'paragraph' }] } : null })
        await (await import('/src/data/sync/rxdb.ts')).runRxdbSyncCycle(['notes'])
      }, { id, text })
      await b.evaluate(async () => (await import('/src/data/sync/rxdb.ts')).runRxdbSyncCycle(['notes']))
    }
    await update('Saved after the blank note')
    expect(await inspect()).toMatchObject({ body: 'Saved after the blank note', pending: 0, conflicts: 0 })
    await update('')
    expect(await inspect()).toEqual(blank)
  } finally { await Promise.all(clients.map(client => client.close())) }
})

test('data safety: manual sync retries a failed local note save without another keystroke', async ({ browser }) => {
  test.setTimeout(90000)
  const credentials = { email: `draft-${crypto.randomUUID()}@example.test`, password: 'test-only-password-1234' }
  const cookie = await authRequest('sign-up/email', { ...credentials, name: 'Draft Retry Test' })
  const context = await browser.newContext({ serviceWorkers: 'block' })
  try {
    await context.addCookies([cookie])
    await context.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
    const page = await context.newPage()
    await page.goto('/note')
    const status = page.getByTestId('sync-safety-status')
    await expect(status).toContainText('Cloud confirmed', { timeout: 45000 })
    await page.getByRole('button', { name: 'New note' }).first().click()
    const editor = page.locator('.note-editor .ProseMirror')
    await editor.waitFor()
    await expect(status).toContainText('Cloud confirmed', { timeout: 30000 })
    const id = new URL(page.url()).searchParams.get('note')!
    const body = 'Preserve this draft after a failed local save'
    await page.evaluate(async body => {
      const { notesRepo } = await import('/src/data/repositories/notesRepo.ts')
      const update = notesRepo.update
      notesRepo.update = async (id, patch) => {
        if (patch.contentMd === body) {
          notesRepo.update = update
          throw new DOMException('Simulated local save failure', 'QuotaExceededError')
        }
        return update(id, patch)
      }
    }, body)
    const failed = page.waitForEvent('console', m => m.type() === 'error' && m.text().includes('[notes] save failed'))
    await editor.fill(body)
    await failed
    const stored = () => page.evaluate(async id => (await (await import('/src/data/db/index.ts')).db.notes.get(id))?.contentMd, id)
    expect(await stored()).toBe('')
    await expect(status).toContainText('Note draft')
    await expect(status).not.toContainText('Cloud confirmed')
    await page.getByTestId('sync-status-trigger').click()
    const panel = page.locator('.sidebar-sync__popover')
    await expect(panel).not.toContainText('Last confirmed')
    const retry = panel.getByRole('button')
    await page.evaluate(() => {
      window.addEventListener('focusgo:prepare-update', event => {
        const { detail } = event as CustomEvent<{ waitUntil: (promise: Promise<unknown>) => void }>
        detail.waitUntil(new Promise(resolve => window.addEventListener('release-fixture', resolve, { once: true })))
      }, { once: true })
    })
    await retry.press('Enter')
    await expect(retry).toHaveAttribute('aria-busy', 'true')
    await expect(retry).toBeFocused()
    await page.keyboard.press('Space')
    await expect(status).not.toContainText('Cloud confirmed')
    await page.evaluate(() => window.dispatchEvent(new Event('release-fixture')))
    await expect.poll(stored, { timeout: 9000 }).toBe(body)
    await expect(status).toContainText('Cloud confirmed', { timeout: 30000 })
    await expect(retry).toBeEnabled()
    await expect(retry).toBeFocused()
    await expect(panel).not.toContainText('Note draft')
    await page.reload()
    await expect(editor).toHaveText(body)
  } finally { await context.close() }
})

test('data safety: a late list refresh cannot close a newly created note', async ({ browser }) => {
  test.setTimeout(90000)
  const credentials = { email: `late-list-${crypto.randomUUID()}@example.test`, password: 'test-only-password-1234' }
  const cookie = await authRequest('sign-up/email', { ...credentials, name: 'Note Refresh Test' })
  const client = await browser.newContext({ serviceWorkers: 'block' })
  try {
    await client.addCookies([cookie])
    await client.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
    const page = await client.newPage()
    await page.goto('/note')
    await expect(page.getByTestId('sync-safety-status')).toContainText('Cloud confirmed', { timeout: 45000 })
    await expect(page.getByRole('button', { name: 'New note' }).first()).toBeVisible()
    await client.setOffline(true)
    await page.evaluate(async () => {
      const { notesRepo } = await import('/src/data/repositories/notesRepo.ts')
      const { dispatchSyncDataUpdated } = await import('/src/data/sync/constants.ts')
      const original = notesRepo.list
      await new Promise<void>(ready => {
        notesRepo.list = async () => {
          notesRepo.list = original
          const earlier = await original()
          await new Promise<void>(resume => {
            window.addEventListener('test:resume-list', () => resume(), { once: true })
            ready()
          })
          return earlier
        }
        dispatchSyncDataUpdated('notes')
      })
    })
    await page.getByRole('button', { name: 'New note' }).first().click()
    const editor = page.locator('.note-editor .ProseMirror')
    await expect(editor).toBeVisible()
    const id = new URL(page.url()).searchParams.get('note')!
    expect(id).toBeTruthy()
    await page.evaluate(() => new Promise<void>(resolve => {
      window.dispatchEvent(new Event('test:resume-list'))
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    }))
    await editor.fill('A visible draft')
    await expect.poll(() => page.evaluate(async id => (await (await import('/src/data/db/index.ts')).db.notes.get(id))?.contentMd, id)).toBe('A visible draft')
    expect(new URL(page.url()).searchParams.get('note')).toBe(id)
    await expect(editor).toHaveText('A visible draft')
  } finally { await client.close() }
})

test('data safety: clearing dates and reminders reaches a second device and survives its next edit', async ({ browser }) => {
  test.setTimeout(120000)
  const credentials = { email: `schedule-${crypto.randomUUID()}@example.test`, password: 'test-only-password-1234' }
  const cookies = [await authRequest('sign-up/email', { ...credentials, name: 'Task Schedule Test' }), await authRequest('sign-in/email', credentials)]
  const clients = await Promise.all(cookies.map(() => browser.newContext({ serviceWorkers: 'block' })))
  try {
    const [a, b] = await Promise.all(clients.map(async (client, i) => {
      await client.addCookies([cookies[i]])
      await client.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
      return client.newPage()
    }))
    const open = async (page: typeof a) => {
      await page.goto('/tasks')
      await expect(page.getByTestId('sync-safety-status')).toContainText('Cloud confirmed', { timeout: 45000 })
    }
    const sync = (page: typeof a) => page.evaluate(async () => (await import('/src/data/sync/rxdb.ts')).runRxdbSyncCycle(['tasks']))
    const dates = { dueDate: '2031-04-12', startDate: '2031-04-10', endDate: '2031-04-12', reminderAt: Date.UTC(2031, 3, 12, 6) }
    await open(a)
    const id = await a.evaluate(async dates => {
      const { tasks } = (await import('/src/data/services/DexieDatabaseService.ts')).createDexieDatabaseService()
      const task = await tasks.add({ ...dates, title: 'Check the calendar', status: 'todo', priority: null, tags: [], subtasks: [] })
      return task.id
    }, dates)
    const read = (page: typeof a) => page.evaluate(async id => {
      const row = await (await import('/src/data/db/index.ts')).db.tasks.get(id)
      return row && { title: row.title, dueDate: row.dueDate ?? null, startDate: row.startDate ?? null, endDate: row.endDate ?? null, reminderAt: row.reminderAt ?? null }
    }, id)
    await sync(a)
    await open(b)
    expect(await read(b)).toMatchObject(dates)
    await b.goto(`/tasks?task=${id}`)
    const title = b.locator('.task-detail-title-input')
    await expect(title).toHaveValue('Check the calendar', { timeout: 20000 })
    const datesInDrawer = b.locator('.task-detail-picker[data-empty]')
    await expect(datesInDrawer.filter({ hasText: '2031' }).first()).toBeVisible()
    await a.evaluate(async id => {
      const { db } = await import('/src/data/db/index.ts')
      const { tasks } = (await import('/src/data/services/DexieDatabaseService.ts')).createDexieDatabaseService()
      await tasks.update({
        ...(await db.tasks.get(id)), title: 'Remote title', description: 'Remote summary',
        dueDate: undefined, startDate: undefined, endDate: undefined, reminderAt: undefined,
      })
    }, id)
    const cleared = { dueDate: null, startDate: null, endDate: null, reminderAt: null }
    expect(await read(a)).toMatchObject(cleared)
    await sync(a)
    await sync(b)
    await expect.poll(() => read(b)).toMatchObject(cleared)
    await expect(datesInDrawer.filter({ hasText: '2031' })).toHaveCount(0)
    await expect(b.locator('.task-detail-picker[data-empty="false"]')).toHaveCount(0)
    await expect(title).toHaveValue('Remote title')
    await title.fill('Edited on second device')
    await expect.poll(() => read(b)).toEqual({ ...cleared, title: 'Edited on second device' })
    await sync(b)
    await sync(a)
    await expect.poll(() => read(a)).toEqual({ ...cleared, title: 'Edited on second device' })
    expect(await a.evaluate(async id => (await (await import('/src/data/db/index.ts')).db.tasks.get(id))?.description, id)).toBe('Remote summary')
  } finally { await Promise.all(clients.map(client => client.close())) }
})

test('a long task note picker keeps the current editor in view after returning from cards', async ({ browser }) => {
  test.setTimeout(90000)
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 320, height: 568 }, reducedMotion: 'reduce' })
  try {
    await context.addCookies([await authRequest('sign-up/email', {
      email: `picker-${crypto.randomUUID()}@example.test`, password: 'test-only-password-1234', name: 'Note Picker Test',
    })])
    await context.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
    const page = await context.newPage()
    await page.goto('/tasks')
    await expect(page.getByTestId('sync-safety-status')).toContainText('Cloud confirmed', { timeout: 45000 })
    const id = await page.evaluate(async () => {
      const { tasksRepo } = await import('/src/data/repositories/tasksRepo.ts')
      const { taskNoteLinksRepo } = await import('/src/data/repositories/taskNoteLinksRepo.ts')
      const task = await tasksRepo.add({ title: 'Notebook', status: 'todo', priority: null })
      for (let i = 1; i < 10; i++) await taskNoteLinksRepo.createForTask(task.id, 'Entry ' + i)
      return task.id
    })
    await page.goto(`/tasks?task=${id}`)
    const panel = page.locator('.task-drawer-panel section').filter({ has: page.getByRole('heading', { name: 'Notes', exact: true }) }).last()
    await panel.getByRole('button', { name: 'New note' }).click()
    const editor = panel.locator('textarea')
    await expect(editor).toBeFocused()
    await panel.locator('input').fill('Day 10')
    await editor.fill('Keep this text')
    const active = panel.getByRole('button', { name: 'Day 10', exact: true, pressed: true })
    await expect(active).toBeInViewport({ ratio: 0.98 })
    await panel.getByRole('button', { name: 'Card view' }).click()
    await panel.getByRole('button', { name: /Day 10/ }).click()
    await expect(editor).toHaveValue('Keep this text')
    await expect(editor).toBeFocused()
    await expect(active).toBeInViewport({ ratio: 0.98 })
    await expect(panel.locator('input')).toBeInViewport({ ratio: 0.98 })
    expect(await active.locator('span').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  } finally { await context.close() }
})

test('data safety: two devices migrating the same task offline converge and respect an unlink', async ({ browser }) => {
  test.setTimeout(120000)
  const credentials = { email: `linked-${crypto.randomUUID()}@example.test`, password: 'test-only-password-1234' }
  const cookies = [await authRequest('sign-up/email', { ...credentials, name: 'Linked Notes' }), await authRequest('sign-in/email', credentials)]
  const clients = await Promise.all(cookies.map(() => browser.newContext({ serviceWorkers: 'block' })))
  try {
    const [a, b] = await Promise.all(clients.map(async (client, i) => {
      await client.addCookies([cookies[i]])
      await client.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
      return client.newPage()
    }))
    const open = async (page: typeof a) => {
      await page.goto('/tasks')
      await expect(page.getByTestId('sync-safety-status')).toContainText('Cloud confirmed', { timeout: 35000 })
      await page.evaluate(async () => { await import('/src/data/repositories/taskNoteLinksRepo.ts') })
    }
    const sync = (page: typeof a) => page.evaluate(async () => {
      await (await import('/src/data/sync/rxdb.ts')).runRxdbSyncCycle(['tasks', 'notes', 'taskNoteLinks', 'domainEvents'])
    })
    await open(a)
    const id = await a.evaluate(async () => {
      const { tasksRepo } = await import('/src/data/repositories/tasksRepo.ts')
      const task = await tasksRepo.add({ title: 'Compare options', status: 'todo', priority: null, taskNoteContentMd: 'Original text' })
      return task.id
    })
    await sync(a)
    await open(b)
    await sync(b)
    await Promise.all(clients.map(client => client.setOffline(true)))
    const migrate = (page: typeof a) => page.evaluate(async id => {
      const { taskNoteLinksRepo } = await import('/src/data/repositories/taskNoteLinksRepo.ts')
      return (await taskNoteLinksRepo.listByTask(id)).map(row => row.note.id)
    }, id)
    const [local, peer] = await Promise.all([migrate(a), migrate(b)])
    expect(local).toEqual(['task-note-' + id])
    expect(peer).toEqual(local)
    await Promise.all(clients.map(client => client.setOffline(false)))
    await sync(a)
    await sync(b)
    await sync(a)
    const panel = (page: typeof a) => page.locator('section').filter({ has: page.getByRole('heading', { name: 'Notes', exact: true }) }).last()
    for (const page of [a, b]) {
      await page.goto(`/tasks?task=${id}`)
      await expect(panel(page)).toContainText('Original text', { timeout: 15000 })
      await expect(page.getByTestId('sync-safety-status')).toContainText('Cloud confirmed', { timeout: 20000 })
    }
    await panel(a).getByRole('button', { name: /Compare options/ }).click()
    await panel(a).locator('textarea').fill('Updated on the first device')
    await expect.poll(() => a.evaluate(async id => (await (await import('/src/data/db/index.ts')).db.notes.get(id))?.contentMd, local[0]))
      .toBe('Updated on the first device')
    await sync(a)
    await sync(b)
    await expect(panel(b)).toContainText('Updated on the first device')
    await panel(a).getByRole('button', { name: 'More', exact: true }).click()
    await a.getByRole('button', { name: 'Unlink (keep note)', exact: true }).click()
    await expect(panel(a)).toContainText('No notes yet')
    await sync(a)
    await sync(b)
    await expect(panel(b)).toContainText('No notes yet')
    await b.reload()
    await expect(panel(b)).toContainText('No notes yet', { timeout: 15000 })
    await sync(b)
    expect(await migrate(b)).toEqual([])
    expect(await b.evaluate(async id => {
      const { db } = await import('/src/data/db/index.ts')
      return { copy: (await db.notes.get(id))?.contentMd, conflicts: await db.syncConflicts.count() }
    }, local[0])).toEqual({ copy: 'Updated on the first device', conflicts: 0 })
  } finally {
    await Promise.all(clients.map(client => client.close()))
  }
})

test('data safety: two offline edits of a diary conflict can be kept on both devices', async ({ browser }) => {
  test.setTimeout(120000)
  const credentials = { email: `diary-offline-${crypto.randomUUID()}@example.test`, password: 'test-only-password-1234' }
  const cookies = [await authRequest('sign-up/email', { ...credentials, name: 'Diary Offline Test' }), await authRequest('sign-in/email', credentials)]
  const clients = await Promise.all(cookies.map(() => browser.newContext({ serviceWorkers: 'block' })))
  try {
    const [a, b] = await Promise.all(clients.map(async (client, i) => {
      await client.addCookies([cookies[i]])
      await client.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
      const page = await client.newPage()
      await page.goto('/diary')
      await expect(page.getByTestId('sync-safety-status')).toContainText('Cloud confirmed', { timeout: 45000 })
      return page
    }))
    const sync = (page: typeof a) => page.evaluate(async () => (await import('/src/data/sync/rxdb.ts')).runRxdbSyncCycle(['diaryEntries']))
    const entries = (page: typeof a) => page.evaluate(async () => {
      const { db } = await import('/src/data/db/index.ts')
      return (await db.diaryEntries.toArray()).map(row => ({
        id: row.id, text: row.contentMd, rich: !!row.contentJson, active: !row.deletedAt && !row.expiredAt,
      }))
        .sort((x, y) => x.text.localeCompare(y.text))
    })
    const editor = (page: typeof a) => page.locator('.diary-page .ProseMirror')
    await a.locator('.diary-page__new').click()
    await editor(a).fill('Seed')
    await expect.poll(() => entries(a)).toMatchObject([{ text: 'Seed' }])
    const id = new URL(a.url()).searchParams.get('entry')
    await sync(a)
    await sync(b)
    await b.goto(a.url())
    await expect(editor(b)).toHaveText('Seed')
    await expect(b.getByTestId('sync-safety-status')).toContainText('Cloud confirmed', { timeout: 45000 })
    for (const [page, text] of [[a, 'First edit'], [b, 'Second edit']] as const) {
      await page.context().setOffline(true)
      await editor(page).fill(text)
      await expect.poll(() => entries(page)).toMatchObject([{ id, text }])
    }
    for (const page of [a, b]) {
      await page.context().setOffline(false)
      await sync(page)
    }
    await expect(b.getByTestId('sync-safety-status')).toContainText('Sync conflicts need review', { timeout: 30000 })
    await b.goto('/workspace/settings?section=data')
    const card = b.locator('[data-testid^="sync-conflict-"]').filter({ hasText: 'Second edit' })
    await card.locator('summary').press('Enter')
    await expect(card.getByTestId('conflict-local-preview')).toHaveText('Second edit')
    await expect(card.getByTestId('conflict-remote-preview')).toHaveText('First edit')
    const intro = b.getByRole('heading', { name: 'Sync conflict copies' })
    await expect.poll(async () => {
      const header = await intro.boundingBox()
      const box = await card.boundingBox()
      return !!header && !!box && header.y + header.height <= box.y
    }).toBe(true)
    expect(await card.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    await card.getByRole('button', { name: 'Save local version as new diary entry' }).press('Enter')
    const open = card.getByRole('button', { name: 'Open recovered diary entry' })
    await expect(open).toBeFocused()
    await open.press('Enter')
    await expect(editor(b)).toHaveText('Second edit')
    const copyId = new URL(b.url()).searchParams.get('entry')
    expect(copyId).toBeTruthy()
    expect(copyId).not.toBe(id)
    await b.reload()
    await expect(editor(b)).toHaveText('Second edit')
    await expect(b.getByTestId('sync-safety-status')).toContainText('Cloud confirmed', { timeout: 45000 })
    for (const page of [b, a, b, a]) {
      await sync(page)
      await expect.poll(() => entries(page)).toEqual([
        { id, text: 'First edit', rich: true, active: true }, { id: copyId, text: 'Second edit', rich: true, active: true },
      ])
    }
  } finally {
    await Promise.all(clients.map(client => client.close()))
  }
})

test('a cloud-only diary image and table survive recovery, editing and reopening', async ({ browser }) => {
  test.setTimeout(90000)
  const credentials = { email: `diary-image-${crypto.randomUUID()}@example.test`, password: 'test-only-password-1234' }
  const cookie = await authRequest('sign-up/email', { ...credentials, name: 'Diary Image Test' })
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })
  try {
    await context.addCookies([cookie])
    await context.addInitScript(() => localStorage.setItem('workbench.ui.language', 'zh'))
    const page = await context.newPage()
    await page.goto('/workspace/settings?section=data')
    await expect.poll(() => page.evaluate(() => localStorage.getItem('focusgo:local-account-owner'))).toBeTruthy()
    const src = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
    await page.evaluate(async image => {
      const { recordSyncConflict } = await import('/src/data/sync/conflicts.ts')
      const accountId = (await import('/src/store/auth.ts')).getAuth()!.user!.id
      const contentMd = '今天\n\n| 路线 | 用时 |\n| --- | --- |\n| 湖边 | 半小时 |\n\n![湖水](' + image + ')\n\n傍晚'
      await recordSyncConflict(accountId, 'diaryEntries', { id: 'image', _deleted: true }, {
        id: 'image', dateKey: '2026-12-10', entryAt: Date.now(), contentMd, tags: [],
      })
    }, src)
    await page.reload()
    const card = page.getByRole('group', { name: /日记 · 2026-12-10/ })
    await card.locator('summary').press('Enter')
    await expect(card.getByTestId('conflict-remote-preview')).toContainText('[图片]')
    await expect(card.getByTestId('conflict-remote-preview')).not.toContainText('base64')
    await card.getByRole('button', { name: '将云端版本另存为新日记' }).press('Enter')
    await card.getByRole('button', { name: '打开恢复的日记' }).press('Enter')
    const editor = page.locator('.diary-page .ProseMirror')
    await expect(editor.locator('table')).toContainText('半小时')
    await expect(editor.locator('img')).toHaveAttribute('src', src)
    await editor.press('ControlOrMeta+End')
    await page.keyboard.insertText('回家')
    const id = new URL(page.url()).searchParams.get('entry')
    await expect.poll(() => page.evaluate(async entryId =>
      (await (await import('/src/data/db/index.ts')).db.diaryEntries.get(entryId!))?.contentMd, id)).toContain('回家')
    await page.reload()
    await expect(editor).toContainText('回家')
    await expect(editor.locator('table')).toContainText('半小时')
    await expect(editor.locator('img')).toHaveAttribute('src', src)
  } finally {
    await context.close()
  }
})

test('data safety: a stale diary editor keeps both its text and the deletion from another device', async ({ browser }) => {
  test.setTimeout(120000)
  const credentials = { email: `diary-${crypto.randomUUID()}@example.test`, password: 'test-only-password-1234' }
  const cookies = [await authRequest('sign-up/email', { ...credentials, name: 'Diary Sync Test' }), await authRequest('sign-in/email', credentials)]
  const clients = await Promise.all(cookies.map(() => browser.newContext({ serviceWorkers: 'block' })))
  try {
    const [a, b] = await Promise.all(clients.map(async (client, i) => {
      await client.addCookies([cookies[i]])
      await client.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
      const page = await client.newPage()
      await page.goto('/diary')
      await expect(page.getByTestId('sync-safety-status')).toContainText('Cloud confirmed', { timeout: 45000 })
      return page
    }))
    const sync = (page: typeof a) => page.evaluate(async () => (await import('/src/data/sync/rxdb.ts')).runRxdbSyncCycle(['diaryEntries']))
    const rows = (page: typeof a) => page.evaluate(async () => {
      const { db } = await import('/src/data/db/index.ts')
      return (await db.diaryEntries.toArray()).map(row => ({
        text: row.contentMd, id: row.id, deleted: !!row.deletedAt, rich: !!row.contentJson,
      })).sort((x, y) => x.text.localeCompare(y.text))
    })
    const editor = a.locator('.diary-page .ProseMirror')
    await a.locator('.diary-page__new').click()
    await editor.fill('Before deletion')
    await expect.poll(() => rows(a)).toMatchObject([{ text: 'Before deletion' }])
    const id = new URL(a.url()).searchParams.get('entry')
    await sync(a)
    await sync(b)
    await b.goto(a.url())
    await expect(b.locator('.diary-page .ProseMirror')).toHaveText('Before deletion')
    await b.locator('.diary-entry-actions button').click()
    await b.locator('[data-radix-popper-content-wrapper]').getByRole('button', { name: 'Delete entry', exact: true }).click()
    await expect.poll(() => rows(b)).toMatchObject([{ id, deleted: true }])
    await sync(b)
    await sync(a)
    await expect.poll(() => rows(a)).toMatchObject([{ id, deleted: true }])
    await editor.fill('Still writing')
    await expect(a.locator('.diary-page__recovery')).toContainText('saved separately')
    const copyId = new URL(a.url()).searchParams.get('entry')
    expect(copyId).toBeTruthy()
    expect(copyId).not.toBe(id)
    const expected = [
      { id, text: 'Before deletion', deleted: true, rich: true },
      { id: copyId, text: 'Still writing', deleted: false, rich: true },
    ]
    for (const page of [a, b, a, b]) {
      await sync(page)
      await expect.poll(() => rows(page)).toEqual(expected)
      await expect.poll(() => page.evaluate(async () => {
        const { db } = await import('/src/data/db/index.ts')
        return (await db.pendingSyncChanges.toArray()).filter(row => row.entityType === 'diaryEntries').length
      })).toBe(0)
    }
    await b.goto(a.url())
    await expect(b.locator('.diary-page .ProseMirror')).toHaveText('Still writing')
  } finally {
    await Promise.all(clients.map(client => client.close()))
  }
})

test('data safety: manual sync retries a failed diary save before confirming the cloud', async ({ browser }) => {
  test.setTimeout(90000)
  const credentials = { email: `diary-retry-${crypto.randomUUID()}@example.test`, password: 'test-only-password-1234' }
  const cookie = await authRequest('sign-up/email', { ...credentials, name: 'Diary Retry Test' })
  const context = await browser.newContext({ serviceWorkers: 'block' })
  try {
    await context.addCookies([cookie])
    await context.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
    const page = await context.newPage()
    await page.goto('/diary')
    const status = page.getByTestId('sync-safety-status')
    await expect(status).toContainText('Cloud confirmed', { timeout: 45000 })
    await page.locator('.diary-page__new').click()
    const editor = page.locator('.diary-page .ProseMirror')
    await expect(editor).toBeFocused()
    await expect(status).toContainText('Cloud confirmed', { timeout: 30000 })
    const id = new URL(page.url()).searchParams.get('entry')!
    const body = 'My interrupted diary entry'
    await page.evaluate(async () => {
      const { diaryRepo } = await import('/src/data/repositories/diaryRepo.ts')
      const update = diaryRepo.update
      diaryRepo.update = async () => {
        diaryRepo.update = update
        throw new DOMException('Simulated local save failure', 'QuotaExceededError')
      }
    })
    await editor.fill(body)
    const warning = page.locator('.diary-page [role=alert]')
    await expect(warning).toBeVisible()
    const stored = () => page.evaluate(async id => (await (await import('/src/data/db/index.ts')).db.diaryEntries.get(id))?.contentMd, id)
    expect(await stored()).toBe('')
    await expect(status).toContainText('Diary draft')
    await expect(status).not.toContainText('Cloud confirmed')
    await page.getByTestId('sync-status-trigger').click()
    await page.locator('.sidebar-sync__popover').getByRole('button', { name: 'Retry upload' }).click()
    await expect.poll(stored).toBe(body)
    await expect(warning).toHaveCount(0)
    await expect(status).toContainText('Cloud confirmed', { timeout: 30000 })
    await page.reload()
    await expect(editor).toHaveText(body)
    await expect(page.locator('.diary-page__timeline-preview')).toHaveCount(1)
  } finally { await context.close() }
})

test('data safety: switching accounts leaves a usable outbox and private conflict exports', async ({ browser }) => {
  test.setTimeout(120000)
  const account = (name: string) => authRequest('sign-up/email', {
    name, email: `switch-${crypto.randomUUID()}@example.test`, password: 'test-only-password-1234',
  })
  const [first, second] = [await account('First Test'), await account('Second Test')]
  const context = await browser.newContext({ serviceWorkers: 'block' })
  try {
    await context.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
    const page = await context.newPage()
    const owner = () => page.evaluate(() => localStorage.getItem('focusgo:local-account-owner'))
    const inspect = async (cookie: typeof first, text: string) => {
      await context.addCookies([cookie])
      await page.goto('/workspace/settings?section=data')
      await expect(page.getByTestId('sync-safety-status')).toContainText('Cloud confirmed', { timeout: 45000 })
      const id = await owner()
      expect(id).toBeTruthy()
      await page.evaluate(async ({ accountId, text }) => {
        const { recordSyncConflict, listOpenSyncConflicts, markSyncConflictReviewed } = await import('/src/data/sync/conflicts.ts')
        const entry = { id: 'sample', contentMd: text, dateKey: '2026-12-21', entryAt: 100, createdAt: 100, updatedAt: 101, tags: [] }
        await recordSyncConflict(accountId, 'diaryEntries', entry, { ...entry, contentMd: 'Another version' })
        const [conflict] = await listOpenSyncConflicts(accountId)
        await markSyncConflictReviewed(accountId, conflict.id)
      }, { accountId: id!, text })
      const downloaded = page.waitForEvent('download')
      await page.getByRole('button', { name: 'Export ZIP', exact: true }).click()
      const zip = await (await import('jszip')).default.loadAsync(await readFile((await (await downloaded).path())!))
      const manifest = JSON.parse(await zip.file('manifest.json')!.async('string'))
      expect(manifest.db.tables.sync_conflicts).toEqual([
        expect.objectContaining({ accountId: id, localDocument: expect.objectContaining({ contentMd: text }) }),
      ])
      return id
    }
    const firstId = await inspect(first, 'Private draft')
    await page.locator('.sidebar-user-panel').click()
    // A single idle read can land between initial seeding and its queued sync.
    // Require confirmation for this account after seeding and a quiet window
    // spanning the 500 ms queue and 1 s change gate. Click exactly once.
    await expect.poll(() => page.evaluate(async accountId => {
      const { syncedPreferencesRepo } = await import('/src/data/repositories/syncedPreferencesRepo.ts')
      const { readSyncSafety } = await import('/src/data/sync/safety.ts')
      const initialized = await syncedPreferencesRepo.getInitialSeedCompletedAt()
      const { state, pendingCount, conflictCount } = await readSyncSafety()
      return {
        initialized: !!initialized,
        status: state?.status,
        pendingCount,
        conflictCount,
        confirmed: state?.cloudConfirmedAccountId === accountId && !!initialized &&
          (state.lastCloudConfirmedAt ?? 0) >= initialized,
        settled: !!state && !state.pendingRemoteRecordCount && !state.pendingBlobPush &&
          !state.missingBlobPull && Date.now() - state.updatedAt >= 1500,
      }
    }, firstId)).toEqual({ initialized: true, status: 'idle', pendingCount: 0, conflictCount: 0, confirmed: true, settled: true })
    await page.getByRole('dialog').getByRole('button', { name: 'Switch Account', exact: true }).click()
    await expect.poll(owner).toBeNull()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.goto('about:blank')
    await context.clearCookies()
    expect(await inspect(second, 'Second draft')).not.toBe(firstId)
  } finally { await context.close() }
})

test('data safety: account actions wait for a live sync without queuing a sign-out', async ({ browser }) => {
  test.setTimeout(90000)
  const cookie = await authRequest('sign-up/email', {
    name: 'Sync Test', email: `busy-${crypto.randomUUID()}@example.test`, password: 'test-only-password-1234',
  })
  const context = await browser.newContext({ serviceWorkers: 'block' })
  try {
    await context.addCookies([cookie])
    await context.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
    const page = await context.newPage()
    await page.goto('/workspace/settings?section=data')
    await expect(page.getByTestId('sync-safety-status')).toContainText('Cloud confirmed', { timeout: 45000 })
    await page.locator('.sidebar-user-panel').click()
    const dialog = page.getByRole('dialog')
    const change = dialog.getByRole('button', { name: 'Switch Account', exact: true })
    const logout = dialog.getByRole('button', { name: 'Sign out', exact: true })
    await expect(change).toBeEnabled()
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let pulling = false
    await page.route('**/sync/rxdb/pull', async route => {
      if (route.request().method() === 'POST') {
        pulling = true
        await gate
      }
      await route.continue()
    })
    try {
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
      await expect.poll(() => pulling, { timeout: 5000 }).toBe(true)
      await expect(change).toBeDisabled({ timeout: 2000 })
      await expect(logout).toBeDisabled()
      await expect(change).toHaveAccessibleDescription('Syncing')
      await expect(logout).toHaveAccessibleDescription('Syncing')
      await change.evaluate(button => (button as HTMLButtonElement).click())
    } finally { release() }
    await expect(change).toBeEnabled()
    await expect(logout).toBeEnabled()
    await expect(change).not.toContainText('Syncing')
    await expect(dialog.getByTestId('data-safety-notice')).toHaveCount(0)
    expect(await page.evaluate(() => Boolean(localStorage.getItem('focusgo:local-account-owner')))).toBe(true)
  } finally { await context.close() }
})

test('data safety: only a selected member photo reaches an open profile on a second device', async ({ browser }) => {
  test.setTimeout(120_000)
  const credentials = { email: `photo-${crypto.randomUUID()}@example.test`, password: crypto.randomUUID() + 'Az1!' }
  const first = await browser.newContext({ serviceWorkers: 'block' })
  const second = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } })
  try {
    await first.addCookies([await authRequest('sign-up/email', { ...credentials, name: 'Photo test' })])
    await second.addCookies([await authRequest('sign-in/email', credentials)])
    const [a, b] = await Promise.all([first.newPage(), second.newPage()])
    const sync = async (page: typeof a) => {
      await page.evaluate(async () => (await import('/src/data/sync/rxdb.ts')).runRxdbSyncCycle(['projects', 'projectPeople', 'lifePeople']))
      await expect(page.getByTestId('sync-safety-status')).toContainText('Cloud confirmed', { timeout: 45_000 })
    }
    for (const page of [a, b]) {
      await page.addInitScript(() => localStorage.setItem('workbench.ui.language', 'en'))
      await page.goto('/projects')
      await expect(page.getByTestId('sync-safety-status')).toContainText('Cloud confirmed', { timeout: 45_000 })
    }
    const { projectId, hash } = await a.evaluate(async () => {
      const { projectsRepo } = await import('/src/data/repositories/projectsRepo.ts')
      const { projectPeopleRepo } = await import('/src/data/repositories/projectPeopleRepo.ts')
      const { uploadAvatar } = await import('/src/shared/avatars/avatarStorage.ts')
      const project = await projectsRepo.create({ title: 'Book fair' })
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 64
      canvas.getContext('2d')!.fillRect(0, 0, 64, 64)
      const image = await new Promise<Blob>(resolve => canvas.toBlob(blob => resolve(blob!)))
      const result = await uploadAvatar(new File([image], 'photo.png', { type: 'image/png' }))
      if (!result.ok) throw new Error('Missing fixture image')
      await projectPeopleRepo.create({ projectId: project.id, name: 'Maple', roleType: 'reviewer', avatarBlobHash: result.hash })
      return { projectId: project.id, hash: result.hash }
    })
    await sync(a)
    await sync(b)
    for (const page of [a, b]) {
      await page.goto(`/projects/${projectId}?tab=people`)
      await page.locator('.pd-person-card').filter({ hasText: 'Maple' }).click()
      await expect(page.locator('.pd-person-profile__edit')).toBeFocused()
    }
    const remote = b.locator('.pd-person-profile img')
    await expect(remote).toHaveAttribute('src', /^data:/)
    expect(await b.evaluate(async key => !!await (await import('/src/data/db/index.ts')).db.syncBlobCache.get(key), hash)).toBe(false)
    await a.locator('.pd-person-profile__edit').click()
    const choice = a.getByRole('checkbox', { name: 'Sync this photo across my devices' })
    await expect(choice).not.toBeChecked()
    await choice.check()
    await a.getByRole('button', { name: 'Save Person' }).click()
    await expect(a.locator('.pd-person-profile__edit')).toBeFocused()
    await sync(a)
    await sync(b)
    await expect(remote).toHaveAttribute('src', /^blob:/)
    await b.reload()
    await expect(b.locator('.pd-person-card img')).toHaveAttribute('src', /^blob:/)
    await b.locator('.pd-person-card').click()
    await b.locator('.pd-person-profile__edit').click()
    await b.getByRole('button', { name: 'Remove', exact: true }).click()
    await b.getByRole('button', { name: 'Save Person' }).click()
    await expect(b.locator('.pd-person-profile__edit')).toBeFocused()
    await sync(b)
    await sync(a)
    await expect(a.locator('.pd-person-profile img')).toHaveAttribute('src', /^data:/)
  } finally {
    await first.close()
    await second.close()
  }
})
