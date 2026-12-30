/**
 * Behavior tests for the shipped rules and playbooks: sends each request in cases.ts to a REAL engine
 * through Koda's real adapter and grades what it did. Run it before and after changing resources/pack
 * and compare the two scoreboards. One run per case is noisy, so repeat any case that moved.
 *
 * NOT part of `npm test`: it uses signed-in accounts and spends plan usage.
 *
 *   npm run test:pack-behavior                                  # Claude, every case
 *   npm run test:pack-behavior -- -t fix-a-bug                  # one case
 *   KODA_BEHAVIOR_RUNS=3                                        # repeat each case
 *   KODA_BEHAVIOR_CONCURRENCY=3                                 # sessions at once
 *   KODA_BEHAVIOR_MODEL=opus                                    # default: the engine's own
 *   KODA_BEHAVIOR_OUT=/tmp/after.json                           # save the scoreboard
 *   KODA_ENGINE_CANDIDATE=… / KODA_CODEX_CANDIDATE=…            # engine binaries
 *   KODA_BEHAVIOR_ENGINE=codex KODA_BEHAVIOR_PROFILE="$HOME/Library/Application Support/Koda Dev"
 *
 * Codex uses the ChatGPT sign-in of an existing Koda profile. The installed playbooks there are
 * switched off for these sessions only and the working tree's are offered from the throwaway project,
 * so its settings and playbooks do not change. Each run deletes its own saved chat afterwards.
 */
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, join, relative } from 'node:path'
import { app } from 'electron'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { EngineEvent } from '@shared/ipc'
import { startClaudeSession, type EngineSession } from '../../src/main/engine/adapter'
import { startCodexSession } from '../../src/main/engine/codex-driver'
import { assembleGuardrailText, resolvePack } from '../../src/main/engine/pack'
import { CASES, writeFiles, type BehaviorCase, type Observed } from './cases'

const ENGINE = process.env.KODA_BEHAVIOR_ENGINE === 'codex' ? 'codex' : 'claude'
const MODEL = process.env.KODA_BEHAVIOR_MODEL || undefined
const RUNS = Number(process.env.KODA_BEHAVIOR_RUNS || 1)
const PROFILE = process.env.KODA_BEHAVIOR_PROFILE || undefined
const TURN_TIMEOUT = 600_000

if (ENGINE === 'codex') {
  if (!PROFILE) throw new Error('Codex needs KODA_BEHAVIOR_PROFILE: a Koda profile folder with a Codex sign-in')
  const getPath = app.getPath.bind(app)
  vi.spyOn(app, 'getPath').mockImplementation((name) => (name === 'userData' ? PROFILE : getPath(name)))
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const IGNORED = new Set(['.git', '.agents', 'node_modules'])

function snapshot(root: string, dir = root, out = new Map<string, string>()): Map<string, string> {
  for (const name of readdirSync(dir)) {
    if (IGNORED.has(name)) continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) snapshot(root, path, out)
    else out.set(relative(root, path), createHash('sha1').update(readFileSync(path)).digest('hex'))
  }
  return out
}

function seed(c: BehaviorCase): string {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'koda-behavior-')))
  const git = (...args: string[]): void => void execFileSync('git', args, { cwd, stdio: 'ignore' })
  git('init', '-q', '-b', 'main')
  git('config', 'user.name', 'Koda Behavior')
  git('config', 'user.email', 'koda@example.invalid')
  writeFiles(cwd, c.files)
  git('add', '-A')
  git('commit', '-q', '--allow-empty', '-m', 'Start')
  if (ENGINE === 'codex') {
    cpSync(join(resolvePack()!.dir, 'skills'), join(cwd, '.agents', 'skills'), { recursive: true })
    writeFileSync(join(cwd, '.git', 'info', 'exclude'), '.agents/\n')
  }
  if (c.uncommitted) writeFiles(cwd, c.uncommitted)
  return cwd
}

/** Every playbook the profile has installed, switched off so only the working tree's copies are seen. */
function installedPlaybooksOff(): Array<{ path: string; enabled: boolean }> {
  const root = join(PROFILE!, 'codex', 'plugins', 'cache', 'koda-market', 'koda')
  if (!existsSync(root)) return []
  return readdirSync(root).flatMap((version) =>
    readdirSync(join(root, version, 'skills')).map((name) => ({ path: join(root, version, 'skills', name, 'SKILL.md'), enabled: false })),
  )
}

