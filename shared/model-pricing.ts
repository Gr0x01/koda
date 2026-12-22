/**
 * Published standard rates for measured usage and cache savings. Every row cites the provider's
 * price list. Unlisted models and ambiguous aliases stay tokens-only.
 */

/** $ per million tokens, at the published list rate. */
export type PublishedRate = {
  inputPerMTok: number
  outputPerMTok: number
  /** Published cache-read price as a fraction of the input rate, when it differs from the standard
   *  CACHE_READ_MULTIPLIER (Fable/Mythos 5.1 publish $0.25/MTok on $10 input = 0.025x; Opus 5.5
   *  publishes $0.20/MTok on $4 input = 0.05x). */
  cacheReadMultiplier?: number
  /** The base pair for a request whose prompt exceeds `overTokens`, on models that publish a second
   *  tier. Cache multipliers apply to it unchanged. */
  longPrompt?: { overTokens: PromptTier; inputPerMTok: number; outputPerMTok: number }
  /** Where this pair came from, shown nowhere but kept so the next editor can re-verify it. */
  source: string
}

/** A cached input token bills at 0.1x the base input rate, unless the row cites its own multiplier. */
export const CACHE_READ_MULTIPLIER = 0.1
/** Writing the 5-minute cache costs 1.25x the base input rate — the premium the savings must clear. */
export const CACHE_WRITE_MULTIPLIER = 1.25
/** Writing Anthropic's 1-hour cache, which Claude Code uses for main chats on a subscription, costs 2x. */
export const CACHE_WRITE_1H_MULTIPLIER = 2

/**
 * The published tier boundaries: a prompt over this many tokens bills the whole request at the
 * `longPrompt` pair. Haiku 5.5 changes at 100,000 and OpenAI's GPT-5.4 and later at 272,000. Both
 * providers count every input token the request carried, cached or not.
 */
export const PROMPT_TIERS = [100_000, 272_000] as const
export type PromptTier = (typeof PROMPT_TIERS)[number]

/** The highest boundary a prompt is over, or 0. */
export function promptTierOf(promptTokens: number): PromptTier | 0 {
  return PROMPT_TIERS.findLast((tier) => promptTokens > tier) ?? 0
}

const OPENAI_STANDARD = 'developers.openai.com/api/docs/pricing (Standard, verified 2026-12-21)'
const ANTHROPIC_LIST = 'platform.claude.com/docs/en/about-claude/pricing (verified 2026-10-07)'
const ANTHROPIC_LIST_5_6 = 'platform.claude.com/docs/en/about-claude/pricing (verified 2026-12-21)'
const ANTHROPIC_LIST_5_2 = 'platform.claude.com/docs/en/models/fable-5-2/overview (verified 2026-11-10)'

/**
 * Keyed by the model FAMILY left after `normalizeModelId` strips the vendor prefix, the context-window
 * suffix, and the release datestamp. Add a row only with a citable published price.
 */
