# cache-clock

Shows above the prompt how many minutes are left before the prompt cache goes cold, with a button to compact the conversation.

## What it does

Claude Code keeps the start of a conversation in a prompt cache so repeat requests are cheaper. When the cache goes cold the next request re-sends everything at full price. This mod draws a countdown bar above the prompt, turns it yellow with 10 minutes left, and shows a toast at 5 minutes. A running turn refreshes the cache on every request, so the countdown only counts down between turns. A button compacts the conversation, which starts a new short prefix and resets the clock. Under the bar one line shows notes from the `unattended` and `layman` plugins.

The cache lifetime is read from the session itself. After each turn the mod reads the end of the session transcript, where each cache write says whether it went to the 1 hour or the 5 minute bucket, and the band then says `measured`. Before the first measurement (and where `tail` is missing, as on Windows) the band says `assumed` and uses `CACHE_CLOCK_TTL_MINUTES` if set, else 60 minutes. The measured value wins over the variable.

There is a similar plugin, `cache-tax`, in this marketplace. They overlap; install the one you prefer.

## What it needs

Claude Code with mods enabled, and `tail` on the path for the measurement. It declares `unattended` and `layman` as dependencies and reads their state (`unattended.on`, `layman.asks`), so installing it installs both from this marketplace. No outside binary or key.

## Hook events it uses

`session.start`, `classic.Stop`, `turn.start`, `turn.complete`, `session.compact`, `ui.render` (above the prompt).

## What it deletes or stops

Nothing. It reads the end of the session transcript and the `tail` command runs on your machine. The compact button, when you press it, replaces the conversation history with a summary, the same as `/compact`.

## What it sends off the machine

Nothing of its own. Pressing the compact button is an ordinary model call in your session.

## Install

```
claude plugin marketplace add varunmoka28/moka-harness
claude plugin install cache-clock@moka-harness
```

## License

MIT. Copyright (c) 2026 Varun Moka; measuring the cache lifetime from the session transcript is adapted from cache-clock in [ray-amjad/claude-code-mods](https://github.com/ray-amjad/claude-code-mods), MIT, copyright (c) 2026 Ray Amjad. See `LICENSE`.