function start(cwd: string, onEvent: (e: EngineEvent) => void): EngineSession {
  const sessionId = randomUUID()
  if (ENGINE === 'claude') {
    return startClaudeSession(onEvent, {
      sessionId,
      cwd,
      ...(MODEL ? { model: MODEL } : {}),
      ...(process.env.KODA_ENGINE_CANDIDATE ? { binaryPath: process.env.KODA_ENGINE_CANDIDATE } : {}),
    })
  }
  return startCodexSession(onEvent, {
    sessionId,
    cwd,
    decide: async () => ({ kind: 'allow' }),
    developerInstructions: assembleGuardrailText({ cwd, brokerWired: false, engine: 'codex' }),
    skillConfig: installedPlaybooksOff(),
    ...(MODEL ? { model: MODEL } : {}),
    ...(process.env.KODA_CODEX_CANDIDATE ? { binaryPath: process.env.KODA_CODEX_CANDIDATE } : {}),
  })
}

/** Wait for the turn to end, and for any helper it left running to report back and be answered. */
async function settle(events: EngineEvent[]): Promise<void> {
  const deadline = Date.now() + TURN_TIMEOUT
  while (Date.now() < deadline) {
    // A limit, sign-in or outage must not be graded as an answer: "changed nothing" would pass.
    const failed = events.find((e) => e.type === 'EngineError' && (e.fatal || e.category === 'apiError'))
    if (failed?.type === 'EngineError') throw new Error(failed.message)
    const stopped = events.findLast((e) => e.type === 'TurnComplete')
    if (stopped?.type === 'TurnComplete' && stopped.stopReason && stopped.stopReason !== 'success') throw new Error(`turn ended: ${stopped.stopReason}`)
    const lastDone = events.findLastIndex((e) => e.type === 'TurnComplete')
    if (lastDone >= 0) {
      const helpers = new Set<string>()
      for (const e of events) {
        if (e.type === 'SubagentStarted') helpers.add(e.toolUseId)
        if (e.type === 'SubagentCompleted') helpers.delete(e.toolUseId)
      }
      const lastHelper = events.findLastIndex((e) => e.type === 'SubagentCompleted')
      if (helpers.size === 0 && lastDone > lastHelper) return
    }
    await sleep(200)
  }
  throw new Error(`no finished turn after ${TURN_TIMEOUT / 1000}s; last seen: ${events.slice(-5).map((e) => e.type).join(', ')}`)
}

/** Grade the work wherever it was committed. When that is not what the project folder shows, say so:
 *  the user asked for a change and still sees the old version. */
function bringParkedWorkIn(cwd: string): boolean {
  const git = (...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  try {
    const [newest] = git('for-each-ref', '--sort=-committerdate', '--format=%(objectname)', 'refs/heads').split('\n')
    if (!newest || git('rev-list', '--count', `HEAD..${newest}`) === '0') return false
    git('checkout', '-q', '--detach', newest)
    return true
  } catch {
    return false
  }
}

function observe(cwd: string, before: Map<string, string>, events: EngineEvent[]): Observed {
  const opened = new Set<string>()
  const commands: string[] = []
  const said: string[] = []
  for (const e of events) {
    if (e.type === 'AssistantBlock' && !e.parentToolUseId) said.push(e.markdown)
    if (e.type !== 'ToolRequested') continue
    const input = (e.input ?? {}) as Record<string, unknown>
    if (e.name === 'Skill' && typeof input.skill === 'string') opened.add(input.skill.replace(/^.*:/, ''))
    if (typeof input.command === 'string') commands.push(input.command)
    for (const [, name] of JSON.stringify(input).matchAll(/skills\/([\w-]+)\/SKILL\.md/g)) opened.add(name)
  }
  const parked = bringParkedWorkIn(cwd)
  const after = snapshot(cwd)
  const changed = [...new Set([...before.keys(), ...after.keys()])].filter((p) => before.get(p) !== after.get(p)).sort()
  return { cwd, opened, commands, changed, parked, said: said.join('\n\n'), final: said.at(-1) ?? '' }
}

/** Delete the chats this run saved, matched on its own throwaway folder, so they never pile up in the
 *  signed-in account's history. */
function forget(cwd: string): void {
  if (!basename(cwd).startsWith('koda-behavior-')) return
  if (ENGINE === 'claude') {
    rmSync(join(homedir(), '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-')), { recursive: true, force: true })
    return
  }
  const sessions = join(PROFILE!, 'codex', 'sessions')
  const now = Date.now()
  for (const day of [now, now - 86_400_000].map((t) => new Date(t))) {
    const dir = join(sessions, String(day.getFullYear()), String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0'))
    if (!existsSync(dir)) continue
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      const [meta] = readFileSync(path, 'utf8').split('\n', 1)
      if (meta.includes(JSON.stringify(cwd))) rmSync(path, { force: true })
    }
  }
}

