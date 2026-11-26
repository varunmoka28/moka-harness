import type { SessionMessage } from 'claude-code'

export const FACTS_HEADER = 'Facts kept from before the compaction (copied, not summarized):'

// Long prompts and command output are cut so one huge paste cannot fill the note.
const CUT = 600
// Only the newest earlier prompts are kept, so the note does not grow with every compaction.
const MAX_EARLIER = 10
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

const cut = (s: string) => (s.length > CUT ? `${s.slice(0, CUT)}...` : s)
const str = (v: unknown) => (typeof v === 'string' ? v : undefined)

export function buildFacts(messages: readonly SessionMessage[]): string | undefined {
  const msgs = Array.isArray(messages) ? messages : []
  const users = msgs.filter((m) => m?.role === 'user' && typeof m.text === 'string' && m.text !== '' && !m.text.startsWith(FACTS_HEADER))
  const tools = msgs.flatMap((m) => (Array.isArray(m?.toolUses) ? m.toolUses : [])).filter((t) => t && typeof t === 'object')
  const sections: string[] = []

  const last = users.at(-1)
  if (last) sections.push(`Last prompt:\n${last.text}`)

  // A note from an earlier compaction is not a prompt, so skipping it keeps notes from stacking.
  const earlier = users.slice(0, -1).slice(-MAX_EARLIER)
  if (earlier.length) sections.push(`Earlier prompts:\n${earlier.map((m) => `- ${cut(m.text)}`).join('\n')}`)

  // Errored edits changed nothing on disk, so they are not counted.
  const counts = new Map<string, number>()
  for (const t of tools) {
    if (!EDIT_TOOLS.has(t.tool) || t.isError) continue
    const path = str(t.input?.file_path) ?? str(t.input?.notebook_path)
    if (path) counts.set(path, (counts.get(path) ?? 0) + 1)
  }
  if (counts.size) {
    const rows = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    sections.push(`Files edited:\n${rows.map(([p, n]) => `- ${p} (${n} edit${n === 1 ? '' : 's'})`).join('\n')}`)
  }

  // Each TodoWrite replaces the whole list, so only the last call is current.
  const todos = tools.filter((t) => t.tool === 'TodoWrite').at(-1)?.input?.todos
  const open = (Array.isArray(todos) ? todos : []).flatMap((x) => {
    const content = str(x?.content)
    const status = str(x?.status)
    return content && status && status !== 'completed' ? [`- [${status}] ${content}`] : []
  })
  if (open.length) sections.push(`Open todos:\n${open.join('\n')}`)

  const failed = tools.filter((t) => t.tool === 'Bash' && t.isError).at(-1)
  if (failed) {
    const out = str(failed.text)
    sections.push(`Last failed command:\nCommand: ${str(failed.input?.command) ?? ''}${out ? `\n${cut(out)}` : ''}`)
  }

  return sections.length ? `${FACTS_HEADER}\n${sections.join('\n\n')}` : undefined
}
