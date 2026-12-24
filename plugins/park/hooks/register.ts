import type { EngineInterface, Register } from 'claude-code'
import { FACTS_HEADING, type Layout, editedFiles, factsBlock, lastPrompts, layout, parkPrompt, seedLine } from './note'
import { type Plan, type Session, memoryDirFor, reopen, savePrompt } from './save'

type Agent = {
  pane_id: string
  tab_id: string
  agent: string
  agent_status: string
  name?: string
  terminal_title_stripped?: string
}

// saving: the save prompt is out. busy: the tab was mid-task, so nothing was sent.
type Outcome = 'saving' | 'saved' | 'blocked' | 'busy' | 'failed'
type Tab = { agent: Agent; outcome: Outcome }

// process.run allows ten minutes at most; herdr gives up half a minute before that.
const SAVE_WAIT_MS = 540_000
// A note older than this is not offered at session start.
const FRESH_DAYS = 3

// Where a "Clear and continue" answer waits for the new chat, and how long it stays valid.
const SEED_KEY = 'park.seed'
const SEED_FRESH_MS = 120_000
const SEED_TRIES = 6

const CLAUDE_SAVE =
  '/save take the recommended bundle automatically, ask nothing, skip every version-control step'
const CODEX_SAVE =
  'Save your work now. Write or update your handoff file inside this worktree, ending with a "Save" section: what was done, what was not checked, dead ends, and anything a later session needs. Copy your check scripts (scripts only, no data) into .dispatch/codex-scripts/<task>/. Then stop.'

// The tabs of the last /park, by pane. A reload empties it; /park close then asks for a new /park.
let tabs = new Map<string, Tab>()
// The tab this session runs in; /park close never closes it, even when another agent shares it.
let ownTab: string | undefined
let isParking = false
let clearStatus: { cancel: () => void } | undefined
// Set when the park request goes out: the notes that already existed, so the new one can be told apart.
let awaiting: Map<string, number> | undefined

const label = (a: Agent) => (a.name ?? a.terminal_title_stripped ?? a.pane_id).slice(0, 28)

const lines = (list: Iterable<Tab>) =>
  [...list].map(t => `${t.outcome.padEnd(7)} ${t.agent.agent.padEnd(7)} ${label(t.agent)}`).join('\n')

async function herdr($: EngineInterface, args: readonly string[], timeoutMs?: number) {
  const session = await $.env.get('HERDR_SESSION')
  if (session === undefined || (await $.env.get('HERDR_PANE_ID')) === undefined) return undefined

  return $.process.run(['herdr', '--session', session, ...args], timeoutMs === undefined ? undefined : { timeoutMs })
}

async function others($: EngineInterface): Promise<Agent[] | undefined> {
  const ran = await herdr($, ['agent', 'list'])
  if (ran === undefined || ran.exitCode !== 0) return undefined
  const self = await $.env.get('HERDR_PANE_ID')
  const agents: Agent[] = JSON.parse(ran.stdout).result.agents
  ownTab = agents.find(a => a.pane_id === self)?.tab_id ?? ownTab

  return agents.filter(a => a.pane_id !== self)
}

// A .dispatch folder marks a project that already keeps MOKA notes there; any other project gets .park.
async function where($: EngineInterface): Promise<Layout> {
  const cwd = await $.session.cwd()
  try {
    await $.fs.list(`${cwd}/.dispatch`)

    return layout(true)
  } catch {
    return layout(false)
  }
}

// A mod may not know whether kanzo is connected until it asks the tool list.
async function hasKanzo($: EngineInterface) {
  try {
    return (await $.tool.list()).some(t => t.name.startsWith('mcp__kanzo__'))
  } catch {
    return false
  }
}

// A command hook may not submit a prompt itself (it holds the turn the prompt would wait on),
// so the prompt goes out from a timer just after the hook has answered.
function later($: EngineInterface, text: string) {
  $.clock.after(250, () => void $.prompt.submit({ text, asUser: true }))
}

