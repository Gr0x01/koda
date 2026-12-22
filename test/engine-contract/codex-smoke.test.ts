/**
 * Codex engine contract smoke test — drives a CANDIDATE `codex` build through Koda's REAL driver
 * (src/main/engine/codex-driver.ts) and asserts the app-server seams that break silently on a version
 * bump. This is the gate that lets us re-bundle a new Codex engine with confidence — the analog of
 * smoke.test.ts for the second engine.
 *
 * Codex bills to a ChatGPT OAuth login it can't do headlessly, so CI vets with an OpenAI API key instead:
 * buildEngineEnv (the chokepoint) maps { apiMode, apiKey } → OPENAI_API_KEY. The suite SKIPS unless
 * OPENAI_API_KEY is set, so `npm run test:engine-contract` (Claude, ANTHROPIC_API_KEY) never trips it.
 *
 *   OPENAI_API_KEY=sk-… npm run test:engine-contract-codex                          # bundled/dev codex
 *   OPENAI_API_KEY=sk-… KODA_CODEX_CANDIDATE=/tmp/codex npm run test:engine-contract-codex   # a candidate
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { app } from 'electron'
import type { EngineEvent, ResumeCursor } from '@shared/ipc'
import type { EngineSession } from '../../src/main/engine/adapter'
import { codexThreadId, startCodexSession } from '../../src/main/engine/codex-driver'
import { resolveEnginePath } from '../../src/main/engine/binary'
import { buildEngineEnv } from '../../src/main/engine/env'

/**
 * Authenticate the isolated CODEX_HOME with an API-key login. Codex's app-server IGNORES OPENAI_API_KEY in
 * the environment for auth (getAuthStatus → authMethod:null) — an api-key login must be WRITTEN into
 * CODEX_HOME via `codex login --with-api-key` (key on stdin). This is the CI auth path (no ChatGPT OAuth
 * headless); `buildEngineEnv({engineId:'codex'})` supplies CODEX_HOME and strips the ambient env key.
 */
function loginCodexWithApiKey(apiKey: string, profile: string): void {
  const bin = CANDIDATE ?? resolveEnginePath({ binaryName: 'codex' }).path
  const env = buildEngineEnv(process.env, { engineId: 'codex' })
  const home = env.CODEX_HOME as string
  expect(home).toBe(join(profile, 'codex'))
  mkdirSync(home, { recursive: true })
  execFileSync(bin, ['login', '--with-api-key'], { input: apiKey, env, stdio: ['pipe', 'ignore', 'ignore'] })
}

const CANDIDATE = process.env.KODA_CODEX_CANDIDATE || undefined
const API_KEY = process.env.OPENAI_API_KEY || undefined

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Collects the driver's normalized event stream and lets a check await a specific event. */
class Harness {
  readonly events: EngineEvent[] = []
  readonly session: EngineSession
  constructor(sessionId: string, cwd: string, resumeCursor?: ResumeCursor) {
    this.session = startCodexSession((e) => this.events.push(e), {
      sessionId,
      cwd,
      resumeCursor,
      // The file-read probe runs inside the normal read-only sandbox. Never grant escalation.
      decide: async () => ({ kind: 'deny' }),
      ...(CANDIDATE ? { binaryPath: CANDIDATE } : {}),
      ...(API_KEY ? { env: { apiMode: true, apiKey: API_KEY } } : {}),
    })
  }
  async waitFor(
    match: (e: EngineEvent) => boolean,
    { from = 0, timeout = 90_000, label = 'event' }: { from?: number; timeout?: number; label?: string } = {},
  ): Promise<{ event: EngineEvent; index: number }> {
    const t0 = Date.now()
    while (Date.now() - t0 < timeout) {
      // A retryable engine warning may precede success. Diagnose it only when the turn actually fails.
      for (let i = from; i < this.events.length; i++) {
        const event = this.events[i]
        if (event.type === 'EngineError' && (event.fatal || event.category === 'resumeMiss')) throw new Error(`awaiting ${label}: ${event.message}`)
        if (event.type === 'TurnComplete' && event.stopReason) {
          const messages = this.events.slice(from, i).flatMap(e => e.type === 'EngineError' ? [e.message] : [])
          throw new Error(`awaiting ${label}: ${event.stopReason} ${messages.join(' | ')}`)
        }
        if (match(event)) return { event, index: i }
      }
      await sleep(100)
    }
    throw new Error(`timed out (${timeout}ms) awaiting ${label}; last seen: ${this.events.slice(-6).map((e) => e.type).join(', ')}`)
  }
  async runTurn(text: string, timeout = 120_000): Promise<EngineEvent[]> {
    const from = this.events.length
    this.session.sendTurn(text)
    const { index } = await this.waitFor((e) => e.type === 'TurnComplete', { from, timeout, label: 'TurnComplete' })
    return this.events.slice(from, index + 1)
  }
}

