import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { IpcChannels } from '@shared/channels'
import { registerWindow, unregisterWindow } from '../window-registry'
import { archiveSession, purgeProjectSessions, saveProjectSessions } from '../session-store'

vi.mock('../remote-control', () => ({
  initRemoteControl: () => {}, disposeRemoteControl: async () => {}, remoteStatusWatchHooks: () => ({}),
  registerRemoteIpcHandlers: () => {},
}))

const roots = [0, 1, 2].map(() => mkdtempSync(join(tmpdir(), 'koda-session-roots-')))
const a = { __win: { id: 76141 }, once: vi.fn(), removeListener: vi.fn() }
const b = { __win: { id: 76142 } }
let ipc: typeof import('../ipc')
let invoke: (channel: string, sender: unknown, ...args: unknown[]) => Promise<unknown>

beforeAll(async () => {
  for (const [index, sender] of [a, b].entries()) {
    registerWindow({ ...sender.__win, isDestroyed: () => false, webContents: { send: vi.fn() } } as never, roots[index])
  }
  ipc = await import('../ipc')
  ipc.registerIpcHandlers()
  invoke = (await import('electron' as string)).invokeIpc
})

afterAll(async () => {
  unregisterWindow(a.__win.id)
  unregisterWindow(b.__win.id)
  await ipc.disposeEngineSessions()
  for (const root of roots) {
    purgeProjectSessions(root)
    rmSync(root, { recursive: true, force: true })
  }
})

it('preserves a recorded checkout through a cold restore and rejects a different window or fabricated snapshot', async () => {
  const row = { id: 'legacy-isolation', label: 'Legacy', cwd: roots[2], items: [] }
  const hot = { version: 3 as const, activeId: row.id, sessions: [row] }
  expect(saveProjectSessions(roots[0], hot)).toBe(true)
  expect(archiveSession(roots[0], hot, row, row.id)).toBe(true)
  expect(await invoke(IpcChannels.archivedSave, a, [{ ...row, cwd: roots[0], archivedAt: Date.now() }])).toBe(false)
  expect(await invoke(IpcChannels.archivedLoadBody, a, row.id)).toEqual([])
  expect(await invoke(IpcChannels.archivedSave, a, [])).toBe(true)
  expect(await invoke(IpcChannels.sessionsSave, a, hot)).toBe(true)
  expect(ipc.getEngineSessions().sessionWorkspaceForProject(row.id, roots[0])).toBe(roots[2])
  await expect(invoke(IpcChannels.fsDiffFile, b, { path: 'test', sessionId: row.id })).rejects.toThrow(/belong/)
  await expect(invoke(IpcChannels.sendTurn, b, { text: 'hello', sessionId: row.id })).rejects.toThrow(/belong/)
  await expect(invoke(IpcChannels.startSession, b, { sessionId: row.id, cwd: roots[2] })).rejects.toThrow(/belong/)
  await expect(invoke(IpcChannels.fsDiffFile, a, { path: 'test', sessionId: 'missing' })).rejects.toThrow(/belong/)
  const forged = { ...row, id: 'forged', cwd: roots[1] }
  expect(await invoke(IpcChannels.sessionsSave, a, { ...hot, sessions: [forged] })).toBe(false)
  expect(await invoke(IpcChannels.archivedSave, a, [{ ...forged, archivedAt: Date.now() }])).toBe(false)
})

it('runs a Library ask only on the sending project’s chat and preserves the no-chat fallback', async () => {
  const row = { id: 'cold-library-chat', label: 'Cold', cwd: roots[2], engineId: 'codex' as const, items: [] }
  expect(saveProjectSessions(roots[0], { version: 3, activeId: row.id, sessions: [row] })).toBe(true)
  const runner = vi.spyOn(ipc.getEngineSessions(), 'libraryAskRunner').mockImplementation(() => {
    throw new Error('runner selected')
  })
  try {
    const request = { question: 'Where is it?', sessionId: row.id }
    await expect(invoke(IpcChannels.libraryAsk, a, request)).rejects.toThrow('runner selected')
    expect(runner).toHaveBeenLastCalledWith('codex')
    runner.mockClear()
    await expect(invoke(IpcChannels.libraryAsk, b, request)).rejects.toThrow(/belong/)
    expect(runner).not.toHaveBeenCalled()
    await expect(invoke(IpcChannels.libraryAsk, a, { question: request.question })).rejects.toThrow('runner selected')
    expect(runner).toHaveBeenLastCalledWith(undefined)
  } finally {
    runner.mockRestore()
  }
})
