/**
 * Claude reports `total_cost_usd` and `modelUsage` as running totals for the whole conversation, not
 * for the turn that just ended. On exit it saves them as a `cost-state` transcript line, and a resumed
 * process carries on from that line (proven live on 2.1.354, 2026-12-21). Everything above the driver
 * sums turns, so the driver has to hand up the difference: summing the totals themselves counted a
 * long chat's whole history again on every turn.
 */
import { closeSync, existsSync, openSync, readSync, fstatSync } from 'node:fs'
import { z } from 'zod'
import { ModelTurnUsageSchema, type ModelTurnUsage } from '@shared/ipc'
import { claudeConversationPaths } from '../session-store'

export const ClaudeTotalsSchema = z.object({ costUsd: z.number(), models: z.array(ModelTurnUsageSchema) })
export type ClaudeTotals = z.infer<typeof ClaudeTotalsSchema>

export const NO_TOTALS: ClaudeTotals = { costUsd: 0, models: [] }

const COST_STATE = '"type":"cost-state"'
const CHUNK = 4 * 1024 * 1024
/** The line sits at the end of a cleanly closed transcript. This bounds the synchronous search when an
 *  older or crashed engine left none, or left one far back. */
const MAX_SEARCH = 256 * 1024 * 1024

/** The totals a resumed engine will start from: its last saved line, or zero when it never saved one.
 *  `undefined` means the file could not answer, so the caller must not guess. */
export function savedClaudeTotals(cwd: string, sessionId: string): ClaudeTotals | undefined {
  const path = claudeConversationPaths(cwd, sessionId).find((p) => existsSync(p))
  return path ? readClaudeTotals(path) : NO_TOTALS
}

export function readClaudeTotals(path: string, maxSearch = MAX_SEARCH): ClaudeTotals | undefined {
  let fd: number | undefined
  try {
    fd = openSync(path, 'r')
    const size = fstatSync(fd).size
    const floor = Math.max(0, size - maxSearch)
    // The start of the chunk after this one, so a marker cut by the boundary is still found.
    let tail: Buffer = Buffer.alloc(0)
    for (let end = size; end > floor; ) {
      const start = Math.max(floor, end - CHUNK)
      const chunk = Buffer.alloc(end - start)
      readSync(fd, chunk, 0, chunk.length, start)
      const window = Buffer.concat([chunk, tail])
      for (let at = window.lastIndexOf(COST_STATE); at !== -1; at = at > 0 ? window.lastIndexOf(COST_STATE, at - 1) : -1) {
        const totals = parseLineAt(fd, start + at, size)
        if (totals) return totals
      }
      tail = chunk.subarray(0, COST_STATE.length - 1)
      end = start
    }
    return floor === 0 ? NO_TOTALS : undefined
  } catch {
    return undefined
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

/** Parse the line whose first key is the marker at `at`. Conversation text that quotes the marker is
 *  not a line start, so it is rejected here rather than trusted as a total. */
function parseLineAt(fd: number, at: number, size: number): ClaudeTotals | null {
  const lineStart = at - 1
  if (lineStart < 0) return null
  const head = Buffer.alloc(lineStart === 0 ? 1 : 2)
  readSync(fd, head, 0, head.length, lineStart === 0 ? 0 : lineStart - 1)
  if (head.toString('latin1') !== (lineStart === 0 ? '{' : '\n{')) return null
  const raw = Buffer.alloc(Math.min(256 * 1024, size - lineStart))
  readSync(fd, raw, 0, raw.length, lineStart)
  const newline = raw.indexOf(10)
  try {
    const line = JSON.parse(raw.subarray(0, newline === -1 ? raw.length : newline).toString('utf8'))
    if (typeof line.totalCostUSD !== 'number') return null
    return { costUsd: line.totalCostUSD, models: extractModelUsage(line.modelUsage) ?? [] }
  } catch {
    return null
  }
}

/** Where a resumed conversation's next turn counts from. Normally that is what Koda last reported: a
 *  turn cut off before its `result` is already in the engine's saved totals, and starting there instead
 *  would lose its cost. A crashed engine saves nothing, resumes from an older line, and so sits below
 *  what Koda reported; then its own line is the only safe start. */
export function resumeBaseline(
  saved: ClaudeTotals | undefined,
  reported: ClaudeTotals | undefined,
): ClaudeTotals | undefined {
  return saved && reported && saved.costUsd >= reported.costUsd ? reported : saved
}

/** What one turn added. Totals that went down mean the engine started over, so all of `now` is new. */
export function usageSince(before: ClaudeTotals, now: ClaudeTotals): ClaudeTotals {
  const from = now.costUsd < before.costUsd ? NO_TOTALS : before
  const models = now.models.flatMap((m) => {
    const prior = from.models.find((p) => p.model === m.model)
    if (!prior) return [m]
    const added: ModelTurnUsage = {
      model: m.model,
      costUsd: Math.max(0, m.costUsd - prior.costUsd),
      inputTokens: Math.max(0, m.inputTokens - prior.inputTokens),
      outputTokens: Math.max(0, m.outputTokens - prior.outputTokens),
      cacheReadTokens: Math.max(0, m.cacheReadTokens - prior.cacheReadTokens),
      cacheCreationTokens: Math.max(0, m.cacheCreationTokens - prior.cacheCreationTokens),
    }
    const touched = added.costUsd + added.inputTokens + added.outputTokens + added.cacheReadTokens + added.cacheCreationTokens > 0
    return touched ? [added] : []
  })
  return { costUsd: now.costUsd - from.costUsd, models }
}

/**
 * Per-model usage from the engine's `result.modelUsage` (a Record keyed by model id).
 * Each entry carries its own cost + token split — flattened to an array the store folds into the
 * session's running by-model totals. Zero-usage entries (a model listed but never actually used) are dropped so they don't clutter the breakdown. Model ids pass through opaquely.
 *
 * Exported because the one-shot turns Koda spawns outside a session (the Library's ask) read the same
 * `--output-format json` envelope on their way into the same daily rollup. One reader, so a second
 * copy cannot drift from the shape the driver actually receives.
 */
export function extractModelUsage(modelUsage: unknown): ModelTurnUsage[] | undefined {
  if (!modelUsage || typeof modelUsage !== 'object') return undefined
  const n = (v: unknown) => (typeof v === 'number' ? v : 0)
  const out: ModelTurnUsage[] = []
  for (const [model, raw] of Object.entries(modelUsage as Record<string, unknown>)) {
    if (!raw || typeof raw !== 'object') continue
    const m = raw as Record<string, unknown>
    const entry = {
      model,
      costUsd: n(m.costUSD),
      inputTokens: n(m.inputTokens),
      outputTokens: n(m.outputTokens),
      cacheReadTokens: n(m.cacheReadInputTokens),
      cacheCreationTokens: n(m.cacheCreationInputTokens),
    }
    const touched =
      entry.costUsd > 0 ||
      entry.inputTokens > 0 ||
      entry.outputTokens > 0 ||
      entry.cacheReadTokens > 0 ||
      entry.cacheCreationTokens > 0
    if (touched) out.push(entry)
  }
  return out.length ? out : undefined
}
