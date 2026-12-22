/**
 * Rates and cost arithmetic for scanned whole-subscription usage (usage-wave U2).
 *
 * Koda-driven turns carry the engine's own measured cost and never come here. Scanned outside-Koda
 * buckets (usage-scan.ts) arrive as bare token counts, so pricing them needs a rate per model. Rates
 * resolve in citation order:
 *   1. `tableRated` — LiteLLM's public price table (the same file ccusage and T3 Code price
 *      against), fetched at most daily and cached on disk, so price drift corrects itself.
 *   2. `published` — the named rates in `shared/model-pricing.ts` when the table lacks the model
 *      or the network never cooperated.
 *   3. `unpriced` — tokens count, dollars never render. `costUsd` is null, not zero, so a consumer
 *      cannot sum an unpriced bucket into a total by accident.
 * Every priced figure stays a measured fact times a citable rate — no projection, no estimate. The
 * provenance record says which citation the user is looking at and how old it is; the UI renders it.
 */
import { app } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../atomic-write'
import {
  publishedRate,
  CACHE_READ_MULTIPLIER,
  CACHE_WRITE_MULTIPLIER,
  CACHE_WRITE_1H_MULTIPLIER,
  PROMPT_TIERS,
  type PromptTier,
} from '@shared/model-pricing'
import { log } from '../logger'
import type { PricedScanBucket, RatesProvenance, ScanCostSource } from '@shared/ipc'
import type { ScanBucket } from './usage-scan'

/** USD per single token (LiteLLM's own unit — no per-MTok conversion to mix up). */
export interface TokenRates {
  input: number
  output: number
  cacheRead: number
  cacheCreation: number
  /** The 1-hour cache write. Only Claude reports one. */
  cacheCreation1h: number
}
export interface RatePerToken extends TokenRates {
  /** The second tier for a request whose prompt exceeds `overTokens`, when the model has one. */
  longPrompt?: TokenRates & { overTokens: PromptTier }
}

// The wire shapes (PricedScanBucket, RatesProvenance, ScanCostSource) live in shared/ipc.ts —
// this module fills the pricing fields the scanner's buckets lack.
export type { RatesProvenance, ScanCostSource } from '@shared/ipc'

export const LITELLM_URL =
  'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json'
const RATES_TTL_MS = 24 * 60 * 60 * 1000
const FETCH_TIMEOUT_MS = 10_000

// v3 added the 1-hour write rate and OpenAI's 272K tier; an older cache would keep pricing without them
// until its TTL ran out.
type StoredRates = { version: 3; fetchedAt: number; rates: Record<string, RatePerToken> }

function filePath(): string {
  return join(app.getPath('userData'), 'koda-usage-rates.json')
}

function finite(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null
}

/** LiteLLM publishes both `claude-opus-5` and `anthropic/claude-opus-5`; keys resolve bare. */
function normalizeTableKey(name: string): string {
  const slash = name.lastIndexOf('/')
  return (slash >= 0 ? name.slice(slash + 1) : name).trim().toLowerCase()
}

/**
 * Providers whose prefixed rows may stand in for a model's real list price. Everything else —
 * azure/, bedrock/, openrouter/, replicate/, vercel_ai_gateway/, regional gov-cloud variants — is
 * a RESELLER rate for the same bare name, and the live table carries dozens of those at up to 3x
 * the first-party price (verified 2026-08-21). Skipping them beats last-write-wins roulette.
 */
const FIRST_PARTY_PREFIXES = new Set(['anthropic', 'openai'])

/** One tier's rates. `suffix` is LiteLLM's name for a prompt-length tier, empty for the base one. */
function tokenRates(entry: Record<string, unknown>, suffix = ''): TokenRates | null {
  const input = finite(entry[`input_cost_per_token${suffix}`])
  const output = finite(entry[`output_cost_per_token${suffix}`])
  if (input === null || output === null) return null
  return {
    input,
    output,
    cacheRead: finite(entry[`cache_read_input_token_cost${suffix}`]) ?? input,
    cacheCreation: finite(entry[`cache_creation_input_token_cost${suffix}`]) ?? input,
    cacheCreation1h:
      finite(entry[`cache_creation_input_token_cost_above_1hr${suffix}`]) ?? input * CACHE_WRITE_1H_MULTIPLIER,
  }
}

/**
 * Project the LiteLLM document into rates. Entries missing either base rate are dropped whole: a
 * half-priced model would silently under-report, which is worse than unpriced. Absent cache rates
 * default to the plain input rate (harmless for providers that do not discount cache reads).
 * Collisions resolve deterministically: an unprefixed key always beats a prefixed one, and only
 * first-party prefixes participate at all, so document order can never change a price.
 */
export function parseRateTable(document: unknown): Record<string, RatePerToken> {
  const rates: Record<string, RatePerToken> = {}
  const fromUnprefixed = new Set<string>()
  if (typeof document !== 'object' || document === null) return rates
  for (const [name, raw] of Object.entries(document as Record<string, unknown>)) {
    if (typeof raw !== 'object' || raw === null) continue
    const slash = name.indexOf('/')
    const provider = slash >= 0 ? name.slice(0, slash).toLowerCase() : null
    if (provider !== null && !FIRST_PARTY_PREFIXES.has(provider)) continue
    const entry = raw as Record<string, unknown>
    const base = tokenRates(entry)
    if (!base) continue
    const bare = normalizeTableKey(name)
    if (provider !== null && fromUnprefixed.has(bare)) continue
    if (provider === null) fromUnprefixed.add(bare)
    rates[bare] = base
    for (const overTokens of PROMPT_TIERS) {
      const long = tokenRates(entry, `_above_${overTokens / 1000}k_tokens`)
      if (long) rates[bare].longPrompt = { ...long, overTokens }
    }
  }
  return rates
}