// Who runs this session, when PARK_AGENT_VAR names the environment variable that says it.
async function thisAgent($: EngineInterface): Promise<Session['agent']> {
  const variable = await $.env.get('PARK_AGENT_VAR')
  if (!variable || !/^[A-Za-z_]\w*$/.test(variable)) return undefined
  // $.env.get takes only a literal name, so printenv reads this one.
  const name = (await $.process.run(['printenv', variable])).stdout.trim()
  return name ? { name, variable } : undefined
}

// The session code, so the saved session can be reopened. Left out when the host does not give one.
async function thisSession($: EngineInterface): Promise<Session | undefined> {
  try {
    return { id: await $.session.id(), cwd: await $.session.cwd(), agent: await thisAgent($) }
  } catch {
    return undefined
  }
}

// A layer that cannot be found is left out of the plan and named as skipped, never an error.
async function layers($: EngineInterface, dir: string): Promise<Plan> {
  const configDir = (await $.env.get('CLAUDE_CONFIG_DIR')) ?? `${await $.env.get('HOME')}/.claude`
  const memoryDir = memoryDirFor(await $.session.cwd(), configDir)
  const has = async (cmd: string) => {
    try {
      return (await $.process.run(['which', cmd])).exitCode === 0
    } catch {
      return false
    }
  }
  const found = await $.fs.list(memoryDir).then(() => true, () => false)

  return { dir, memoryDir: found ? memoryDir : undefined, vestige: await has('vestige'), session: await thisSession($) }
}

// The park request goes out once the tabs have settled; remember which notes exist before the model writes one.
async function sendPark($: EngineInterface, tabList: string) {
  const lay = await where($)
  try {
    const cwd = await $.session.cwd()
    awaiting = new Map((await $.fs.list(`${cwd}/${lay.dir}`)).map(f => [f.name, f.mtimeMs]))
  } catch {
    awaiting = new Map()
  }
  later($, parkPrompt(lay, tabList, { kanzo: await hasKanzo($), saveStep: savePrompt(await layers($, lay.dir)) }))
}

// The note the park turn wrote: new, or changed since the request went out.
async function writtenNote($: EngineInterface, before: Map<string, number>): Promise<string | undefined> {
  const cwd = await $.session.cwd()
  const lay = await where($)
  const fresh = (await $.fs.list(`${cwd}/${lay.dir}`))
    .filter(f => lay.pattern.test(f.name) && before.get(f.name) !== f.mtimeMs)
    .sort((a, b) => b.mtimeMs - a.mtimeMs)

  return fresh[0]?.name
}

// Adds what the code can read for itself. Appends only; a part that fails is left out.
async function addFacts($: EngineInterface, path: string) {
  const parts: Parameters<typeof factsBlock>[0] = {}
  const session = await thisSession($)
  if (session !== undefined) parts.reopen = reopen(session)
  try {
    const messages = await $.session.messages()
    parts.files = editedFiles(messages)
    parts.prompts = lastPrompts(messages, 5)
  } catch {}
  try {
    const git = await $.process.run(['git', 'status', '--short'])
    if (git.exitCode === 0) parts.git = git.stdout
  } catch {}
  // No append call exists in the mod API, so the note is read whole and written back with the block on the end.
  const text = await $.fs.read(path)
  if (typeof text !== 'string' || text.includes(FACTS_HEADING)) return
  await $.fs.write(path, text.replace(/\s*$/, '\n') + factsBlock(parts))
}

// After the park turn: add the facts, then ask once whether to continue in a fresh chat.
async function finishPark($: EngineInterface, before: Map<string, number>) {
  const { dir } = await where($)
  const note = await writtenNote($, before)
  if (note === undefined) return $.ui.toast(`No new note appeared in ${dir}. Staying here.`, { timeoutMs: 15_000 })
  const cwd = await $.session.cwd()
  try {
    await addFacts($, `${cwd}/${dir}/${note}`)
  } catch {
    return $.ui.toast(`Could not add the facts to ${dir}/${note}. Staying here.`, { timeoutMs: 15_000 })
  }

  let answer = 'Stay here'
  try {
    answer = await $.ui.ask('Note saved. Continue in a fresh chat?', ['Clear and continue', 'Stay here'])
  } catch {}
  if (answer !== 'Clear and continue') return

  try {
    await $.store.set(SEED_KEY, { note, dir, at: await $.clock.now() })
    await $.command.run({ command: 'clear' })
  } catch {
    await $.store.delete(SEED_KEY).catch(() => {})
    $.ui.toast('Could not clear the chat. Staying here.', { timeoutMs: 15_000 })
  }
}

