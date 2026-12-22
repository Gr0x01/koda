import { afterEach, describe, expect, it, vi } from 'vitest'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { loadTodayApiSpend, loadUsageHistory, recordApiTokens, recordTurnUsage } from './usage-history'
import { log } from '../logger'

const historyFile = join(tmpdir(), 'koda-usage-history.json')
const backupFile = `${historyFile}.corrupt.bak`

async function flushWrites(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(historyFile, { force: true })
  rmSync(backupFile, { force: true })
})

describe('usage history integrity', () => {
  it('preserves an unreadable 90-day record instead of replacing it on the next turn', async () => {
    const original = '{"version":1,"days":{"2026-05-12": broken'
    writeFileSync(historyFile, original)
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})

    recordTurnUsage(undefined, 1.25)
    await flushWrites()

    expect(readFileSync(historyFile, 'utf8')).toBe(original)
    expect(readFileSync(backupFile, 'utf8')).toBe(original)
    expect(warn.mock.calls.some(([, message]) => String(message).includes('preserving it'))).toBe(true)
  })

  it('still creates history normally on first use', async () => {
    recordTurnUsage(undefined, 1.25)
    await flushWrites()

    expect(existsSync(historyFile)).toBe(true)
    expect(loadUsageHistory()).toMatchObject([{ costUsd: 1.25, turns: 1 }])
  })
})

describe('API spend', () => {
  it('counts only API-key activity, with independent priced and unpriced usage per provider', async () => {
    recordTurnUsage(undefined, 2, 'claude')
    recordTurnUsage(undefined, 0.25, 'claude', true)
    recordApiTokens('codex', {
      model: 'gpt-6.2-sol',
      inputTokens: 10_000,
      cacheReadTokens: 90_000,
      cacheCreationTokens: 1_000,
      outputTokens: 1_000,
    })
    recordApiTokens('codex', {
      model: 'unknown-model',
      inputTokens: 100,
      cacheReadTokens: 20,
      cacheCreationTokens: 0,
      outputTokens: 5,
    })

    const spend = await loadTodayApiSpend()
    expect(spend.claude).toEqual({ costUsd: 0.25, unpricedTokens: 0 })
    expect(spend.codex?.costUsd).toBeCloseTo(0.0415, 10)
    expect(spend.codex?.unpricedTokens).toBe(125)
    expect(loadUsageHistory()[0].costUsd).toBe(2.25)
  })

  it('uses Claude’s per-model reported cost when the turn total is absent', async () => {
    recordTurnUsage([{
      model: 'unlisted-claude-model',
      costUsd: 0.15,
      inputTokens: 100,
      cacheReadTokens: 20,
      cacheCreationTokens: 0,
      outputTokens: 5,
    }], undefined, 'claude', true)

    expect(await loadTodayApiSpend()).toEqual({ claude: { costUsd: 0.15, unpricedTokens: 0 } })
  })

  it('leaves API usage unpriced when measured tokens have no published rate', async () => {
    recordApiTokens('codex', {
      model: '',
      inputTokens: 8,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
      outputTokens: 2,
    })

    expect(await loadTodayApiSpend()).toEqual({ codex: { costUsd: null, unpricedTokens: 10 } })
  })
})
