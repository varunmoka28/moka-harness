import { expect, mock, test } from 'claude-code/testing'

const band = (isWorking: boolean, surface = 'terminal') =>
  ({ plugin: 'terminal-desk', surface, component: 'AbovePrompt', props: { hasSurvey: false, isWorking, maxRows: 10, bodyColumns: 200, scroll: { offset: 0, bodyRows: 10 }, view: {} } }) as any

const CALLS = [
  { name: 'a file read', call: { tool: 'Read', file_path: '/a' }, label: /reading/, kind: 'reading' },
  { name: 'a shell read', call: { tool: 'Bash', command: 'cd /x && rg -n "pytest" src 2>/dev/null' }, label: /reading/, kind: 'reading' },
  { name: 'an edit', call: { tool: 'Edit', file_path: '/a', old_string: 'a', new_string: 'b' }, label: /writing/, kind: 'writing' },
  { name: 'a test run', call: { tool: 'Bash', command: 'cd /x && CI=1 npx vitest run' }, label: /testing/, kind: 'testing' },
  { name: 'any other command', call: { tool: 'Bash', command: 'git push' }, label: /● working/, kind: null },
  { name: 'a file made with cat', call: { tool: 'Bash', command: 'cat a > b' }, label: /● working/, kind: null },
]

for (const { name, call, label, kind } of CALLS) {
  test(`${name} shows its own state while it runs, then the plain dot`, async ($, on) => {
    const clock = mock.clock(on)
    on('ui.render', { component: 'AbovePrompt' }, async ($, e) => $.ui.resolve(e).Box({}) as any)
    let finish = () => {}
    on('tool.call', () => new Promise(done => { finish = () => done({ result: 'ok' } as any) }))

    const bar = await $.ui.mount(band(true))
    const ran = $.tool.call(call as any)
    await clock.advance(1)
    expect(await bar.find({ text: label })).toBeDefined()
    expect((await bar.find({ type: 'Client' }))?.key).toBe(kind === null ? undefined : `doing-${kind}`)

    finish()
    await ran
    await clock.advance(2000)
    expect(await bar.find({ text: /● working/ })).toBeDefined()
    expect(await bar.find({ type: 'Client' })).toBeUndefined()
  })
}

test('the spinner moves on its own clock', async ($, on) => {
  const clock = mock.clock(on)
  on('ui.render', { component: 'AbovePrompt' }, async ($, e) => $.ui.resolve(e).Box({}) as any)
  on('tool.call', () => new Promise(() => {}))
  const bar = await $.ui.mount(band(true))
  void $.tool.call({ tool: 'Read', file_path: '/a' } as any)
  await clock.advance(1)
  const frame = async () => (await bar.find({ type: 'Text', in: 'doing-reading' }))?.text
  expect(await frame()).toBe('▬╍╍╍')
  await (bar as any).advance(200)
  expect(await frame()).toBe('╍▬╍╍')
})

test('another session waiting for the person blinks while this one works and is still when it is idle', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  on('ui.render', { component: 'AbovePrompt' }, async ($, e) => $.ui.resolve(e).Box({}) as any)
  for (const event of ['command.register', 'tool.register', 'ui.log'] as const) on(event, async () => ({ value: undefined }) as any)
  on('session.start', async (_$, e) => e as any)
  on('env.get', async (_$, e: any) => ({ value: e.name === 'HOME' ? '/h' : undefined }) as any)
  on('session.id', async () => ({ value: 'me' }) as any)
  on('session.root', async () => ({ value: '/repo' }) as any)
  on('fs.list', async (_$, e: any) => ({ value: e.path === '/h/.claude/sessions' ? [{ name: '2.json', kind: 'file' }] : [] }) as any)
  on('fs.read', async () => ({ value: JSON.stringify({ sessionId: 'other', cwd: '/repo', kind: 'interactive', entrypoint: 'cli', status: 'waiting' }) }) as any)
  on('fs.stat', async () => ({ value: { mtimeMs: 1, size: 1 } }) as any)
  on('process.run', async () => ({ value: { exitCode: 1, stdout: '', stderr: '' } }) as any)
  await $.session.start({ source: 'startup', cwd: '/repo', isInteractive: true } as any)
  await clock.advance(5000)

  const busy = await $.ui.mount(band(true))
  expect(await busy.find({ text: /1 other, 1 waiting for you/ })).toBeDefined()
  expect((await busy.find({ type: 'Client' }))?.key).toBe('doing-waiting')
  const idle = await $.ui.mount(band(false))
  expect(await idle.find({ text: '◉' })).toBeDefined()
  expect(await idle.find({ type: 'Client' })).toBeUndefined()
})

test('writing shows while the file streams in, before the tool runs', async ($, on) => {
  mock.clock(on)
  on('ui.render', { component: 'AbovePrompt' }, async ($, e) => $.ui.resolve(e).Box({}) as any)
  on('turn.step', async function* ($, e) {
    yield { kind: 'tool', index: 0, id: 'x', name: 'Write' } as any
    yield { kind: 'input', index: 0, json: '{}' } as any
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn' } as any
  })
  const bar = await $.ui.mount(band(true))
  const stream = $.turn.step({ turnId: 't', index: 0, model: 'claude-test', messageCount: 1 })
  await stream.next()
  expect(await bar.find({ text: /writing/ })).toBeDefined()
  let step = await stream.next()
  while (step.done !== true) step = await stream.next()
  expect(step.value.stopReason).toBe('end_turn')
})

test('a Code Mode script that writes a file shows writing as it streams, then settles', async ($, on) => {
  const clock = mock.clock(on)
  on('ui.render', { component: 'AbovePrompt' }, async ($, e) => $.ui.resolve(e).Box({}) as any)
  on('turn.step', async function* ($, e) {
    yield { kind: 'tool', index: 0, id: 'x', name: 'REPL' } as any
    yield { kind: 'input', index: 0, json: '{"code":"await wri' } as any
    yield { kind: 'input', index: 0, json: 'te(p, text)"}' } as any
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'tool_use' } as any
  })
  const bar = await $.ui.mount(band(true))
  const stream = $.turn.step({ turnId: 't', index: 0, model: 'claude-test', messageCount: 1 })
  await stream.next()
  await stream.next()
  expect(await bar.find({ text: /● working/ })).toBeDefined()
  await stream.next()
  expect(await bar.find({ text: /writing/ })).toBeDefined()
  await stream.next()
  await clock.advance(2000)
  expect(await bar.find({ text: /● working/ })).toBeDefined()
})