export interface RateTable {
  rates: Record<string, RatePerToken>
  provenance: RatesProvenance
}

function readStored(): StoredRates | null {
  try {
    const p = JSON.parse(readFileSync(filePath(), 'utf8'))
    if (p && typeof p === 'object' && p.version === 3 && typeof p.fetchedAt === 'number' && p.rates && typeof p.rates === 'object')
      return p as StoredRates
  } catch {
    // Missing or corrupt cache is just "no table yet"; the named local rates keep pricing.
  }
  return null
}

function provenance(status: RatesProvenance['status'], stored: StoredRates | null): RatesProvenance {
  return {
    status,
    source: 'LiteLLM model_prices_and_context_window.json',
    fetchedAt: stored?.fetchedAt ?? null,
    knownModels: stored ? Object.keys(stored.rates).length : 0,
  }
}

let inFlight: Promise<RateTable> | null = null

/**
 * The current rate table: disk cache under a day old wins outright, otherwise one bounded refetch,
 * otherwise whatever older cache exists, otherwise an empty table marked unavailable. Concurrent
 * callers share one refresh. `fetchImpl` is the test seam.
 */
export function loadRateTable(fetchImpl: typeof fetch = fetch): Promise<RateTable> {
  if (inFlight) return inFlight
  const job = (async (): Promise<RateTable> => {
    const stored = readStored()
    if (stored && Date.now() - stored.fetchedAt < RATES_TTL_MS)
      return { rates: stored.rates, provenance: provenance('fresh', stored) }
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
      const response = await fetchImpl(LITELLM_URL, { signal: controller.signal })
      clearTimeout(timer)
      if (!response.ok) throw new Error(`rate table fetch returned ${response.status}`)
      const rates = parseRateTable(await response.json())
      if (Object.keys(rates).length === 0) throw new Error('rate table parsed to zero models')
      const next: StoredRates = { version: 3, fetchedAt: Date.now(), rates }
      try {
        writeFileAtomic(filePath(), JSON.stringify(next))
      } catch (err) {
        log.warn('usage', 'rate table cache write failed', err instanceof Error ? err.message : err)
      }
      return { rates, provenance: provenance('fresh', next) }
    } catch (err) {
      log.warn('usage', 'rate table refresh failed', err instanceof Error ? err.message : err)
      if (stored) return { rates: stored.rates, provenance: provenance('cached', stored) }
      return { rates: {}, provenance: provenance('unavailable', null) }
    }
  })()
  inFlight = job.finally(() => {
    inFlight = null
  })
  return inFlight
}

/** A scanned model id resolved to a rate and its citation, or unpriced. Exact matches only — a
 *  fuzzy match would be a guess wearing a citation. */
function resolveRate(model: string, table: Record<string, RatePerToken>): { rate: RatePerToken; source: ScanCostSource } | null {
  const fromTable = table[normalizeTableKey(model)]
  const named = publishedRate(model)
  // A table row that lost a tier the named rate cites would price every long prompt at the base
  // pair under a table citation; the named rate is the complete one, so it wins for that model.
  if (fromTable && (fromTable.longPrompt || !named?.longPrompt)) return { rate: fromTable, source: 'tableRated' }
  if (named) {
    const perToken = (pair: { inputPerMTok: number; outputPerMTok: number }): TokenRates => {
      const input = pair.inputPerMTok / 1_000_000
      return {
        input,
        output: pair.outputPerMTok / 1_000_000,
        cacheRead: input * (named.cacheReadMultiplier ?? CACHE_READ_MULTIPLIER),
        cacheCreation: input * CACHE_WRITE_MULTIPLIER,
        cacheCreation1h: input * CACHE_WRITE_1H_MULTIPLIER,
      }
    }
    return {
      rate: { ...perToken(named), ...(named.longPrompt ? { longPrompt: { ...perToken(named.longPrompt), overTokens: named.longPrompt.overTokens } } : {}) },
      source: 'published',
    }
  }
  return null
}

/** Price scanned buckets against a loaded table. Pure; call sites decide when to load/refresh. */
export function priceScanBuckets(buckets: ScanBucket[], table: RateTable): PricedScanBucket[] {
  return buckets.map(({ promptTier = 0, cacheCreation1h = 0, ...b }) => {
    const resolved = resolveRate(b.model, table.rates)
    if (!resolved) return { ...b, costUsd: null, cacheSavingsUsd: null, costSource: 'unpriced' }
    const { source } = resolved
    const { longPrompt } = resolved.rate
    const rate = longPrompt && promptTier >= longPrompt.overTokens ? longPrompt : resolved.rate
    const writeCost = (b.cacheCreation - cacheCreation1h) * rate.cacheCreation + cacheCreation1h * rate.cacheCreation1h
    const costUsd =
      b.uncachedInput * rate.input +
      b.cachedInput * rate.cacheRead +
      writeCost +
      b.output * rate.output
    const cacheSavingsUsd =
      b.cachedInput * (rate.input - rate.cacheRead) - (writeCost - b.cacheCreation * rate.input)
    return { ...b, costUsd, cacheSavingsUsd, costSource: source }
  })
}
