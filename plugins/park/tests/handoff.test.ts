import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { On } from 'claude-code'
import { HEADINGS, editedFiles, factsBlock, lastPrompts, layout, parkPrompt, seedLine } from '../hooks/note'

const START = { cwd: '/repo', surface: 'terminal', isInteractive: true } as const
const TURN = { answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as const
const OK = { exitCode: 0, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } as const
type Engine = Parameters<TestBody>[0]

const msg = (role: 'user' | 'assistant', text: string, toolUses: { tool: string; input: Record<string, unknown> }[] = []) => ({
  role,
  text,
  toolUses: toolUses.map((u, i) => ({ tool_use_id: `u${i}`, ...u })),
})

// Stands for the host: a folder of files, the transcript, git, the question box and /clear.
const host = (
  on: On,
  opts: {
    git?: string | number
    answer?: string | Error
    clearFails?: boolean
    store?: Record<string, unknown>
    env?: Record<string, string>
    noDispatch?: boolean
    tools?: string[]
    commands?: { name: string; plugin?: string; source?: string }[]
    which?: string[]
    noMemory?: boolean
  } = {},
) => {
  const files = new Map<string, { text: string; mtimeMs: number }>()
  const seen = { submitted: [] as string[], toasts: [] as string[], asks: [] as string[], commands: [] as string[], cleared: 0 }
  const messages = [
    msg('user', 'first task'),
    msg('assistant', 'ok', [
      { tool: 'Edit', input: { file_path: '/repo/a.ts' } },
      { tool: 'Read', input: { file_path: '/repo/r.ts' } },
      { tool: 'Write', input: { file_path: '/repo/b.ts' } },
      { tool: 'Edit', input: { file_path: '/repo/a.ts' } },
    ]),
    msg('user', 'now fix the\nsecond thing'),
  ]
  mock.env(on, opts.env ?? {})
  const clock = mock.clock(on, { now: 1000 })
  const store = new Map<string, unknown>(Object.entries(opts.store ?? {}))
  on('store.get', (_, e) => ({ value: store.get(e.key) }))
  on('store.set', (_, e) => {
    store.set(e.key, e.value)
    return { value: undefined }
  })
  on('store.delete', (_, e) => {
    store.delete(e.key)
    return { value: undefined }
  })
  on('turn.complete', () => ({ text: 'done' }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('ui.status', () => ({ value: undefined }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('session.id', () => ({ value: 'code-1' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', (_, e) => {
    seen.commands.push(e.name)
    return { value: { command: e.name } }
  })
  on('session.messages', () => ({ value: messages }))
  on('ui.toast', (_, e) => {
    seen.toasts.push(e.text)
    return { value: undefined }
  })
  on('prompt.submit', (_, e) => {
    seen.submitted.push(e.text)
    return { text: e.text }
  })
  // Listing a folder returns the files directly in it; with noDispatch the .dispatch folder does not exist.
  on('fs.list', (_, e) => {
    if (e.path.endsWith('/.dispatch') && opts.noDispatch) throw new Error('ENOENT')
    if (e.path.endsWith('/memory') && opts.noMemory) throw new Error('ENOENT')

    return {
      value: [...files]
        .filter(([path]) => path.slice(0, path.lastIndexOf('/')) === e.path)
        .map(([path, f]) => ({ name: path.split('/').pop() ?? '', kind: 'file', size: 1, mtimeMs: f.mtimeMs, isLink: false })),
    }
  })
  on('tool.list', () => ({ value: (opts.tools ?? []).map(name => ({ name })) }))
  on('command.list', () => ({ value: opts.commands ?? [] }))
  on('fs.read', (_, e) => {
    const f = files.get(e.path)
    if (f === undefined) throw new Error('ENOENT')
    return { value: f.text }
  })
  on('fs.write', (_, e) => {
    files.set(e.path, { text: e.text, mtimeMs: 5000 })
    return { value: undefined }
  })
  on('process.run', (_, e) => {
    if (e.argv[0] === 'git') {
      const g = opts.git ?? ' M a.ts\n?? b.ts\n'
      return typeof g === 'number' ? { value: { ...OK, exitCode: g, stdout: '' } } : { value: { ...OK, stdout: g } }
    }
    if (e.argv[0] === 'printenv') {
      const v = opts.env?.[e.argv[1] ?? '']
      return { value: { ...OK, exitCode: v ? 0 : 1, stdout: v ? `${v}\n` : '' } }
    }
    if (e.argv[0] === 'which') return { value: { ...OK, exitCode: opts.which?.includes(e.argv[1] ?? '') ? 0 : 1, stdout: '' } }

    return { value: { ...OK, stdout: '' } }
  })
  on('tool.call', { tool: 'AskUserQuestion' }, (_, e) => {
    const q = e.questions[0].question
    seen.asks.push(q)
    if (opts.answer instanceof Error) throw opts.answer
    return { result: { questions: e.questions, answers: { [q]: opts.answer ?? 'Clear and continue' } }, text: '' }
  })
  on('command.run', { command: 'clear' }, () => {
    if (opts.clearFails) throw new Error('clear refused')
    seen.cleared++
    return { text: '' }
  })

  return Object.assign(seen, { files, clock, messages, store })
}

const settle = async (clock: { advance: (n: number) => Promise<void> }) => {
  for (let i = 0; i < 6; i++) await clock.advance(250)
}
const park = ($: Engine) => $.command.run({ command: 'park', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 } })

// Runs /park, then lets the model "write" the note and the turn end.
async function parkAndWrite($: Engine, seen: ReturnType<typeof host>, name = 'MOKA-x-session-start-prompt.md', turn: Record<string, unknown> = {}) {
  await $.session.start(START)
  await park($)
  await settle(seen.clock)
  seen.files.set(`/repo/.dispatch/${name}`, { text: '## Goal\nship it\n', mtimeMs: 2000 })
  await $.turn.complete({ ...TURN, ...turn })
  await settle(seen.clock)
}

test('the park request carries all ten headings in order', async ($, on) => {
  const seen = host(on)
  await $.session.start(START)
  await park($)
  await settle(seen.clock)
  const sent = seen.submitted[0] ?? ''
  expect(HEADINGS).toHaveLength(10)
  let at = -1
  for (const h of HEADINGS) {
    const next = sent.indexOf(h, at + 1)
    expect(next).toBeGreaterThan(at)
    at = next
  }
  expect(sent).toContain('There are no other agent tabs.')
})

test('parkPrompt keeps the agent tab list at the end', () => {
  expect(parkPrompt(layout(true), 'saved claude x', { kanzo: false, saveStep: 'S' }).endsWith('Agent tabs after /park:\nsaved claude x')).toBe(true)
})

test('editedFiles lists changed files once; lastPrompts skips the park request and the seed line', () => {
  const m = [
    msg('user', 'one'),
    msg('assistant', 'x', [{ tool: 'Edit', input: { file_path: '/a' } }, { tool: 'Read', input: { file_path: '/r' } }, { tool: 'Edit', input: { file_path: '/a' } }]),
    msg('user', 'Park this session.\n1. Save'),
    msg('user', 'Read .dispatch/MOKA-x-session-start-prompt.md and follow it.'),
    ...['two', 'three', 'four', 'five', 'six'].map(t => msg('user', t)),
  ]
  expect(editedFiles(m)).toEqual(['/a'])
  expect(lastPrompts(m, 5)).toEqual(['two', 'three', 'four', 'five', 'six'])
  expect(lastPrompts([msg('user', 'only')], 5)).toEqual(['only'])
})

test('factsBlock leaves out a part that is missing', () => {
  const full = factsBlock({ files: ['/a'], git: ' M a\n', prompts: ['hi'] })
  expect(full).toContain('- /a')
  expect(full).toContain(' M a')
  expect(full).toContain('> hi')
  expect(factsBlock({ files: [], prompts: [] })).not.toContain('git status')
  expect(seedLine('.dispatch', 'MOKA-x-session-start-prompt.md')).toBe('Read .dispatch/MOKA-x-session-start-prompt.md and follow it.')
})

test('after the note is written the Facts block is appended: edited files, git status, last prompts', async ($, on) => {
  const seen = host(on, { answer: 'Stay here' })
  await parkAndWrite($, seen)
  const note = seen.files.get('/repo/.dispatch/MOKA-x-session-start-prompt.md')?.text ?? ''
  expect(note.startsWith('## Goal\nship it\n')).toBe(true)
  const facts = note.slice(note.indexOf('## Facts (from code, not from the model)'))
  expect(note.trimEnd().endsWith('> second thing')).toBe(true)
  expect(facts).toContain('- /repo/a.ts')
  expect(facts).toContain('- /repo/b.ts')
  expect(facts).not.toContain('r.ts')
  expect(facts).toContain(' M a.ts')
  expect(facts).toContain('?? b.ts')
  expect(facts).toContain('> now fix the')
  expect(facts).toContain('> first task')
})

test('Clear and continue: /clear runs, the new chat opens with the note, the stored path is gone', async ($, on) => {
  const seen = host(on)
  await parkAndWrite($, seen)
  expect(seen.asks).toEqual(['Note saved. Continue in a fresh chat?'])
  expect(seen.cleared).toBe(1)

  await $.session.end({ reason: 'clear', sessionId: 's1', resume: {} as never })
  await settle(seen.clock)
  expect(seen.submitted.at(-1)).toBe('Read .dispatch/MOKA-x-session-start-prompt.md and follow it.')
  expect(seen.submitted.filter(t => t.startsWith('Read .dispatch/'))).toHaveLength(1)
  expect(seen.store.has('park.seed')).toBe(false)
})

test('Stay here: nothing is cleared and nothing is stored', async ($, on) => {
  const seen = host(on, { answer: 'Stay here' })
  await parkAndWrite($, seen)
  expect(seen.cleared).toBe(0)
  expect(seen.store.has('park.seed')).toBe(false)
  expect(seen.toasts).toEqual([])
})

test('Escape on the question counts as Stay here', async ($, on) => {
  const seen = host(on, { answer: new Error('dismissed') })
  await parkAndWrite($, seen)
  expect(seen.cleared).toBe(0)
  expect(seen.store.has('park.seed')).toBe(false)
  expect(seen.toasts).toEqual([])
})

test('a /clear that fails leaves the chat as it was, with one toast and no stored path', async ($, on) => {
  const seen = host(on, { clearFails: true })
  await parkAndWrite($, seen)
  expect(seen.toasts).toEqual(['Could not clear the chat. Staying here.'])
  expect(seen.store.has('park.seed')).toBe(false)
  await $.session.end({ reason: 'clear', sessionId: 's1', resume: {} as never })
  await settle(seen.clock)
  expect(seen.submitted.filter(t => t.startsWith('Read .dispatch/'))).toEqual([])
})

test('outside a git repo the Facts block simply omits git status, and there is no herdr', async ($, on) => {
  const seen = host(on, { git: 128, answer: 'Stay here' })
  await parkAndWrite($, seen)
  const note = seen.files.get('/repo/.dispatch/MOKA-x-session-start-prompt.md')?.text ?? ''
  expect(note).toContain('## Facts (from code, not from the model)')
  expect(note).toContain('- /repo/a.ts')
  expect(note).not.toContain('git status')
})

test('an interrupted park turn adds no facts and asks nothing', async ($, on) => {
  const seen = host(on)
  await parkAndWrite($, seen, 'MOKA-x-session-start-prompt.md', { isAborted: true, reason: 'aborted' })
  expect(seen.asks).toEqual([])
  expect(seen.files.get('/repo/.dispatch/MOKA-x-session-start-prompt.md')?.text).toBe('## Goal\nship it\n')
})

test('a subagent turn ending first does not use up the park turn', async ($, on) => {
  const seen = host(on, { answer: 'Stay here' })
  await $.session.start(START)
  await park($)
  await settle(seen.clock)
  seen.files.set('/repo/.dispatch/MOKA-x-session-start-prompt.md', { text: 'n\n', mtimeMs: 2000 })
  await $.turn.complete({ ...TURN, agentId: 'sub1' })
  await settle(seen.clock)
  expect(seen.asks).toEqual([])
  await $.turn.complete(TURN)
  await settle(seen.clock)
  expect(seen.asks).toHaveLength(1)
})

test('a note rewritten under the same name is found by its new time', async ($, on) => {
  const seen = host(on, { answer: 'Stay here' })
  seen.files.set('/repo/.dispatch/MOKA-x-session-start-prompt.md', { text: 'old\n', mtimeMs: 100 })
  await $.session.start(START)
  await park($)
  await settle(seen.clock)
  seen.files.set('/repo/.dispatch/MOKA-x-session-start-prompt.md', { text: 'new\n', mtimeMs: 2000 })
  await $.turn.complete(TURN)
  await settle(seen.clock)
  expect(seen.files.get('/repo/.dispatch/MOKA-x-session-start-prompt.md')?.text).toContain('## Facts (from code')
})

test('no new note: one toast, no question', async ($, on) => {
  const seen = host(on)
  await $.session.start(START)
  await park($)
  await settle(seen.clock)
  await $.turn.complete(TURN)
  await settle(seen.clock)
  expect(seen.asks).toEqual([])
  expect(seen.toasts).toEqual(['No new note appeared in .dispatch. Staying here.'])
})

test('a stored path left from long ago is not seeded into a later chat', async ($, on) => {
  const seen = host(on, { store: { 'park.seed': { note: 'MOKA-old-session-start-prompt.md', dir: '.dispatch', at: -999_999 } } })
  await $.session.start(START)
  await $.session.end({ reason: 'clear', sessionId: 's1', resume: {} as never })
  await settle(seen.clock)
  expect(seen.submitted).toEqual([])
  expect(seen.store.has('park.seed')).toBe(false)
})

test('a stored path survives until the new chat takes it, then is used once', async ($, on) => {
  const seen = host(on, { store: { 'park.seed': { note: 'MOKA-y-session-start-prompt.md', dir: '.dispatch', at: 900 } } })
  await $.session.start(START)
  await settle(seen.clock)
  await $.session.end({ reason: 'clear', sessionId: 's1', resume: {} as never })
  await settle(seen.clock)
  expect(seen.submitted.filter(t => t === 'Read .dispatch/MOKA-y-session-start-prompt.md and follow it.')).toHaveLength(1)
})

test('the park request keeps the /save step and the Kanzo step, in order, before the headings reply step', async ($, on) => {
  const seen = host(on, { tools: ['mcp__kanzo__list_tasks'] })
  await $.session.start(START)
  await park($)
  await settle(seen.clock)
  const sent = seen.submitted[0] ?? ''
  const at = ['1. Save this session. Ask no questions.', '2. Write the start prompt', 'MOKA-<topic>-session-start-prompt.md', '3. If the kanzo MCP server', 'Skip it when kanzo is not connected.', '4. Reply with the file path'].map(t => sent.indexOf(t))
  expect(at.every(n => n >= 0)).toBe(true)
  expect([...at].sort((a, b) => a - b)).toEqual(at)
})

test('only the park note counts: another MOKA file changed by the turn is not taken for it', async ($, on) => {
  const seen = host(on, { answer: 'Stay here' })
  await $.session.start(START)
  await park($)
  await settle(seen.clock)
  seen.files.set('/repo/.dispatch/MOKA-other-next-session.md', { text: 'x\n', mtimeMs: 2000 })
  await $.turn.complete(TURN)
  await settle(seen.clock)
  expect(seen.asks).toEqual([])
  expect(seen.files.get('/repo/.dispatch/MOKA-other-next-session.md')?.text).toBe('x\n')
})

test('files edited by /save inside the park turn appear in the Facts block', async ($, on) => {
  const seen = host(on, { answer: 'Stay here' })
  await $.session.start(START)
  await park($)
  await settle(seen.clock)
  seen.messages.push(msg('assistant', 'saved', [{ tool: 'Write', input: { file_path: '/repo/memory/saved.md' } }]))
  seen.files.set('/repo/.dispatch/MOKA-x-session-start-prompt.md', { text: '## Goal\nx\n', mtimeMs: 2000 })
  await $.turn.complete(TURN)
  await settle(seen.clock)
  expect(seen.files.get('/repo/.dispatch/MOKA-x-session-start-prompt.md')?.text).toContain('- /repo/memory/saved.md')
})

test('an agent persona in the environment still gets the park commands', async ($, on) => {
  const seen = host(on, { env: { AGENT_NAME: 'reviewer' } })
  await $.session.start(START)
  expect(seen.commands).toContain('park')
})

test('layout gives .dispatch with MOKA notes, or .park with park notes', () => {
  expect(layout(true)).toMatchObject({ dir: '.dispatch', nameTemplate: 'MOKA-<topic>-session-start-prompt.md', glob: 'MOKA*.md' })
  expect(layout(false)).toMatchObject({ dir: '.park', nameTemplate: 'park-<topic>.md', glob: 'park-*.md' })
  expect(layout(true).pattern.test('MOKA-x-session-start-prompt.md')).toBe(true)
  expect(layout(true).pattern.test('MOKA-other-next-session.md')).toBe(false)
  expect(layout(false).pattern.test('park-x.md')).toBe(true)
  expect(layout(false).pattern.test('MOKA-x-session-start-prompt.md')).toBe(false)
})

test('with .dispatch the request names the MOKA path, without it the .park path', async ($, on) => {
  const withDispatch = host(on)
  await $.session.start(START)
  await park($)
  await settle(withDispatch.clock)
  expect(withDispatch.submitted[0]).toContain('.dispatch/MOKA-<topic>-session-start-prompt.md')
})

test('without .dispatch the request names .park/park-<topic>.md', async ($, on) => {
  const seen = host(on, { noDispatch: true })
  await $.session.start(START)
  await park($)
  await settle(seen.clock)
  expect(seen.submitted[0]).toContain('.park/park-<topic>.md')
  expect(seen.submitted[0]).not.toContain('.dispatch')
})

test('without .dispatch a park-*.md note is found, given facts, and seeded as the first prompt', async ($, on) => {
  const seen = host(on, { noDispatch: true })
  await $.session.start(START)
  await park($)
  await settle(seen.clock)
  seen.files.set('/repo/.park/park-x.md', { text: '## Goal\nship it\n', mtimeMs: 2000 })
  await $.turn.complete(TURN)
  await settle(seen.clock)
  expect(seen.files.get('/repo/.park/park-x.md')?.text).toContain('## Facts (from code')
  expect(seen.cleared).toBe(1)

  await $.session.end({ reason: 'clear', sessionId: 's1', resume: {} as never })
  await settle(seen.clock)
  expect(seen.submitted.at(-1)).toBe('Read .park/park-x.md and follow it.')
})

test('a kanzo tool in the tool list adds the Kanzo step and moves the reply to step 4; none leaves it at step 3', async ($, on) => {
  const withKanzo = host(on, { tools: ['Read', 'mcp__kanzo__create_task'] })
  await $.session.start(START)
  await park($)
  await settle(withKanzo.clock)
  expect(withKanzo.submitted[0]).toContain('3. If the kanzo MCP server')
  expect(withKanzo.submitted[0]).toContain('4. Reply with the file path')
})

test('no kanzo tool: no Kanzo step, and the reply is step 3', async ($, on) => {
  const seen = host(on, { tools: ['Read', 'mcp__other__thing'] })
  await $.session.start(START)
  await park($)
  await settle(seen.clock)
  expect(seen.submitted[0]).not.toContain('kanzo')
  expect(seen.submitted[0]).toContain('3. Reply with the file path')
})

test('/save registers and submits the save prompt; vestige is in it only when `which vestige` succeeds', async ($, on) => {
  const seen = host(on, { which: ['vestige'] })
  await $.session.start(START)
  expect(seen.commands).toContain('save')
  const out = await $.command.run({ command: 'save', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 } })
  expect(out.text).toMatch(/^Saving this session\./)
  await settle(seen.clock)
  expect(seen.submitted).toHaveLength(1)
  expect(seen.submitted[0]).toContain('Save this session. Ask no questions.')
  expect(seen.submitted[0]).toContain('vestige ingest')
  expect(seen.submitted[0]).not.toContain('ByteRover')
})

test('/save names vestige as skipped when `which vestige` fails', async ($, on) => {
  const seen = host(on, { which: [], noMemory: true })
  await $.session.start(START)
  await $.command.run({ command: 'save', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 } })
  await settle(seen.clock)
  expect(seen.submitted[0]).not.toContain('vestige ingest')
  expect(seen.submitted[0]).toContain('Vestige (vestige CLI not found)')
  expect(seen.submitted[0]).toContain('Claude memory (memory folder not found)')
})

test('/save registers whatever persona the session has', async ($, on) => {
  const reviewer = host(on, { env: { AGENT_NAME: 'reviewer' } })
  await $.session.start(START)
  expect(reviewer.commands).toContain('save')
})

test('a clash toast appears when command.list holds another plugin /save, and not otherwise', async ($, on) => {
  const seen = host(on, { commands: [{ name: 'save', plugin: 'other-mod' }, { name: 'park', plugin: 'park' }] })
  await $.session.start(START)
  expect(seen.toasts).toEqual(['Another plugin (other-mod) also has /save. Which one runs is not defined by the mod API; rename or disable one.'])
})

test('no clash toast when no other plugin has /save', async ($, on) => {
  const seen = host(on, { commands: [{ name: 'save', plugin: 'park' }] })
  await $.session.start(START)
  expect(seen.toasts).toEqual([])
})

test('/save carries the session code, the agent and the command that reopens it', async ($, on) => {
  const seen = host(on, { which: ['vestige'], env: { PARK_AGENT_VAR: 'AGENT_NAME', AGENT_NAME: 'reviewer' } })
  await $.session.start(START)
  await $.command.run({ command: 'save', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 } })
  await settle(seen.clock)
  expect(seen.submitted[0]).toContain('cd /repo && AGENT_NAME=reviewer claude --resume code-1')
  expect(seen.submitted[0]).toContain('--tags session,reviewer')
  expect(seen.submitted[0]).toContain('Session code-1"')
})

test('/save leaves the agent out when PARK_AGENT_VAR is not set, or is not a variable name', async ($, on) => {
  const seen = host(on, { which: ['vestige'], env: { AGENT_NAME: 'reviewer', PARK_AGENT_VAR: 'x; rm' } })
  await $.session.start(START)
  await $.command.run({ command: 'save', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 } })
  await settle(seen.clock)
  expect(seen.submitted[0]).toContain('cd /repo && claude --resume code-1')
  expect(seen.submitted[0]).not.toContain('reviewer')
})

test('the facts block says how to reopen the session', () => {
  expect(factsBlock({ reopen: 'claude --resume x' })).toContain('### Reopen this session\n```\nclaude --resume x')
  expect(factsBlock({})).not.toContain('Reopen')
})
