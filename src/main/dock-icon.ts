import { app, nativeImage } from 'electron'
import { join } from 'node:path'
import type { DockIcon } from '@shared/ipc'
import { log } from './logger'

// Vite serves public/ in development and copies it beside the built renderer's index.html.
export function applyDockIcon(icon: DockIcon): void {
  if (!app.dock) return
  try {
    const root = process.env.ELECTRON_RENDERER_URL ? '../../src/renderer/public' : '../renderer'
    const image = nativeImage.createFromPath(join(__dirname, root, 'dock-icons', icon + '.png'))
    if (image.isEmpty()) throw new Error('Missing or unreadable icon')
    app.dock.setIcon(image)
  } catch (err) {
    // Keep the bundle icon available even if a packaged asset is damaged.
    log.warn('dock', 'Could not load ' + icon, err instanceof Error ? err.message : String(err))
  }
}