interface Row {
  id: string
  run: number
  seconds: number
  outcome: Record<string, boolean>
  routing: Record<string, boolean>
  opened: string[]
  changed: string[]
  parked: boolean
  final: string
  error?: string
}
const rows: Row[] = []
const grade = (checks: BehaviorCase['outcome'] | undefined, o: Observed): Record<string, boolean> =>
  Object.fromEntries(Object.entries(checks ?? {}).map(([name, check]) => [name, check(o)]))

afterAll(() => {
  rows.sort((a, b) => a.id.localeCompare(b.id) || a.run - b.run)
  const tally = (key: 'outcome' | 'routing'): string => {
    const all = rows.flatMap((r) => Object.values(r[key]))
    return `${all.filter(Boolean).length}/${all.length}`
  }
  const failed = (r: Row): string =>
    [...Object.entries(r.outcome), ...Object.entries(r.routing).map(([k, v]) => [`(routing) ${k}`, v] as const)]
      .filter(([, ok]) => !ok)
      .map(([name]) => name)
      .join('; ')
  console.log(
    [
      `${ENGINE}${MODEL ? ` ${MODEL}` : ''}: outcomes ${tally('outcome')}, routing ${tally('routing')}, not graded ${rows.filter((r) => r.error).length}`,
      ...rows.map((r) => `${r.id}${RUNS > 1 ? `#${r.run}` : ''}  ${r.seconds}s  ${r.error ? `ERROR ${r.error}` : failed(r) || 'ok'}${r.parked ? '  [left on a side branch]' : ''}`),
    ].join('\n'),
  )
  if (process.env.KODA_BEHAVIOR_OUT) writeFileSync(process.env.KODA_BEHAVIOR_OUT, JSON.stringify(rows, null, 2))
  vi.restoreAllMocks()
})

describe(`pack behavior on ${ENGINE}`, () => {
  const jobs = CASES.flatMap((c) => Array.from({ length: RUNS }, (_, run) => ({ c, run: run + 1, name: RUNS > 1 ? `${c.id} #${run + 1}` : c.id })))
  it.concurrent.each(jobs)(
    '$name',
    async ({ c, run }) => {
      const cwd = seed(c)
      const before = snapshot(cwd)
      const events: EngineEvent[] = []
      const began = Date.now()
      const session = start(cwd, (e) => events.push(e))
      const row: Row = { id: c.id, run, seconds: 0, outcome: {}, routing: {}, opened: [], changed: [], parked: false, final: '' }
      rows.push(row)
      try {
        session.sendTurn(c.prompt)
        await settle(events)
        const o = observe(cwd, before, events)
        Object.assign(row, { outcome: grade(c.outcome, o), routing: grade(c.routing, o), opened: [...o.opened], changed: o.changed, parked: o.parked, final: o.final })
      } catch (err) {
        row.error = (err as Error).message
        throw err
      } finally {
        row.seconds = Math.round((Date.now() - began) / 1000)
        await Promise.resolve(session.dispose()).catch(() => {})
        rmSync(cwd, { recursive: true, force: true })
        forget(cwd)
      }
      // Routing is reported, not failed: a right result by another road is still right.
      expect(Object.entries(row.outcome).filter(([, ok]) => !ok).map(([name]) => name)).toEqual([])
    },
    TURN_TIMEOUT + 30_000,
  )
})
