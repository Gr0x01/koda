import { z } from 'zod'
import { isAbsolute } from 'node:path'
import { legacySessionRoots } from './coordinator'

const absolute = z.string().refine(isAbsolute, 'expected an absolute workspace path')
/** This table lives inside the private hot-store envelope. Older Koda builds read the existing cwd
 * field. The inert migration supports legacy workstreams only; no entry represents a live lease. */
export const LegacyWorkspaceTableSchema = z.object({
  version: z.literal(1),
  workstreams: z.array(z.object({ id: z.string(), workspaceRoot: absolute })),
  bindings: z.array(z.object({ sessionId: z.string(), workstreamId: z.string(), conversationRoot: absolute, authority: z.literal('write') })),
})
type LegacyWorkspaceTable = z.infer<typeof LegacyWorkspaceTableSchema>

export function legacyWorkspaceTable(project: string, rows: readonly { id: string; cwd: string }[]): LegacyWorkspaceTable {
  const workstreams = new Map<string, string>()
  // Preserve malformed legacy transcripts for viewing: they get no executable binding.
  const bindings = new Map<string, LegacyWorkspaceTable['bindings'][number]>()
  for (const row of rows) {
    if (!isAbsolute(row.cwd)) continue
    const prior = bindings.get(row.id)
    if (prior) {
      if (prior.conversationRoot !== row.cwd) throw new Error('conflicting legacy session workspaces')
      continue
    }
    const { binding, workspaceRoot } = legacySessionRoots(row.id, project, row.cwd)
    workstreams.set(binding.workstreamId, workspaceRoot)
    bindings.set(row.id, { sessionId: row.id, workstreamId: binding.workstreamId, conversationRoot: row.cwd, authority: 'write' })
  }
  return { version: 1, workstreams: [...workstreams].map(([id, workspaceRoot]) => ({ id, workspaceRoot })), bindings: [...bindings.values()] }
}

/** Indexed once per disk snapshot, shared across its readers. A broken binding has no executable
 * root; the main store must not silently substitute the compatibility cwd. */
function legacyTargetIndex(table: LegacyWorkspaceTable): Map<string, string> {
  const workstreams = new Map(table.workstreams.map(w => [w.id, w.workspaceRoot]))
  const targets = new Map<string, string>()
  if (workstreams.size !== table.workstreams.length) throw new Error('duplicate workstream id in session store')
  for (const b of table.bindings) {
    const cwd = workstreams.get(b.workstreamId)
    if (!cwd || cwd !== b.conversationRoot || targets.has(b.sessionId)) throw new Error('invalid legacy workspace binding')
    targets.set(b.sessionId, cwd)
  }
  return targets
}

/** Resolve the compatibility cwd only from the table in this same disk snapshot. All readers,
 * including boot cleanup, must agree about where an engine conversation was created. */
export function applyLegacyWorkspaceTable(table: LegacyWorkspaceTable, rows: { id: string; cwd: string }[]): void {
  const targets = legacyTargetIndex(table)
  for (const row of rows) {
    const cwd = targets.get(row.id)
    if (!cwd && isAbsolute(row.cwd)) throw new Error('session has no recorded workspace')
    if (cwd) row.cwd = cwd
  }
}
