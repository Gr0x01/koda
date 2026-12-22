import { memo, useState } from 'react'
import { Collapse } from '../motion'
import { Caret } from '../Caret'
import { humanizeAgentLabel, workflowIsLive } from './fleet'
import { PixelGlyph } from '../ui'

/**
 * A background workflow (multi-agent orchestration via the Workflow tool). Koda watches its journal
 * and surfaces progress here because detached workflows do not stream a normal result back into the
 * turn. It shares the desktop roster anatomy with ordinary subagents; the phone draws its own row.
 */
export type WorkflowAgentRow = { agentId: string; status: 'running' | 'done' | 'unknown'; result?: string }

export type WorkflowItemData = {
  runId: string
  name: string
  status: 'running' | 'completed' | 'unknown'
  agents: WorkflowAgentRow[]
}

type WorkflowCardProps = {
  item: WorkflowItemData
  open?: boolean
  rosterKey?: string
  rowId?: string
  onOpenChange?: (rosterKey: string, open: boolean) => void
}

export const WorkflowCard = memo(function WorkflowCard({
  item,
  open: controlledOpen,
  rosterKey,
  rowId,
  onOpenChange,
}: WorkflowCardProps) {
  const [localOpen, setLocalOpen] = useState(false)
  const open = controlledOpen ?? localOpen
  const running = workflowIsLive(item)
  const done = item.agents.filter((agent) => agent.status === 'done').length
  const working = item.agents.filter((agent) => agent.status === 'running').length
  const unknown = item.agents.filter((agent) => agent.status === 'unknown').length
  const unknownState = item.status === 'unknown' || unknown > 0
  const setOpen = (next: boolean): void => {
    if (controlledOpen === undefined) setLocalOpen(next)
    onOpenChange?.(rosterKey ?? item.runId, next)
  }

  const title = humanizeAgentLabel(item.name, 'Workflow')
  const status = running
    ? working > 0
      ? `${working} still working`
      : 'Preparing the next step'
    : unknownState
      ? 'Koda is no longer observing this workflow'
    : item.agents.length === 0
      ? 'Completed without member results'
      : `${done} ${done === 1 ? 'agent has' : 'agents have'} finished`
  const meta = [
    running ? 'Working' : unknownState ? 'Status unknown' : 'Completed',
    'Workflow',
    `${item.agents.length} ${item.agents.length === 1 ? 'agent' : 'agents'}`,
    item.agents.length > 0 ? `${done}/${item.agents.length} completed` : null,
  ].filter(Boolean)
  const detailsId = `${rowId ?? `workflow-${item.runId}`}-details`

  return (
    <article
      className={`relative min-w-0 rounded-[10px] transition-colors ${open ? 'bg-accent/[0.075]' : ''}`}
      data-agent-entry="workflow"
      data-agent-status={running ? 'working' : unknownState ? 'unknown' : 'done'}
    >
      <button
        id={rowId}
        type="button"
        aria-expanded={open}
        aria-controls={detailsId}
        onClick={() => setOpen(!open)}
        className={`relative grid min-h-[66px] w-full min-w-0 grid-cols-[18px_minmax(0,1fr)_auto] grid-rows-[20px_18px_16px] items-center gap-x-3 rounded-[9px] px-3 py-1.5 text-left outline-none transition-colors focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent ${
          open ? '' : 'hover:bg-text/[0.035]'
        }`}
      >
        <span className="row-span-3 grid place-items-center" aria-hidden>
          <PixelGlyph
            glyph={running ? 'dotRound' : unknownState ? 'bang' : 'check'}
            loader={running}
            variant="diamond"
            size={13}
            className={running ? 'text-accent' : unknownState ? 'text-amber-500' : 'text-text-muted/70'}
          />
        </span>
        <span className="min-w-0 truncate text-[12.5px] font-medium text-text">{title}</span>
        <span className="flex items-center gap-2 pl-3 font-mono text-[10px] tabular-nums text-text-muted/65">
          <Caret dir={open ? 'down' : 'right'} size={13} className="text-text-muted/45" />
        </span>
        <span className={`col-start-2 col-end-4 min-w-0 truncate text-[11.5px] ${running ? 'text-text/75' : 'text-text-muted'}`}>
          {status}
        </span>
        <span className="col-start-2 col-end-4 min-w-0 truncate font-mono text-[9.5px] tabular-nums text-text-muted/60">
          <span className="sr-only">Status: </span>
          {meta.join(' · ')}
        </span>
      </button>

      <Collapse open={open}>
        <div
          id={detailsId}
          data-agent-details=""
          className="mb-2 ml-[41px] mr-3 border-t border-border/70 pb-5 pt-5"
        >
          <h3 className="mb-3 flex items-baseline justify-between font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-text-muted">
            Activity
            <span className="normal-case tracking-normal text-text-muted/60">
              {item.agents.length} {item.agents.length === 1 ? 'member' : 'members'}
            </span>
          </h3>
          {running && (
            <p className="mb-3 text-[12px] leading-relaxed text-text-muted">
              This workflow is running in the background. Koda is watching its progress.
            </p>
          )}
          {unknownState && !running && (
            <p className="mb-3 text-[12px] leading-relaxed text-text-muted">
              Koda stopped observing this workflow before it could confirm completion.
            </p>
          )}
          {item.agents.length === 0 && !running && !unknownState && (
            <p className="text-[12px] text-text-muted">It returned no member results.</p>
          )}
          <div className="space-y-4">
            {item.agents.map((agent, index) => (
              <div key={agent.agentId} className="min-w-0">
                <div className="flex items-center gap-2 text-[11px] text-text-muted">
                  <span aria-hidden>
                    <PixelGlyph
                      glyph={agent.status === 'done' ? 'check' : agent.status === 'unknown' ? 'bang' : 'dotRound'}
                      loader={agent.status === 'running'}
                      variant="diamond"
                      size={11}
                      className={
                        agent.status === 'running'
                          ? 'text-accent'
                          : agent.status === 'unknown'
                            ? 'text-amber-500'
                            : 'text-text-muted/70'
                      }
                    />
                  </span>
                  <span>Agent {index + 1}</span>
                  <span className="font-mono text-[9.5px] text-text-muted/60">
                    {agent.status === 'running'
                      ? 'Working'
                      : agent.status === 'unknown'
                        ? 'Status unknown'
                        : 'Completed'}
                  </span>
                </div>
                {agent.result && (
                  <p className="ml-5 mt-1 whitespace-pre-wrap break-words text-[12px] leading-relaxed text-text">
                    {agent.result}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      </Collapse>
    </article>
  )
})
