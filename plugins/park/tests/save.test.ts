import { expect, test } from 'claude-code/testing'
import { memoryDirFor, savePrompt } from '../hooks/save'

const ALL = { dir: '.dispatch', memoryDir: '/c/projects/p/memory', vestige: true, brv: true }

test('savePrompt lists all three layers when they exist', () => {
  const p = savePrompt(ALL)
  expect(p).toContain('.dispatch/save-<topic>.md')
  expect(p).toContain('MEMORY.md')
  expect(p).toContain('vestige ingest')
  expect(p).toContain('brv curate')
  expect(p).not.toContain('Skip these layers')
})

test('a missing layer is named as skipped and its command is absent', () => {
  const noMem = savePrompt({ ...ALL, memoryDir: undefined })
  expect(noMem).toContain('Claude memory (memory folder not found)')
  expect(noMem).not.toContain('MEMORY.md')
  const noVes = savePrompt({ ...ALL, vestige: false })
  expect(noVes).toContain('vestige CLI not found')
  expect(noVes).not.toContain('vestige ingest')
  const noBrv = savePrompt({ ...ALL, brv: false })
  expect(noBrv).toContain('brv CLI not found')
  expect(noBrv).not.toContain('brv curate')
})

test('with no layers the note step and the reply step remain', () => {
  const p = savePrompt({ dir: '.park', vestige: false, brv: false })
  expect(p).toContain('1. Write a short session note to .park/save-<topic>.md')
  expect(p).toContain('2. Reply with one line per layer')
  expect(p).not.toContain('vestige ingest')
})

test('the vestige command passes the summary as content and the note as --source', () => {
  const line = savePrompt(ALL).split('\n').find(l => l.includes('vestige ingest')) ?? ''
  expect(line).toContain('--source .dispatch/save-<topic>.md')
  expect(line).toContain('vestige ingest "<')
  expect(line).not.toMatch(/vestige ingest \S*save-<topic>/)
})

test('memoryDirFor turns every non-alphanumeric character into a dash', () => {
  expect(memoryDirFor('/work/alex/my-repo', '/h/.claude')).toBe('/h/.claude/projects/-work-alex-my-repo/memory')
  expect(memoryDirFor('/a/.b c/d', '/c')).toBe('/c/projects/-a--b-c-d/memory')
})