const RATES: Record<string, PublishedRate> = {
  // Over 272K prompt tokens OpenAI bills input and cache at 2x and output at 1.5x.
  'gpt-6.3-astra': {
    inputPerMTok: 8,
    outputPerMTok: 40,
    cacheReadMultiplier: 0.05,
    longPrompt: { overTokens: 272_000, inputPerMTok: 16, outputPerMTok: 60 },
    source: OPENAI_STANDARD,
  },
  'gpt-6.2-astra': {
    inputPerMTok: 8,
    outputPerMTok: 40,
    cacheReadMultiplier: 0.05,
    longPrompt: { overTokens: 272_000, inputPerMTok: 16, outputPerMTok: 60 },
    source: OPENAI_STANDARD,
  },
  'gpt-6.2-sol': {
    inputPerMTok: 2,
    outputPerMTok: 10,
    cacheReadMultiplier: 0.05,
    longPrompt: { overTokens: 272_000, inputPerMTok: 4, outputPerMTok: 15 },
    source: OPENAI_STANDARD,
  },
  'gpt-6.1-sol': {
    inputPerMTok: 2,
    outputPerMTok: 10,
    cacheReadMultiplier: 0.05,
    longPrompt: { overTokens: 272_000, inputPerMTok: 4, outputPerMTok: 15 },
    source: OPENAI_STANDARD,
  },
  // Fable/Mythos 5.2 cut the list price to $8/$40 and keep the 0.025x cache read ($0.20/MTok).
  'fable-5-2': { inputPerMTok: 8, outputPerMTok: 40, cacheReadMultiplier: 0.025, source: ANTHROPIC_LIST_5_2 },
  'mythos-5-2': { inputPerMTok: 8, outputPerMTok: 40, cacheReadMultiplier: 0.025, source: ANTHROPIC_LIST_5_2 },
  // Fable/Mythos 5.1 (2026-09-01) publish a $0.25/MTok cache read — 0.025x, not the standard 0.1x.
  'fable-5-1': { inputPerMTok: 10, outputPerMTok: 50, cacheReadMultiplier: 0.025, source: ANTHROPIC_LIST },
  'mythos-5-1': { inputPerMTok: 10, outputPerMTok: 50, cacheReadMultiplier: 0.025, source: ANTHROPIC_LIST },
  'fable-5': { inputPerMTok: 10, outputPerMTok: 50, source: ANTHROPIC_LIST },
  'mythos-5': { inputPerMTok: 10, outputPerMTok: 50, source: ANTHROPIC_LIST },
  // Opus/Sonnet 5.6 (2026-12-21) keep the 5.5 prices, 0.05x cache read included.
  'opus-5-6': { inputPerMTok: 4, outputPerMTok: 20, cacheReadMultiplier: 0.05, source: ANTHROPIC_LIST_5_6 },
  'sonnet-5-6': { inputPerMTok: 2, outputPerMTok: 10, cacheReadMultiplier: 0.05, source: ANTHROPIC_LIST_5_6 },
  // Opus 5.5 (2026-09-22) is the first Opus to undercut the $5/$25 line, and it publishes a
  // $0.20/MTok cache read — 0.05x, its own multiplier again.
  'opus-5-5': { inputPerMTok: 4, outputPerMTok: 20, cacheReadMultiplier: 0.05, source: ANTHROPIC_LIST },
  'opus-5': { inputPerMTok: 5, outputPerMTok: 25, source: ANTHROPIC_LIST },
  'opus-4-8': { inputPerMTok: 5, outputPerMTok: 25, source: ANTHROPIC_LIST },
  'opus-4-7': { inputPerMTok: 5, outputPerMTok: 25, source: ANTHROPIC_LIST },
  'opus-4-6': { inputPerMTok: 5, outputPerMTok: 25, source: ANTHROPIC_LIST },
  // Sonnet 5.5 publishes a $0.10/MTok cache read — 0.05x, like Opus 5.5.
  'sonnet-5-5': { inputPerMTok: 2, outputPerMTok: 10, cacheReadMultiplier: 0.05, source: ANTHROPIC_LIST },
  // Sonnet 5 launched at an introductory $2/$10; Anthropic made that the standard list price (the
  // scheduled 2026-09-01 increase to $3/$15 was cancelled — pricing-page note, read 2026-09-02).
  'sonnet-5': { inputPerMTok: 2, outputPerMTok: 10, source: ANTHROPIC_LIST },
  'sonnet-4-6': { inputPerMTok: 3, outputPerMTok: 15, source: ANTHROPIC_LIST },
  // Haiku 5.5 (2026-10-07) is the first model priced by prompt length: $0.10/$0.50 up to 100K
  // prompt tokens, $0.50/$2.50 over.
  'haiku-5-5': {
    inputPerMTok: 0.1,
    outputPerMTok: 0.5,
    longPrompt: { overTokens: 100_000, inputPerMTok: 0.5, outputPerMTok: 2.5 },
    source: ANTHROPIC_LIST,
  },
  'haiku-4-5': { inputPerMTok: 1, outputPerMTok: 5, source: ANTHROPIC_LIST },
}

/**
 * Engine model id → the family key used above. `claude-opus-5[1m]` → `opus-5`;
 * `claude-haiku-4-5-20251001` → `haiku-4-5`. The context-window suffix is dropped rather than treated
 * as a tier: models with a length tier key it on the request's actual prompt size.
 */
export function normalizeModelId(id: string): string {
  return id
    .trim()
    .toLowerCase()
    .replace(/^claude-/, '')
    .replace(/\[\d+m\]$/, '')
    .replace(/-(?:\d{6,}|\d{4}-\d{2}-\d{2})$/, '')
}

/** The published rate for a model id, or `null` when we have no citable price for it. */
export function publishedRate(id: string): PublishedRate | null {
  return RATES[normalizeModelId(id)] ?? null
}

/** The base pair one request bills at, given how many prompt tokens it carried. */
export function rateForPrompt(
  rate: PublishedRate,
  promptTokens: number,
): { inputPerMTok: number; outputPerMTok: number } {
  return rate.longPrompt && promptTokens > rate.longPrompt.overTokens ? rate.longPrompt : rate
}

/**
 * What the cache saved on one model's measured tokens, in USD, or `null` when the model is unpriced.
 *
 * Both sides are the same arithmetic over the same measured token counts, so only the per-token rate
 * differs: without a cache every prompt token bills at the full input rate; with it, reads bill at
 * the model's read multiplier (0.1x standard) and writes cost a 1.25x premium. The difference is
 * therefore `cacheRead x (1 − readMult) x input − cacheWrite x 0.25 x input`. It can go negative on a
 * session that wrote far more cache than it ever read back; that is a real (small) loss, not an
 * error, and the UI says so.
 *
 * These tokens are summed across turns, so a length-tiered model is rated at its base pair. That
 * understates the saving on its long prompts and never overstates it.
 */
export function cacheSavingsUsd(
  id: string,
  tokens: { cacheReadTokens: number; cacheCreationTokens: number },
): number | null {
  const rate = publishedRate(id)
  if (!rate) return null
  const perToken = rate.inputPerMTok / 1_000_000
  const readMultiplier = rate.cacheReadMultiplier ?? CACHE_READ_MULTIPLIER
  const saved = tokens.cacheReadTokens * (1 - readMultiplier) * perToken
  const premium = tokens.cacheCreationTokens * (CACHE_WRITE_MULTIPLIER - 1) * perToken
  return saved - premium
}
