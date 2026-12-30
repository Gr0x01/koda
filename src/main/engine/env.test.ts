import { describe, expect, it } from 'vitest'
import { buildEngineEnv } from './env'

describe('Claude delegation environment', () => {
  it('leaves Claude concurrency to the engine, keeps delegation flat, and allows background tasks', () => {
    const env = buildEngineEnv({ HOME: '/tmp/koda-home', CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1' })
    expect(env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS).toBeUndefined()
    expect(env.CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS).toBeUndefined()
    expect(env.CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH).toBe('1')
    expect(env.CLAUDE_CODE_DISABLE_AUTO_MEMORY).toBe('1')
  })
})
