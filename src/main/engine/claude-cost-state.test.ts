import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { NO_TOTALS, readClaudeTotals, resumeBaseline, usageSince, type ClaudeTotals } from './claude-cost-state'

const dir = mkdtempSync(join(tmpdir(), 'koda-cost-state-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const state = (cost: number) =>
  JSON.stringify({ type: 'cost-state', sessionId: 's', totalCostUSD: cost, modelUsage: { 'claude-opus-5-6': { outputTokens: 7, costUSD: cost } } })
const filler = (bytes: number) => JSON.stringify({ type: 'user', text: 'x'.repeat(bytes) })
function transcript(name: string, lines: string[]): string {
  const path = join(dir, name)
  writeFileSync(path, lines.join('\n') + '\n')
  return path
}

describe('saved Claude totals', () => {
  it('reads the last saved line, including one far from the end', () => {
    expect(readClaudeTotals(transcript('last', [state(1), filler(10), state(2)]))).toMatchObject({
      costUsd: 2,
      models: [{ model: 'claude-opus-5-6', outputTokens: 7, costUsd: 2 }],
    })
    expect(readClaudeTotals(transcript('far', [state(3), filler(9 * 1024 * 1024)]))?.costUsd).toBe(3)
    expect(readClaudeTotals(transcript('first', [state(4)]))?.costUsd).toBe(4)
  })

  it('finds a marker cut by a read boundary', () => {
    const chunk = 4 * 1024 * 1024
    for (const shift of [0, 1, 8, 15, 19]) {
      const line = state(5)
      const overhead = filler(0).length + 1
      const path = transcript(`cut-${shift}`, [filler(50), line, filler(chunk - line.length - 1 - overhead + shift)])
      expect(readClaudeTotals(path)?.costUsd).toBe(5)
    }
  })

  it('ignores conversation text that quotes a saved line', () => {
    const quoted = JSON.stringify({ type: 'user', nested: JSON.parse(state(99)) })
    expect(readClaudeTotals(transcript('quoted', [state(1), quoted]))?.costUsd).toBe(1)
  })

  it('separates never-saved from could-not-look', () => {
    expect(readClaudeTotals(transcript('none', [filler(10)]))).toEqual(NO_TOTALS)
    expect(readClaudeTotals(transcript('bounded', [state(1), filler(5000)]), 1000)).toBeUndefined()
    expect(readClaudeTotals(join(dir, 'missing'))).toBeUndefined()
  })
})

describe('usageSince', () => {
  const totals = (costUsd: number, outputTokens: number, model = 'claude-opus-5-6'): ClaudeTotals => ({
    costUsd,
    models: [{ model, costUsd, inputTokens: 0, outputTokens, cacheReadTokens: 0, cacheCreationTokens: 0 }],
  })

  it('subtracts per model and keeps a model that is new this turn whole', () => {
    const now = { costUsd: 4, models: [...totals(3, 30).models, ...totals(1, 5, 'claude-haiku-5-5').models] }
    const added = usageSince(totals(2, 20), now)
    expect(added.costUsd).toBe(2)
    expect(added.models.map((m) => [m.model, m.costUsd, m.outputTokens])).toEqual([
      ['claude-opus-5-6', 1, 10],
      ['claude-haiku-5-5', 1, 5],
    ])
  })

  it('resumes from what was reported, so a turn cut off before its result is still counted', () => {
    const next = totals(7, 70)
    // $4 reported, $6 saved: the $2 in between was spent in a turn that never finished.
    expect(usageSince(resumeBaseline(totals(6, 60), totals(4, 40))!, next).costUsd).toBe(3)
    // A crash saved nothing after $4, so the engine itself restarts there.
    expect(resumeBaseline(totals(4, 40), totals(6, 60))).toEqual(totals(4, 40))
    expect(resumeBaseline(totals(4, 40), undefined)).toEqual(totals(4, 40))
    expect(resumeBaseline(undefined, totals(4, 40))).toBeUndefined()
  })

  it('counts everything when the engine started over', () => {
    expect(usageSince(totals(9, 90), totals(1, 10))).toEqual(totals(1, 10))
  })
})
