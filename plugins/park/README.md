<p align="center">
  <img src="assets/banner.svg" alt="park: Save the session, write a note, pick it up tomorrow with /unpark." width="100%">
</p>

## What it does

`/park` saves your work in the current Claude Code tab and writes a short note for your next session. `/unpark` reads that note and picks up where you stopped.

- `/park` saves this tab and writes the next-session note. The note has ten headings: Goal, Done, Open, First step, Decisions and why, Ruled out, Files read and edited, Skills and tools used, Sources and links, Verify command.
- When the note is done, a `## Facts (from code, not from the model)` block is added: the files edited this session, the `git status --short` lines (left out outside a git repo) your last five prompts word for word, and the command that reopens the session.
- You are then asked "Note saved. Continue in a fresh chat?". "Clear and continue" runs `/clear` and the new chat starts with "Read .park/<note> and follow it." "Stay here", Escape, or any error leaves your chat as it was.
- `/unpark` reads the newest note and follows it. At session start, a short message tells you if a note from the last 3 days exists.
- `/save` writes a short session note (the session code with the command that reopens it, then Done, Not checked, Dead ends, Next step) and stores it in each memory layer you have: the Claude memory folder for this project (`${CLAUDE_CONFIG_DIR:-~/.claude}/projects/<project>/memory/`, one file and one `MEMORY.md` line) and `vestige ingest`. A layer whose folder or command is missing is skipped, and the reply says which ran. `/park` does the same save as its first step.
- If your agents are told apart by an environment variable, set `PARK_AGENT_VAR` to its name (for example `PARK_AGENT_VAR=AGENT_NAME`). `/save` and `/park` then put it in the reopen command and tag the Vestige entry with its value.
- With herdr (see below), `/park` also asks every other idle agent tab to save first, and `/park close` closes the tabs that saved.

Notes go to the `.park/` folder of the project, as `.park/park-<topic>.md`. If the project already has a `.dispatch/` folder, notes go there instead, as `.dispatch/MOKA-<topic>-session-start-prompt.md`. Nothing to set: the folder is detected each time. The `/save` note goes in the same folder as `save-<topic>.md`. You may want to add `.park/` to your `.gitignore`.

If the `kanzo` MCP server is connected, `/park` also asks Claude to update this work's Kanzo card. Without it, that step is left out.

## What it needs

Claude Code 2.1.287 or newer. macOS or Linux for the full feature set: finding notes uses `find`, so on Windows `/unpark` and the session-start message will not find your notes. `git` is used once per `/park`; it is skipped if it fails.

[herdr](https://herdr.dev) is optional. Both commands work without it. Only inside a herdr session (when `HERDR_SESSION` and `HERDR_PANE_ID` are set) does the plugin run the `herdr` binary. Without it, `/park` saves only this tab and `/park close` reports "Nothing parked" and does nothing.

Install: `claude plugin install park@moka-harness`.

## Hook events it uses

`session.start`, `session.end`, `turn.complete`, `command.run` (`/park`, `/unpark`, `/save`).

## What it deletes or stops

Nothing is deleted. `/park close`, in herdr only, closes the agent tabs of other terminal sessions that saved successfully. It acts only after you type it, only on tabs that `/park` itself asked to save, and it refuses if any of them did not save or has started working again. It never closes the tab you are in. Without herdr it closes nothing.

## What it sends off the machine

Nothing from the plugin. No network. `/save` asks Claude to run `vestige ingest` with a summary of the note; what vestige does with it is up to vestige. It reads the `.park` folder and writes the note and facts block there. The note is written by Claude in the normal session, so it costs one model turn for each tab parked plus one for this tab. The facts block and the fresh-chat step use no model.

## Known limits

- "Saved" means the tab took the save request and went quiet; the plugin does not read the tab to confirm.
- The list of parked tabs is kept in memory. If you reload Claude Code after `/park`, run `/park` again before `/park close`.
- Another plugin may also provide `/save` (for example an Obsidian one). The mod API gives no rule for which one wins, so park shows a message at session start when it sees a second `/save`. Disable or rename one.
- Busy tabs are skipped, not interrupted. They are listed in the note.
- The facts block is read from the session's record. If a part cannot be read, that part is left out.

## License

MIT
