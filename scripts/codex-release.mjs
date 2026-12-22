// The app bundle and the daily contract must install the same set of Codex executables.
import { createHash } from 'node:crypto'
import { chmod, mkdir, mkdtemp, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileP = promisify(execFile)
export const CODEX_ASSETS = ['codex', 'codex-code-mode-host']

export async function installCodexRelease(release, triple, out, cliSha) {
  const version = release.tag_name
  await mkdir(out, { recursive: true })
  const stage = await mkdtemp(join(out, '.codex-release-'))
  try {
    for (const name of CODEX_ASSETS) {
      const asset = release.assets?.find((a) => a.name === `${name}-${triple}.tar.gz`)
      // Without a recorded digest there is nothing to verify the download against, so the build stops
      // rather than bundling an unchecked binary.
      const expected = asset?.digest?.match(/^sha256:([a-f0-9]{64})$/)?.[1]
      if (!asset || !expected) throw new Error(`codex ${version} has no verifiable ${name} asset for ${triple}`)
      if (name === 'codex' && cliSha && cliSha !== expected) throw new Error('codex release digest differs from --sha')
      await fetchCodexAsset(stage, name, asset.browser_download_url, expected)
    }
    // A failed host download must leave the previously installed pair usable.
    for (const name of CODEX_ASSETS) await rename(join(stage, name), join(out, name))
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}

async function fetchCodexAsset(out, name, url, expected) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`)
  const buf = Buffer.from(await res.arrayBuffer())
  const actual = createHash('sha256').update(buf).digest('hex')
  if (actual !== expected) throw new Error(`${name} checksum mismatch: expected ${expected}, got ${actual}`)

  const archive = join(out, `${name}.tar.gz`)
  const contents = join(out, `${name}-contents`)
  await mkdir(contents)
  await writeFile(archive, buf)
  await execFileP('tar', ['-xzf', archive, '-C', contents])
  const entries = await readdir(contents, { withFileTypes: true })
  if (entries.length !== 1 || !entries[0].isFile()) throw new Error(`unexpected ${name} archive layout`)
  const extracted = join(contents, entries[0].name)
  await chmod(extracted, 0o755)
  await rename(extracted, join(out, name))
}
