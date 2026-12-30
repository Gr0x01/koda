import { test, expect } from '@playwright/test'
import { createHash } from 'node:crypto'
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchKoda, makeUserDataDir } from './support/koda'

test('Enter sends into a running turn and the message lands in the chat while the agent keeps working', async () => {
  const testInfo = test.info()
  const project = realpathSync(mkdtempSync(join(tmpdir(), 'koda-send-working-')))
  const userDataDir = makeUserDataDir('koda-send-')
  const sessionId = 'send-while-working'
  const key = createHash('sha256').update(project).digest('hex').slice(0, 16)
  writeFileSync(join(userDataDir, `koda-sessions-${key}.json`), JSON.stringify({
    version: 3, projectPath: project, activeId: sessionId,
    sessions: [{ id: sessionId, cwd: project, label: 'Sending', items: [{ id: 1, kind: 'user', text: 'Build the page.' }] }],
  }))

  const app = await launchKoda({ projectPath: project, userDataDir })
  try {
    const win = await app.firstWindow()
    await expect(win.getByText('Build the page.', { exact: true })).toBeVisible({ timeout: 20_000 })
    const send = (channel: string, payload: unknown) => app.evaluate(({ BrowserWindow }, [ch, body]) => {
      BrowserWindow.getAllWindows()[0].webContents.send(ch as string, body)
    }, [channel, payload] as const)
    // No engine runs in the hermetic profile, so stand in for main's half of the hand-off.
    await app.evaluate(({ ipcMain, BrowserWindow }) => {
      ipcMain.removeHandler('engine:queueTurn')
      ipcMain.handle('engine:queueTurn', (_event, args: { sessionId: string; displayText: string }) => {
        BrowserWindow.getAllWindows()[0].webContents.send('engine:event', {
          type: 'QueuedTurnUpdated', sessionId: args.sessionId, text: args.displayText, attachmentCount: 0, revision: 1,
        })
      })
    })
    await send('engine:event', { type: 'ToolRequested', sessionId, id: 'run', name: 'Bash', input: { command: 'npm test' } })

    const composer = win.getByPlaceholder('Message the agent…')
    await composer.fill('Use blue instead.')
    await expect(win.getByRole('button', { name: 'Send', exact: true })).toBeVisible()
    await expect(win.getByRole('button', { name: 'Ask aside' })).toBeVisible()
    await composer.press('Enter')
    await expect(composer).toHaveValue('')
    await expect(win.getByText('Sending after this step', { exact: true })).toBeVisible()
    await win.waitForTimeout(400) // let the chip settle for the picture
    await testInfo.attach('waiting', { body: await win.screenshot({ path: testInfo.outputPath('waiting.png') }), contentType: 'image/png' })

    await send('engine:event', { type: 'ToolResult', sessionId, id: 'run', isError: false, output: 'ok' })
    await send('sessions:remoteUserTurn', { sessionId, text: 'Use blue instead.', hadAttachments: false, hadImages: false, append: true })
    await send('engine:event', { type: 'QueuedTurnCleared', sessionId, reason: 'delivered', revision: 2 })
    await expect(win.getByText('Sending after this step', { exact: true })).toHaveCount(0)
    await expect(win.getByText('Use blue instead.', { exact: true })).toBeVisible()
    await expect(win.getByRole('button', { name: 'Stop', exact: true })).toBeVisible() // still the same running turn
    await win.waitForTimeout(400) // let the bubble settle for the picture
    await testInfo.attach('delivered', { body: await win.screenshot({ path: testInfo.outputPath('delivered.png') }), contentType: 'image/png' })
  } finally {
    await app.close()
  }
})
