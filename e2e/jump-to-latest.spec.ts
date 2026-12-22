import { test, expect } from '@playwright/test'
import { createHash } from 'node:crypto'
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchKoda, makeUserDataDir } from './support/koda'

test('jump to latest leaves on the click, stays gone, and lands on a tail that grew meanwhile', async () => {
  const project = realpathSync(mkdtempSync(join(tmpdir(), 'koda-jump-')))
  const userDataDir = makeUserDataDir('koda-jump-')
  const sessionId = 'jump-session'
  const key = createHash('sha256').update(project).digest('hex').slice(0, 16)
  const paragraph = 'A long answer that gives the transcript something to scroll through. '.repeat(8)
  writeFileSync(join(userDataDir, `koda-sessions-${key}.json`), JSON.stringify({
    version: 3, projectPath: project, activeId: sessionId,
    sessions: [{ id: sessionId, cwd: project, label: 'Jump',
      items: Array.from({ length: 40 }, (_, i) => i % 2
        ? { id: i + 1, kind: 'assistant', markdown: paragraph }
        : { id: i + 1, kind: 'user', text: `Question ${i / 2 + 1}` }) }],
  }))

  const app = await launchKoda({ projectPath: project, userDataDir })
  try {
    const win = await app.firstWindow()
    await expect(win.getByText('Question 20', { exact: true })).toBeVisible({ timeout: 20_000 })
    const jump = win.getByRole('button', { name: 'Jump to latest' })
    await expect(jump).toHaveCount(0)
    await win.getByText('Question 20', { exact: true }).hover()
    await win.mouse.wheel(0, -2500)
    await expect(jump).toBeVisible()

    // Sample every frame from the click on: a flicker is the fading button gaining opacity again, which is
    // too brief to poll for from here and re-uses the same element, so nothing in the DOM marks it.
    await win.evaluate(() => {
      const w = window as unknown as { jump: { rose: boolean; moving: boolean } }
      const button = document.querySelector<HTMLElement>('[aria-label="Jump to latest"]')!
      const scroller = button.parentElement!.parentElement!.querySelector<HTMLElement>('.overflow-y-auto')!
      const from = scroller.scrollTop
      w.jump = { rose: false, moving: false }
      button.addEventListener('click', () => {
        let last = 1
        const sample = (): void => {
          const now = document.querySelector('[aria-label="Jump to latest"]')
          const opacity = now ? Number(getComputedStyle(now).opacity) : 0
          if (opacity > last + 0.01) w.jump.rose = true
          last = opacity
          if (scroller.scrollTop > from + 50) w.jump.moving = true
          requestAnimationFrame(sample)
        }
        requestAnimationFrame(sample)
      })
    })
    await jump.click()
    // Mid-ride, the agent writes more than a screenful, so the ride's original target is no longer the end.
    await win.waitForFunction(() => (window as unknown as { jump: { moving: boolean } }).jump.moving, undefined, { polling: 'raf' })
    await app.evaluate(({ BrowserWindow }, event) => {
      BrowserWindow.getAllWindows()[0].webContents.send('engine:event', event)
    }, { type: 'AssistantDelta', sessionId, text: `${paragraph}\n\n`.repeat(12) + 'The very last line.' })

    await expect(win.getByText('The very last line.', { exact: true })).toBeInViewport()
    await expect(jump).toHaveCount(0)
    expect(await win.evaluate(() => (window as unknown as { jump: { rose: boolean } }).jump.rose)).toBe(false)

    // Landed means following again: the next words stay in view without another click.
    await app.evaluate(({ BrowserWindow }, event) => {
      BrowserWindow.getAllWindows()[0].webContents.send('engine:event', event)
    }, { type: 'AssistantDelta', sessionId, text: `\n\n${paragraph}`.repeat(6) + '\n\nStill following.' })
    await expect(win.getByText('Still following.', { exact: true })).toBeInViewport()
  } finally {
    await app.close()
  }
})
