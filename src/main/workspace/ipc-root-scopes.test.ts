import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { ipcRootScopes } from './ipc-root-scopes'

it('requires a root classification for every desktop and terminal IPC handler, including listeners', () => {
  const channels = new Set<string>()
  for (const file of ['ipc.ts', 'terminal.ts']) {
    const source = readFileSync(new URL('../' + file, import.meta.url), 'utf8')
    const registration = /ipcMain\.(?:handle|on)\(\s*IpcChannels\.(\w+)/g
    for (const match of source.matchAll(registration)) channels.add(match[1])
  }
  expect([...channels].sort()).toEqual(Object.keys(ipcRootScopes).sort())
})
