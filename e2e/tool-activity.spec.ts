import { test, expect } from '@playwright/test'
import { createHash } from 'node:crypto'
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchKoda, makeUserDataDir } from './support/koda'
import type { EngineEvent } from '../shared/ipc'

test('tool activity shows search details and replaces elapsed time on one pending card', async () => {
  const project = realpathSync(mkdtempSync(join(tmpdir(), 'koda-tool-activity-')))
  const userDataDir = makeUserDataDir('koda-act-')
  const sessionId = 'tool-activity-session'
  const key = createHash('sha256').update(project).digest('hex').slice(0, 16)
  writeFileSync(join(userDataDir, `koda-sessions-${key}.json`), JSON.stringify({
    version: 3, projectPath: project, activeId: sessionId,
    sessions: [{ id: sessionId, cwd: project, label: 'Tool activity',
      items: [{ id: 1, kind: 'user', text: 'Check the project notes.' }] }],
  }))

  const app = await launchKoda({ projectPath: project, userDataDir })
  try {
    const win = await app.firstWindow()
    await expect(win.getByText('Check the project notes.', { exact: true })).toBeVisible({ timeout: 20_000 })
    const send = (events: EngineEvent[]) => app.evaluate(({ BrowserWindow }, batch) => {
      const window = BrowserWindow.getAllWindows()[0]
      for (const event of batch) window.webContents.send('engine:event', event)
    }, events)
    await send([
      { type: 'ToolRequested', sessionId, id: 'search', name: 'WebSearch', input: {} },
      { type: 'ToolResult', sessionId, id: 'search', isError: false, output: 'release history\n2 results' },
      { type: 'ToolRequested', sessionId, id: 'image', name: 'ViewImage', input: { path: 'diagram.png' } },
      { type: 'ToolResult', sessionId, id: 'image', isError: false, output: '' },
      { type: 'ToolRequested', sessionId, id: 'runner', name: 'Bash', input: { command: 'check-project' } },
      { type: 'ToolProgress', sessionId, id: 'runner', output: '', elapsedSeconds: 7 },
    ])
    await win.getByRole('button', { name: /check-project/i }).first().click()
    await expect(win.getByText('7s elapsed', { exact: true })).toBeVisible()
    await expect(win.getByText('diagram.png', { exact: true }).first()).toBeVisible()
    await win.getByRole('button', { name: /WebSearch/i }).click()
    await expect(win.getByText('release history\n2 results', { exact: true })).toBeVisible()
    await send([{ type: 'ToolProgress', sessionId, id: 'runner', output: '', elapsedSeconds: 12 }])
    await expect(win.getByText('12s elapsed', { exact: true })).toBeVisible()
    await expect(win.getByText('7s elapsed', { exact: true })).toHaveCount(0)
    await send([{ type: 'ToolResult', sessionId, id: 'runner', isError: false, output: 'done' }])
    await expect(win.getByText('12s elapsed', { exact: true })).toHaveCount(0)
  } finally {
    await app.close()
  }
})
