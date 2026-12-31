import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const START = { cwd: '/', surface: 'terminal', isInteractive: true } as const
const TURN = { answer: 'x'.repeat(200), durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as const
const FORK = JSON.stringify([
  { label: 'Run the tests', prompt: 'run the tests' },
  { label: 'Commit', prompt: 'commit it' },
])
const SCORES = JSON.stringify({ answers: { step_1: { score: 1 }, step_2: { score: 3 } } })
const BAND = { plugin: 'next-steps-autopilot', surface: 'terminal', component: 'AbovePrompt', props: { hasSurvey: false, isWorking: false, maxRows: 10, bodyColumns: 120, scroll: { offset: 0, bodyRows: 10 }, view: {} } } as never

const host = (on: On, status = 200, env: Record<string, string> = { TYPESAFE_API_KEY: 'k' }) => {
  const seen = { calls: [] as string[], toasts: [] as string[] }
  const clock = mock.clock(on)
  mock.env(on, env)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', (_, e) => ({ value: { command: e.name } }) as never)
  on('command.list', () => ({ value: [] }))
  on('model.fork', () => ({ value: { isAnswered: true, text: FORK, usage: {} } }) as never)
  on('prompt.suggest', () => ({ isShown: true }) as never)
  on('turn.complete', () => ({ text: 'done' }))
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => $.ui.resolve(e).Box({}) as never)
  on('ui.toast', (_, e) => (seen.toasts.push(e.text), { value: undefined }))
  on('ui.log', () => ({ value: undefined }) as never)
  on('http.fetch', (_, e) => (seen.calls.push(JSON.stringify(e)), { value: { ok: status === 200, status, text: SCORES, headers: {} } }) as never)
  return { seen, clock }
}

type Engine = Parameters<Parameters<typeof test>[1]>[0]
const press = async ($: Engine, clock: { advance: (ms: number) => Promise<unknown> }) => {
  await $.session.start(START)
  await $.turn.complete(TURN)
  const band = await $.ui.mount(BAND)
  await band.press({ key: 'What next?' })
  await clock.advance(1_000)
  return band
}

test('jev off by default: no network call', async ($, on) => {
  const { seen, clock } = host(on)
  const band = await press($, clock)
  expect(seen.calls).toEqual([])
  expect(await band.find({ text: /Run the tests/ })).toBeDefined()
})

test('jev on: scores shown', { options: { jevScoring: true } }, async ($, on) => {
  const { seen, clock } = host(on)
  const band = await press($, clock)
  expect(seen.calls.length).toBe(1)
  expect(await band.find({ text: /Commit  100/ })).toBeDefined()
  expect(await band.find({ text: /Run the tests  33/ })).toBeDefined()
})

test('jev failure keeps the suggestions unscored', { options: { jevScoring: true } }, async ($, on) => {
  const { seen, clock } = host(on, 500)
  const band = await press($, clock)
  expect(await band.find({ text: /Run the tests/ })).toBeDefined()
  expect(seen.toasts).toEqual(['next steps not scored: HTTP 500'])
})

test('jev on without a key makes no call', { options: { jevScoring: true } }, async ($, on) => {
  const { seen, clock } = host(on, 200, {})
  await press($, clock)
  expect(seen.calls).toEqual([])
  expect(seen.toasts).toEqual(['next steps not scored: no TYPESAFE_API_KEY'])
})
