import { expect, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const TURN = { answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as const
const START = { cwd: '/', surface: 'terminal', isInteractive: true } as const

// Stands for the host: the live context size, and what reached the screen.
const host = (on: On, window = 1_000_000) => {
  const toasts: string[] = []
  const ctx = { tokens: 0 as number | undefined, percent: undefined as number | undefined }
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.complete', () => ({ text: 'done' }))
  on('session.usage', () => ({
    value: { startedAt: 0, rateLimits: [], context: { tokens: ctx.tokens, window, percent: ctx.percent } },
  }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })

  return { toasts, ctx }
}

type Engine = Parameters<Parameters<typeof test>[1]>[0]
const turn = ($: Engine, extra: Record<string, unknown> = {}) => $.turn.complete({ ...TURN, ...extra })

test('stays quiet under 50%, warns once on crossing 50%', async ($, on) => {
  const seen = host(on)
  await $.session.start(START)

  seen.ctx.tokens = 499_000
  await turn($)
  expect(seen.toasts).toEqual([])

  seen.ctx.tokens = 520_000
  await turn($)
  await turn($)
  expect(seen.toasts).toEqual(['Context is 52% of the window (520K tokens). Every turn re-sends it: /park, then /clear, or /compact, before the next task.'])
})

test('warns a second time on crossing 70%, then stays quiet above it', async ($, on) => {
  const seen = host(on)
  await $.session.start(START)

  seen.ctx.tokens = 520_000
  await turn($)
  seen.ctx.tokens = 700_000
  await turn($)
  expect(seen.toasts).toHaveLength(2)
  expect(seen.toasts[1]).toContain('70% of the window')

  seen.ctx.tokens = 950_000
  await turn($)
  await turn($)
  expect(seen.toasts).toHaveLength(2)
})

test('the same 100K warns on a 200K window but not on a 1M window', async ($, on) => {
  const small = host(on, 200_000)
  await $.session.start(START)
  small.ctx.tokens = 100_000
  await turn($)
  expect(small.toasts).toHaveLength(1)
  expect(small.toasts[0]).toContain('50% of the window (100K tokens)')
})

test('100K on a 1M window says nothing', async ($, on) => {
  const seen = host(on)
  await $.session.start(START)
  seen.ctx.tokens = 100_000
  await turn($)
  expect(seen.toasts).toEqual([])
})

test('a compaction re-arms the warning', async ($, on) => {
  const seen = host(on)
  await $.session.start(START)

  seen.ctx.tokens = 600_000
  await turn($)
  seen.ctx.tokens = 100_000
  await turn($)
  seen.ctx.tokens = 550_000
  await turn($)
  expect(seen.toasts).toHaveLength(2)
})

test('the percent field from usage wins over tokens divided by window', async ($, on) => {
  const seen = host(on)
  await $.session.start(START)

  seen.ctx.tokens = 100_000
  seen.ctx.percent = 75
  await turn($)
  expect(seen.toasts).toHaveLength(1)
  expect(seen.toasts[0]).toContain('75% of the window (100K tokens)')
})

test('a subagent turn, an aborted turn and an unknown size say nothing', async ($, on) => {
  const seen = host(on)
  await $.session.start(START)

  seen.ctx.tokens = 900_000
  await turn($, { agentId: 'a1' })
  await turn($, { isAborted: true })
  seen.ctx.tokens = undefined
  await turn($)
  expect(seen.toasts).toEqual([])
})

import { mock } from 'claude-code/testing'

// A tab with auto-compact switched on: the env, the clock and compaction.
const compactHost = (on: On, env: Record<string, string>, failCompact = false) => {
  const seen = { toasts: [] as string[], compacts: 0 }
  const ctx = { tokens: 0 }
  mock.env(on, env)
  const clock = mock.clock(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.complete', () => ({ text: 'done' }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('session.usage', () => ({ value: { startedAt: 0, rateLimits: [], context: { tokens: ctx.tokens, window: 1_000_000 } } }))
  on('session.compact', () => {
    if (failCompact) throw new Error('boom')
    seen.compacts++
    return { messages: [{ role: 'user', text: 'summary', toolUses: [] }] } as never
  })
  on('ui.toast', (_, e) => {
    seen.toasts.push(e.text)
    return { value: undefined }
  })

  return { seen, ctx, clock }
}

const ON = { CONTEXT_GUARD_AUTO_COMPACT: '1' }

test('with auto-compact on, a tab over 150K that sits idle 10 minutes compacts itself', async ($, on) => {
  const { seen, ctx, clock } = compactHost(on, ON)
  await $.session.start(START)

  ctx.tokens = 212_000
  await turn($)
  await clock.advance(9 * 60_000)
  expect(seen.compacts).toBe(0)
  await clock.advance(60_000)
  expect(seen.compacts).toBe(1)
  expect(seen.toasts.some(t => t.includes('Compacted from 212K'))).toBe(true)
})

test('auto-compact is off unless switched on', async ($, on) => {
  const { seen, ctx, clock } = compactHost(on, {})
  await $.session.start(START)
  ctx.tokens = 300_000
  await turn($)
  await clock.advance(60 * 60_000)
  expect(seen.compacts).toBe(0)
})

test('new work cancels the idle compaction', async ($, on) => {
  const { seen, ctx, clock } = compactHost(on, ON)
  await $.session.start(START)

  ctx.tokens = 212_000
  await turn($)
  await clock.advance(5 * 60_000)
  await $.prompt.submit({ text: 'next task' })
  await clock.advance(20 * 60_000)
  expect(seen.compacts).toBe(0)
})

test('two turn completions in a row leave one timer, not two', async ($, on) => {
  const { seen, ctx, clock } = compactHost(on, ON)
  await $.session.start(START)
  ctx.tokens = 212_000
  await turn($)
  await clock.advance(5 * 60_000)
  await turn($)
  await clock.advance(60 * 60_000)
  expect(seen.compacts).toBe(1)
})

test('a small context does not arm', async ($, on) => {
  const { seen, ctx, clock } = compactHost(on, ON)
  await $.session.start(START)
  ctx.tokens = 90_000
  await turn($)
  await clock.advance(60 * 60_000)
  expect(seen.compacts).toBe(0)
})

test('a headless run never warns or arms', async ($, on) => {
  const { seen, ctx, clock } = compactHost(on, ON)
  await $.session.start({ ...START, isInteractive: false })
  ctx.tokens = 212_000
  await turn($)
  await clock.advance(60 * 60_000)
  expect(seen.compacts).toBe(0)
  expect(seen.toasts).toEqual([])
})

test('a plugin reload mid-session re-arms a tab that is already over 150K', async ($, on) => {
  const { seen, ctx, clock } = compactHost(on, ON)
  ctx.tokens = 259_000
  await $.session.start(START)
  await clock.advance(9 * 60_000)
  expect(seen.compacts).toBe(0)
  await clock.advance(60_000)
  expect(seen.compacts).toBe(1)
})

test('a failing context read never blocks the turn', async ($, on) => {
  mock.env(on, ON)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.complete', () => ({ text: 'done' }))
  on('session.usage', () => {
    throw new Error('boom')
  })
  await $.session.start(START)
  await turn($)
})

test('a failing compaction does not crash', async ($, on) => {
  const { seen, ctx, clock } = compactHost(on, ON, true)
  await $.session.start(START)
  ctx.tokens = 212_000
  await turn($)
  await clock.advance(10 * 60_000)
  expect(seen.compacts).toBe(0)
})

test('exactly 50% warns, naming /park as the next step', async ($, on) => {
  const seen = host(on)
  await $.session.start(START)
  seen.ctx.tokens = 500_000
  await turn($)
  expect(seen.toasts).toEqual(['Context is 50% of the window (500K tokens). Every turn re-sends it: /park, then /clear, or /compact, before the next task.'])
})

test('a compaction gets one facts message after the summary, from the transcript it replaced', async ($, on) => {
  let sent: unknown
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.compact', (_, e) => {
    sent = e.messages
    return { messages: [{ role: 'user', text: 'summary', toolUses: [] }] } as never
  })
  const prompt = { role: 'user', text: 'fix the parser', toolUses: [] }
  const edit = { role: 'assistant', text: '', toolUses: [{ tool_use_id: 'x', tool: 'Edit', input: { file_path: '/a.ts' } }] }
  const result = await $.session.compact({ messages: [prompt, edit] } as never)
  expect(sent).toBeDefined()
  const msgs = (result as { messages: { text: string }[] }).messages
  expect(msgs).toHaveLength(2)
  expect(msgs[0].text).toBe('summary')
  expect(msgs[1].text).toContain('Last prompt:\nfix the parser')
  expect(msgs[1].text).toContain('- /a.ts (1 edit)')
})

test('a skipped compaction and an empty transcript get no facts message', async ($, on) => {
  let skip = true
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.compact', () => (skip ? ({ skip: 'off' } as never) : ({ messages: [{ role: 'user', text: 'summary', toolUses: [] }] } as never)))
  expect(((await $.session.compact({ messages: [{ role: 'user', text: 'x', toolUses: [] }] } as never)) as { skip?: string }).skip).toBe('off')
  skip = false
  const result = await $.session.compact({ messages: [] } as never)
  expect((result as { messages: unknown[] }).messages).toHaveLength(1)
})
