import { expect, test } from 'claude-code/testing'
import type { SessionMessage } from 'claude-code'
import { FACTS_HEADER, buildFacts } from '../hooks/facts'

const user = (text: string): SessionMessage => ({ role: 'user', text, toolUses: [] })
const asst = (...toolUses: { tool: string; input: Record<string, unknown>; isError?: true; text?: string }[]) =>
  ({ role: 'assistant', text: '', toolUses: toolUses.map((t, i) => ({ tool_use_id: `t${i}`, ...t })) }) as unknown as SessionMessage
const edit = (file_path: string, isError?: true) => ({ tool: 'Edit', input: { file_path }, isError })

test('last prompt in full, earlier prompts cut at 600 with ...', () => {
  const long = 'x'.repeat(700)
  const out = buildFacts([user(long), user(long)])!
  expect(out.startsWith(`${FACTS_HEADER}\nLast prompt:\n${long}`)).toBe(true)
  const earlier = out.split('Earlier prompts:\n')[1]
  expect(earlier).toBe(`- ${'x'.repeat(600)}...`)
})

test('keeps only the newest 10 earlier prompts, oldest first', () => {
  const msgs = Array.from({ length: 13 }, (_, i) => user(`p${i}`))
  const out = buildFacts(msgs)!
  expect(out).toContain('Last prompt:\np12')
  expect(out).not.toContain('- p0\n')
  expect(out).not.toContain('- p1\n')
  expect(out).toContain('- p2\n')
  expect(out.indexOf('- p2\n')).toBeLessThan(out.indexOf('- p11'))
})

test('tool-result-only user messages are ignored', () => {
  const out = buildFacts([user('real'), user(''), user('')])!
  expect(out).toContain('Last prompt:\nreal')
  expect(out).not.toContain('Earlier prompts:')
})

test('counts edits per path, sorted by count then path, skipping errored ones', () => {
  const out = buildFacts([
    user('go'),
    asst(edit('/b'), edit('/a'), edit('/b'), edit('/c', true)),
    asst({ tool: 'Write', input: { file_path: '/a' } }, { tool: 'NotebookEdit', input: { notebook_path: '/n.ipynb' } }),
  ])!
  expect(out).toContain('Files edited:\n- /a (2 edits)\n- /b (2 edits)\n- /n.ipynb (1 edit)')
  expect(out).not.toContain('/c')
})

test('open todos come from the last TodoWrite and drop completed ones', () => {
  const out = buildFacts([
    user('go'),
    asst({ tool: 'TodoWrite', input: { todos: [{ content: 'old', status: 'pending' }] } }),
    asst({
      tool: 'TodoWrite',
      input: { todos: [{ content: 'a', status: 'completed' }, { content: 'b', status: 'in_progress' }, { content: 'c', status: 'pending' }, { nope: 1 }, null] },
    }),
  ])!
  expect(out).toContain('Open todos:\n- [in_progress] b\n- [pending] c')
  expect(out).not.toContain('old')
  expect(out).not.toContain('] a')
})

test('last failed Bash is the last errored one; successes are ignored', () => {
  const out = buildFacts([
    user('go'),
    asst({ tool: 'Bash', input: { command: 'first' }, isError: true, text: 'boom1' }),
    asst({ tool: 'Bash', input: { command: 'second' }, isError: true, text: 'y'.repeat(700) }),
    asst({ tool: 'Bash', input: { command: 'fine' }, text: 'ok' }),
  ])!
  expect(out).toContain(`Last failed command:\nCommand: second\n${'y'.repeat(600)}...`)
  expect(out).not.toContain('first')
  expect(out).not.toContain('fine')
})

test('returns undefined when there is nothing to report', () => {
  expect(buildFacts([])).toBeUndefined()
  expect(buildFacts([user(''), asst({ tool: 'Read', input: {} })])).toBeUndefined()
})

test('skips an earlier facts note so notes do not stack', () => {
  const out = buildFacts([user(`${FACTS_HEADER}\nLast prompt:\nold`), user('first'), user('now')])!
  expect(out).toContain('Earlier prompts:\n- first')
  expect(out.split(FACTS_HEADER).length).toBe(2)
})

test('malformed input does not throw', () => {
  const bad = [
    null,
    { role: 'user', text: 5 },
    { role: 'assistant', text: '', toolUses: 'x' },
    asst({ tool: 'Edit', input: { file_path: 3 } }, { tool: 'Bash', input: {}, isError: true }, { tool: 'TodoWrite', input: { todos: 'no' } }),
    { role: 'assistant', text: '', toolUses: [null, { tool: 'Edit' }] },
  ] as unknown as SessionMessage[]
  expect(() => buildFacts(bad)).not.toThrow()
  expect(buildFacts(bad)).toContain('Last failed command:\nCommand: ')
})
