import type { EngineInterface, Register, Timer } from 'claude-code'
import { buildFacts } from './facts'

// The idle auto-compact floor is deliberately absolute (not a percent) and unchanged.
const FIRST = 150_000
// Warn by percent of the window, because a 200K and a 1M window need different lines.
const WARN_AT = 50
const WARN_AGAIN_AT = 70
// With CONTEXT_GUARD_AUTO_COMPACT=1, a tab idle this long with a big context compacts itself, well
// inside the cache's ~1 hour life: compacting after the cache has gone cold would rewrite the whole
// context at the write rate.
const IDLE_MS = 10 * 60_000

// The last band warned about: 0 below 50%, 1 from 50%, 2 from 70%.
let warned = 0
let timer: Timer | undefined
// A headless run (claude -p, a hook's helper session) must neither warn nor arm.
let isInteractive = false

type Context = { tokens?: number; window: number; percent?: number }
const percentOf = (c: Context) => c.percent ?? ((c.tokens ?? 0) / c.window) * 100
const band = (c: Context) => {
  const p = percentOf(c)

  return p >= WARN_AGAIN_AT ? 2 : p >= WARN_AT ? 1 : 0
}
const k = (n: number) => `${Math.round(n / 1000)}K`

const stop = () => {
  timer?.cancel()
  timer = undefined
}

// Compacting spends model tokens on its own, so it is opt-in.
async function arm($: EngineInterface, tokens: number) {
  stop()
  if (tokens < FIRST || (await $.env.get('CONTEXT_GUARD_AUTO_COMPACT')) !== '1') return

  timer = $.clock.after(IDLE_MS, () => {
    timer = undefined
    void (async () => {
      const done = await $.session.compact()
      warned = 0
      $.ui.toast(done.skip === undefined ? `Compacted from ${k(tokens)} after ${IDLE_MS / 60_000} idle minutes.` : `Compact skipped: ${done.skip}`, {
        timeoutMs: 15_000,
      })
    })().catch(() => {})
  })
}

export const register: Register = on => {
  // Also runs again on every plugin reload, which cancels the timer: so a tab already over the line re-arms here.
  on('session.start', async ($, e, next) => {
    stop()
    warned = 0
    isInteractive = e.isInteractive
    try {
      if (isInteractive) {
        const { context } = await $.session.usage()
        if (context.tokens !== undefined) {
          warned = band(context)
          await arm($, context.tokens)
        }
      }
    } catch {}

    return next(e)
  })

  // After a real compaction of the main conversation, add one message of copied facts (no model call).
  // Not on 'precompute' (a draft that may never be used) and not for a subagent's own transcript.
  on('session.compact', async (_, e, next) => {
    const done = await next(e)
    if (done.skip !== undefined || e.trigger === 'precompute' || e.agentId !== undefined) return done
    try {
      const facts = buildFacts(e.messages)
      if (facts) return { ...done, messages: [...done.messages, { role: 'user' as const, text: facts, toolUses: [] }] }
    } catch {}

    return done
  })

  on('session.end', (_, e, next) => {
    stop()

    return next(e)
  })

  // Any new work means the tab is not idle.
  on('prompt.submit', (_, e, next) => {
    stop()

    return next(e).catch(() => e)
  })
  on('turn.start', (_, e, next) => {
    stop()

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    // The main loop only: a subagent's window is not the session's.
    try {
      if (isInteractive && e.agentId === undefined && !e.isAborted) {
        const { context } = await $.session.usage()
        const { tokens } = context
        if (tokens !== undefined) {
          const now = band(context)
          if (now > warned) {
            $.ui.toast(`Context is ${Math.round(percentOf(context))}% of the window (${k(tokens)} tokens). Every turn re-sends it: /park, then /clear, or /compact, before the next task.`, {
              timeoutMs: 15_000,
            })
          }
          // A compaction or /clear that shrank the context re-arms the warning.
          warned = now
          await arm($, tokens)
        }
      }
    } catch {}

    return next(e)
  })
}