// The new chat's first prompt. The path is taken out of the store before it is used, so it fires once;
// a chat that is not ready yet gets another go a moment later.
function seed($: EngineInterface, triesLeft = SEED_TRIES) {
  $.clock.after(500, () => {
    void (async () => {
      const held = (await $.store.get(SEED_KEY)) as { note?: string; dir?: string; at?: number } | undefined
      if (held?.note === undefined || held.dir === undefined) return
      if ((await $.clock.now()) - (held.at ?? 0) > SEED_FRESH_MS) return void (await $.store.delete(SEED_KEY))
      try {
        await $.prompt.submit({ text: seedLine(held.dir, held.note), asUser: true })
        await $.store.delete(SEED_KEY)
      } catch {
        if (triesLeft > 1) seed($, triesLeft - 1)
        else await $.store.delete(SEED_KEY).catch(() => {})
      }
    })().catch(() => {})
  })
}

function show($: EngineInterface) {
  $.ui.status(tabs.size === 0 ? undefined : `park: ${[...tabs.values()].map(t => `${label(t.agent)} ${t.outcome}`).join(', ')}`)
}

// ponytail: "saved" means the tab took the save prompt and went quiet. The pane is not read to
// confirm the save itself; add a `herdr agent read` check if a false "saved" ever shows up.
async function save($: EngineInterface, tab: Tab) {
  const text = tab.agent.agent === 'codex' ? CODEX_SAVE : CLAUDE_SAVE
  try {
    const ran = await herdr(
      $,
      ['agent', 'prompt', tab.agent.pane_id, text, '--wait', '--timeout', String(SAVE_WAIT_MS)],
      SAVE_WAIT_MS + 30_000,
    )
    const status = ran?.exitCode === 0 ? /"agent_status":"(\w+)"/.exec(ran.stdout)?.[1] : undefined
    tab.outcome = status === 'idle' || status === 'done' ? 'saved' : status === 'blocked' ? 'blocked' : 'failed'
  } catch {
    tab.outcome = 'failed'
  }
  show($)
}

async function close($: EngineInterface) {
  const all = [...tabs.values()]
  if (all.length === 0) return { text: 'Nothing parked. Run /park first.' }
  // A saved tab that was given new work since is no longer safe to close.
  const current = await others($)
  if (current === undefined) return { text: 'Not closing. Could not read the tab list from herdr.' }
  // Match by tab: an agent that started in a parked tab after /park has a new pane id.
  const workingTabs = new Set(current.filter(a => a.agent_status === 'working').map(a => a.tab_id))
  const open = all.filter(t => t.outcome !== 'saved' || workingTabs.has(t.agent.tab_id))
  if (open.length > 0) return { text: `Not closing. These tabs are not saved, or are working again:\n${lines(open)}` }

  const ids = new Set(all.map(t => t.agent.tab_id))
  ids.delete(ownTab ?? '')
  const failed = new Set<string>()
  for (const id of ids) {
    const ran = await herdr($, ['tab', 'close', id])
    // A failed close stays in `tabs`, so /park close can be run again.
    if (ran?.exitCode !== 0) failed.add(id)
  }
  tabs = new Map([...tabs].filter(([, t]) => failed.has(t.agent.tab_id)))
  show($)
  const closed = ids.size - failed.size
  const text = `Closed ${closed} saved tab${closed === 1 ? '' : 's'}.`

  return { text: failed.size === 0 ? text : `${text} Could not close ${failed.size}; run /park close again.` }
}

