#!/usr/bin/env node
/**
 * Download + extract a SPECIFIC `codex` engine version into an output dir, for the codex-contract CI job
 * (which then drives it through the codex smoke test). Mirrors fetch-engine.mjs's codex path, but takes
 * version/triple/out as args — CI runs on linux-x64 (musl static build).
 *
 * `--sha` is optional: an additional expected digest for the CLI. Both release digests are always verified.
 *
 *   node scripts/fetch-candidate-codex.mjs --version 0.144.1 [--triple x86_64-unknown-linux-musl] [--out /tmp/candidate-codex] [--sha <hex>]
 *
 * Prints the absolute binary path to stdout on success (last line); exits non-zero on any failure.
 */
import { join, resolve } from 'node:path'
import { installCodexRelease } from './codex-release.mjs'

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}

const version = arg('version')
const triple = arg('triple', 'x86_64-unknown-linux-musl')
const out = resolve(arg('out', '/tmp/candidate-codex'))
const expectedSha = arg('sha')
if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) {
  console.error('usage: fetch-candidate-codex.mjs --version <X> [--triple <t>] [--out <dir>] [--sha <hex>]')
  process.exit(2)
}

const tag = `rust-v${version}`
const headers = { accept: 'application/vnd.github+json' }
if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`
const res = await fetch(`https://api.github.com/repos/openai/codex/releases/tags/${tag}`, { headers })
if (!res.ok) throw new Error(`Codex release lookup failed for ${tag}: HTTP ${res.status}`)
const release = await res.json()
if (release.tag_name !== tag) throw new Error(`expected ${tag}, got ${release.tag_name}`)
await installCodexRelease(release, triple, out, expectedSha)
console.log(join(out, 'codex'))
