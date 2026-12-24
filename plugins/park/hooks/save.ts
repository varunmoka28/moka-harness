// Pure helpers for /save: no host calls, so the tests can import them directly.

export type Session = { id: string; cwd: string; agent?: { name: string; variable: string } }
export type Plan = { dir: string; memoryDir?: string; vestige: boolean; session?: Session }

const quoted = (s: string) => (/^[\w./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`)

// The command that reopens a saved session: same folder, same agent.
export const reopen = (s: Session) =>
  `cd ${quoted(s.cwd)} && ${s.agent === undefined ? '' : `${s.agent.variable}=${quoted(s.agent.name)} `}claude --resume ${s.id}`

// Claude Code names a project's folder after its path, every character outside A-Z, a-z, 0-9 turned into '-'.
export const memoryDirFor = (cwd: string, configDir: string) =>
  `${configDir}/projects/${cwd.replace(/[^A-Za-z0-9]/g, '-')}/memory`

export const savePrompt = (plan: Plan) => {
  const note = `${plan.dir}/save-<topic>.md`
  const s = plan.session
  const first = s === undefined ? '' : ` Its first line is exactly: Session ${s.id}, reopen with: ${reopen(s)}`
  const steps = [`Write a short session note to ${note} in this worktree, with the headings Done, Not checked, Dead ends, Next step. Write "none" under an empty heading.${first}`]
  const skipped: string[] = []

  if (plan.memoryDir) {
    steps.push(
      `Claude memory: check ${plan.memoryDir} for an existing file on the same topic and update it instead of adding a duplicate. Otherwise write one file there with frontmatter (name, description, metadata with type: project) and the note as the body. Then add one line "- [Title](file.md) — hook" to ${plan.memoryDir}/MEMORY.md.`,
    )
  } else skipped.push('Claude memory (memory folder not found)')

  if (plan.vestige) {
    steps.push(
      `Vestige: run vestige ingest "<2 to 4 sentence summary of the note, with the next step>${s === undefined ? '' : ` Session ${s.id}`}" --node-type note --tags session${s?.agent === undefined ? '' : `,${s.agent.name}`} --source ${note}. The command takes the text itself, not a file path.`,
    )
  } else skipped.push('Vestige (vestige CLI not found)')

  return [
    'Save this session. Ask no questions.',
    ...steps.map((s, i) => `${i + 1}. ${s}`),
    // A missing layer is named, not an error: the machine may simply not have that tool, and the reply must show it was left out.
    ...(skipped.length > 0 ? [`Skip these layers and do nothing for them: ${skipped.join('; ')}.`] : []),
    `${steps.length + 1}. Reply with one line per layer: ran, failed (with the error) or skipped. Nothing is committed or pushed.`,
  ].join('\n')
}