const has = (events: EngineEvent[], type: EngineEvent['type']): boolean => events.some((e) => e.type === type)

const blockText = (events: EngineEvent[]): string =>
  events
    .filter((e): e is Extract<EngineEvent, { type: 'AssistantBlock' }> => e.type === 'AssistantBlock')
    .map((e) => e.markdown)
    .join('\n')
    .toUpperCase()

describe.skipIf(!API_KEY)('codex engine contract', () => {
  const sessionId = randomUUID()
  const memoryWord = randomUUID()
  let profile: string
  let cwd: string
  let h: Harness
  let firstTurn: EngineEvent[]
  let firstComplete: Extract<EngineEvent, { type: 'TurnComplete' }> | undefined

  beforeAll(async () => {
    // Seed the isolated CODEX_HOME with an api-key login before any codex spawn (env key alone is ignored).
    // Codex refuses to create helper aliases under the system temp directory. Give this suite
    // its own private app profile under the user's home, as it has in an installed Koda.
    profile = mkdtempSync(join(homedir(), '.koda-contract-'))
    const getPath = app.getPath.bind(app)
    vi.spyOn(app, 'getPath').mockImplementation(name => name === 'userData' ? profile : getPath(name))
    loginCodexWithApiKey(API_KEY!, profile)
    cwd = mkdtempSync(join(tmpdir(), 'koda-codex-contract-'))
    h = new Harness(sessionId, cwd)
    firstTurn = await h.runTurn(
      `Remember this verification code for later in the conversation: ${memoryWord}. Reply with exactly PONG.`,
      180_000,
    )
    firstComplete = firstTurn.find((e) => e.type === 'TurnComplete') as Extract<EngineEvent, { type: 'TurnComplete' }>
  }, 240_000)

  afterAll(async () => {
    try {
      await h?.session.dispose()
    } finally {
      vi.restoreAllMocks()
      if (profile) rmSync(profile, { recursive: true, force: true })
      if (cwd) rmSync(cwd, { recursive: true, force: true })
    }
  })

  it('Check 1 — init: SessionStarted carries a model', () => {
    const started = firstTurn.find((e) => e.type === 'SessionStarted') as
      | Extract<EngineEvent, { type: 'SessionStarted' }>
      | undefined
    expect(started, 'SessionStarted in the opening stream').toBeTruthy()
    expect(started!.sessionId).toBe(sessionId)
    expect(typeof started!.model).toBe('string')
    expect(started!.model.length).toBeGreaterThan(0)
  })

  it('Check 2 — turn streaming: AssistantDelta → AssistantBlock(PONG) → TurnComplete', () => {
    expect(has(firstTurn, 'AssistantDelta'), 'at least one streamed delta').toBe(true)
    expect(blockText(firstTurn)).toContain('PONG')
    // Codex maps a SUCCESSFUL turn's stopReason to undefined (normalizeTurnStatus); only failures set
    // `error_*`. So the success contract is "not an error code", i.e. undefined here — not truthy.
    expect(firstComplete?.stopReason).toBeUndefined()
  })

  it('Check 3 — usage: TurnComplete reports a sane context', () => {
    const ctx = firstComplete?.context
    expect(ctx, 'TurnComplete.context present').toBeTruthy()
    expect(ctx!.contextTokens).toBeGreaterThan(0)
    if (typeof ctx!.contextWindow === 'number') {
      expect(ctx!.contextTokens).toBeLessThan(ctx!.contextWindow)
    }
  })

  it('Check 4 — interrupt: the turn aborts but the process stays usable', async () => {
    const from = h.events.length
    h.session.sendTurn('Count slowly from 1 to 100, one number per line.')
    await h.waitFor((e) => e.type === 'AssistantDelta', { from, timeout: 90_000, label: 'AssistantDelta (count)' })
    h.session.interrupt()
    await h.waitFor((e) => e.type === 'TurnComplete', { from, timeout: 90_000, label: 'TurnComplete (interrupted)' })
    // A fresh answer from the same process proves both recovery and working shell tools.
    // Only the file carries the nonce, so a model cannot echo the prompt to pass.
    const nonce = randomUUID()
    writeFileSync(join(cwd, 'contract-proof.txt'), nonce + '\n')
    const turn = await h.runTurn('Run `cat contract-proof.txt` in the current directory and reply with its contents.')
    expect(turn.some(e => e.type === 'ToolResult' && !e.isError && e.output.includes(nonce))).toBe(true)
    expect(blockText(turn)).toContain(nonce.toUpperCase())
  })

  it('Check 5 — two collaboration children stay nested and cannot complete the parent turn early', async () => {
    const turn = await h.runTurn(
      'Start exactly two subagents before waiting for either one. Give one the bounded task “reply ' +
        'with ALPHA” and the other “reply with BETA”. After both are running, wait for both, then ' +
        'reply with exactly SYNTHESIZED.',
      180_000,
    )
    const started = turn.filter(
      (event): event is Extract<EngineEvent, { type: 'SubagentStarted' }> => event.type === 'SubagentStarted',
    )
    const completed = turn.filter(
      (event): event is Extract<EngineEvent, { type: 'SubagentCompleted' }> => event.type === 'SubagentCompleted',
    )
    const nestedAnswers = turn.filter(
      (event): event is Extract<EngineEvent, { type: 'AssistantBlock' }> =>
        event.type === 'AssistantBlock' && Boolean(event.parentToolUseId),
    )
    const parentAnswers = turn.filter(
      (event): event is Extract<EngineEvent, { type: 'AssistantBlock' }> =>
        event.type === 'AssistantBlock' && !event.parentToolUseId,
    )

    expect(started).toHaveLength(2)
    expect(completed).toHaveLength(2)
    // Nesting is the wire contract; concurrency is the model's choice. Codex 0.148+ sometimes runs
    // the two children back-to-back, so assert each child completes after ITS OWN start (and, via
    // the runTurn slice, before the parent's TurnComplete) — not that both start before either ends.
    for (const completion of completed) {
      const startIndex = turn.findIndex(
        (event) => event.type === 'SubagentStarted' && event.toolUseId === completion.toolUseId,
      )
      expect(startIndex, `SubagentStarted for ${completion.toolUseId}`).toBeGreaterThanOrEqual(0)
      expect(turn.indexOf(completion)).toBeGreaterThan(startIndex)
    }
    expect(completed.every((event) => event.taskId && event.resultText && !event.isError)).toBe(true)
    expect(nestedAnswers.length).toBeGreaterThanOrEqual(2)
    const childResults = completed.map((event) => event.resultText).join('\n').toUpperCase()
    expect(childResults).toContain('ALPHA')
    expect(childResults).toContain('BETA')
    expect(parentAnswers.map((event) => event.markdown).join('\n').toUpperCase()).toContain('SYNTHESIZED')
    expect(turn.filter((event) => event.type === 'TurnComplete')).toHaveLength(1)
  }, 210_000)

  it('Check 6 — a new process resumes the same thread with its earlier context', async () => {
    const cursor = h.events.filter(e => e.type === 'ResumeCursorUpdated').at(-1)?.cursor
    const threadId = codexThreadId(cursor)
    expect(cursor?.resumable).toBe(true)
    expect(threadId).toBeTruthy()
    await h.session.dispose()
    h = new Harness(sessionId, cwd, cursor)
    const turn = await h.runTurn('Reply with the verification code from my first message. Use no tools.')
    expect(has(turn, 'SessionStarted')).toBe(true)
    expect(has(turn, 'ToolRequested')).toBe(false)
    expect(blockText(turn)).toContain(memoryWord.toUpperCase())
    expect(codexThreadId(turn.filter(e => e.type === 'ResumeCursorUpdated').at(-1)?.cursor)).toBe(threadId)
  }, 150_000)
})