// The newest note in this project's note folder, no older than `days`.
async function newestNote($: EngineInterface, lay: Layout, days: number): Promise<string | undefined> {
  const cwd = await $.session.cwd()
  try {
    const ran = await $.process.run([
      'find', `${cwd}/${lay.dir}`, '-maxdepth', '1', '-name', lay.glob, '-mtime', `-${days}`, '-exec', 'ls', '-t', '{}', '+',
    ])

    return ran.exitCode === 0 ? ran.stdout.split('\n')[0]?.split('/').pop() || undefined : undefined
  } catch {
    return undefined
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    // No persona gate: the commands register in every interactive session (Varun, 2026-11-26).
    if (e.isInteractive) {
      // In case the engine starts a session after /clear instead of only ending one.
      seed($)
      await $.command.register({
        name: 'park',
        description: 'Save this tab and write a note for the next session. In herdr, also saves the other agent tabs; /park close closes them',
        immediate: true,
      })
      await $.command.register({
        name: 'unpark',
        description: 'Pick up the newest next-session note',
        immediate: true,
      })
      await $.command.register({
        name: 'save',
        description: 'Write a session note and store it in the Claude memory folder and vestige (those that exist)',
        immediate: true,
      })
      // The API only refuses built-in names and gives no winner between plugins, so a clash can only be reported.
      const clash = await $.command.list().then(
        list => list.find(c => c.name === 'save' && c.plugin !== 'park'),
        () => undefined,
      )
      if (clash !== undefined) {
        $.ui.toast(`Another plugin (${clash.plugin ?? clash.source}) also has /save. Which one runs is not defined by the mod API; rename or disable one.`, { timeoutMs: 15_000 })
      }
      const note = await newestNote($, await where($), FRESH_DAYS)
      if (note !== undefined) {
        $.ui.toast(`Parked note: ${note}. Type /unpark to pick it up.`, { timeoutMs: 15_000 })
      }
    }

    return next(e)
  })

  // A /clear fires no session.start, only this; the chat it opens gets the note as its first prompt.
  on('session.end', ($, e, next) => {
    if (e.reason === 'clear') seed($)

    return next(e)
  })

  // The park turn is over: add the facts and offer the fresh chat. An interrupted turn offers nothing.
  on('turn.complete', ($, e, next) => {
    if (e.agentId === undefined && awaiting !== undefined) {
      const before = awaiting
      awaiting = undefined
      if (!e.isAborted) {
        void finishPark($, before).catch(() => $.ui.toast('Park could not finish. Staying here.', { timeoutMs: 15_000 }))
      }
    }

    return next(e)
  })

  on('command.run', { command: 'park' }, async ($, e) => {
    if (e.args.trim() === 'close') return close($)
    if (isParking) return { text: `Already parking:\n${lines(tabs.values())}` }

    clearStatus?.cancel()
    isParking = true
    let agents: Agent[]
    try {
      agents = (await others($)) ?? []
    } catch (err) {
      isParking = false
      throw err
    }
    const first = (a: Agent): Outcome =>
      a.agent_status === 'working' ? 'busy' : a.agent_status === 'blocked' ? 'blocked' : 'saving'
    tabs = new Map(agents.map(a => [a.pane_id, { agent: a, outcome: first(a) }]))
    show($)

    const sent = [...tabs.values()].filter(t => t.outcome === 'saving')
    void Promise.all(sent.map(t => save($, t))).then(() => {
      isParking = false
      void sendPark($, lines(tabs.values()))
      // the line has done its job once the note is going out; /park close still works from `tabs`
      clearStatus = $.clock.after(60_000, () => $.ui.status(undefined))
    })

    return {
      text:
        agents.length === 0
          ? 'No other agent tabs. Saving this tab and writing the next-session note.'
          : `Parking ${agents.length} tab${agents.length === 1 ? '' : 's'}. This tab saves once they settle.\n${lines(tabs.values())}`,
    }
  })

  on('command.run', { command: 'save' }, async $ => {
    const plan = await layers($, (await where($)).dir)
    later($, savePrompt(plan))
    const names = (present: boolean) =>
      [['Claude memory', plan.memoryDir !== undefined], ['Vestige', plan.vestige]]
        .filter(([, has]) => has === present)
        .map(([name]) => name)
        .join(', ') || 'none'

    return { text: `Saving this session. Layers: ${names(true)}; skipped: ${names(false)}.` }
  })

  on('command.run', { command: 'unpark' }, async $ => {
    const lay = await where($)
    const note = await newestNote($, lay, 3650)
    if (note === undefined) return { text: 'No next-session note found.' }
    later($, seedLine(lay.dir, note))

    return { text: `Picking up ${note}.` }
  })
}
