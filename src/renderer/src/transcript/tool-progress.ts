import type { EngineEvent } from '@shared/ipc'
import { appendLiveToolOutput } from '@shared/delegation'
import type { Entry } from './types'

type Tool = Extract<Entry, { kind: 'tool' }>
type Progress = Extract<EngineEvent, { type: 'ToolProgress' }>

/** Keep elapsed time separate from stdout. Delayed ticks must never revive a finished card. */
function update(tool: Tool, event: Progress): Tool {
  if (tool.result !== undefined) return tool
  const elapsedSeconds = Math.max(tool.elapsedSeconds ?? 0, event.elapsedSeconds ?? 0)
  if (!event.output && (event.elapsedSeconds === undefined || tool.elapsedSeconds === elapsedSeconds)) return tool
  return {
    ...tool,
    ...(event.elapsedSeconds !== undefined ? { elapsedSeconds } : {}),
    ...(event.output ? { liveOutput: appendLiveToolOutput(tool.liveOutput, event.output) } : {}),
  }
}

export function applyToolProgress(items: Entry[], event: Progress): Entry[] {
  return items.map(item => {
    if (!event.parentToolUseId) {
      return item.kind === 'tool' && item.toolUseId === event.id ? update(item, event) : item
    }
    if (item.kind !== 'subagent' || item.status !== 'running' || item.toolUseId !== event.parentToolUseId) return item
    const index = item.children.findIndex(child => child.kind === 'tool' && child.toolUseId === event.id)
    const child = item.children[index]
    if (child?.kind !== 'tool') return item
    const next = update(child, event)
    if (next === child) return item
    const children = item.children.slice()
    children[index] = next
    return { ...item, children, lastActivityAt: Date.now() }
  })
}
