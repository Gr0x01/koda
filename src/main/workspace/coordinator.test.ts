import { describe, expect, it } from 'vitest'
import { SessionRootRegistry } from './coordinator'
import { StartSessionRequestSchema } from '@shared/ipc'

describe('main-owned legacy session roots', () => {
  it('keeps project identity, the recorded checkout and conversation birth root for each old session', () => {
    const roots = new SessionRootRegistry()
    const canonical = roots.remember('first', '/project')
    const branch = roots.remember('second', '/checkout', '/project')
    expect(branch.projectRoot).toBe('/project')
    expect(branch.workspaceRoot).toBe('/checkout')
    expect(branch.conversationRoot).toBe('/checkout')
    expect(roots.remember('third', '/checkout', '/project').binding.workstreamId).toBe(branch.binding.workstreamId)
    expect(branch.binding.workstreamId).not.toBe(canonical.binding.workstreamId)
    expect(new SessionRootRegistry().remember('second', '/checkout', '/project')).toEqual(branch)
  })

  it('refuses an unknown, relative or foreign root instead of redirecting to the window', () => {
    const roots = new SessionRootRegistry()
    roots.remember('s', '/checkout', '/project')
    expect(roots.forProject('s', '/project').workspaceRoot).toBe('/checkout')
    expect(() => roots.forProject('s', '/other')).toThrow()
    expect(() => roots.forProject('missing', '/project')).toThrow()
    expect(() => roots.remember('s', '/wrong', '/project')).toThrow()
    expect(() => roots.remember('new', '../other', '/project')).toThrow()
    expect(StartSessionRequestSchema.parse({ cwd: '/foreign' })).not.toHaveProperty('cwd')
  })
})
