# merge-gate

Refuses a merge Claude runs when the branch touches files outside its declared scope, carries a secret, or fails its tests; stops after three failed rounds.

## What it does

When Claude runs `git merge <branch>`, `gh pr merge [<n>]` or `glab mr merge [<n>]` (also `glab mr accept`) through the Bash tool, and the branch has a scope declared in git config (`branch.<name>.scope`), the mod checks three things in order. Every file the branch changes against the base must sit inside the scope. gitleaks must find no secret in the branch's commits. The test command, if you set one, must pass in the branch's worktree. For `gh` and `glab` merges the CI result is checked as well, after the secret scan and before the tests (see CI below). The first failure refuses the merge and says why. Each gated attempt adds one line to a ledger.

After three failed rounds on one branch (three different heads), the next merge is refused without running the checks. The message tells Claude to stop and hand the branch to the orchestrator or to you.

A branch with no declared scope runs untouched, with a note on the result: `merge-gate: no scope declared for <branch>, not gated.` This covers `git merge origin/main` syncs and hand-made branches. `git merge --abort`, `--continue` and `--quit` are never gated. A merge naming two branches, or a branch name made of a variable or a command substitution, is refused because the gate cannot tell what it would merge.

Limits, plainly. The tests run on the branch as it is, not on the merged result. Only merges that Claude runs through Bash are seen; a merge you run in your own terminal is not. It does not gate `git push`, and `git pull` merges too and is not gated. It is a text check on the command line, not a sandbox: a merge hidden inside `bash -c`, `$( )`, a script or another tool can get past it. With no test command set, the result says `tests: not run`, never "passed".

## CI before a gh or glab merge

CI is checked for every `gh pr merge` and `glab mr merge`, also on a branch with no declared scope (that case runs the CI check only, with no ledger line).

| CI state | Result |
|---|---|
| All checks passed (or none reported) | merge runs |
| A check ran and failed | refused, names the failed checks, counts as a failed round |
| Checks still running | refused with "CI still running, try again in a few minutes"; not a failed round, nothing in the ledger |
| Checks never started because the CI quota ran out | the `testCommand` runs locally; if it passes the merge runs with the note "CI skipped (quota), local tests passed"; with no `testCommand` it is refused and says so |

How quota is told apart. GitLab: the pipeline failed and every failed job has `failure_reason` `ci_quota_exceeded`, which GitLab's job API reports. A mix of that and any other reason counts as a real failure. GitHub: no documented field says a run never started for lack of minutes, and `gh pr checks` shows it as a plain failure, so it is not guessed. Set an override on the branch instead:

```
git -C <repo> config branch.<branch>.ci-skip true
```

With `ci-skip true`, a failed or running CI on that branch is treated as skipped, on GitHub or GitLab, and the local `testCommand` must pass. It also covers a CI that really failed, so set it only when you know the quota is the cause, and unset it afterwards (`git config --unset branch.<branch>.ci-skip`).

## What it needs

Claude Code with plugin mods support, `git` and `gitleaks` (`brew install gitleaks`, 8.19 or newer for `gitleaks git`). When gitleaks is missing, a gated merge is refused and the refusal says so. `gh` is needed only for `gh pr merge`, and `glab` only for `glab mr merge`. One option, `testCommand`, left empty by default.

## Hook events it uses

`tool.call` on Bash.

## What it deletes or stops

It deletes nothing of yours. It can stop one merge command: the Bash call is refused and never runs. To run the tests for a branch that has no worktree of its own, it adds a temporary detached worktree under `$TMPDIR` and removes it again. It writes one ledger file in the plugin's data folder (see below).

## What it sends off the machine

Nothing of its own. No model calls. `git` and `gitleaks` run locally. For `gh pr merge` it runs `gh pr view` and `gh pr checks`, which ask GitHub for the branch names and the check results, as gh does. For `glab mr merge` it runs `glab mr view` and, when the pipeline failed, `glab api` for its jobs, which ask GitLab. Your test command runs as you and does whatever it does.

## Install

```
claude plugin marketplace add varunmoka28/moka-harness
claude plugin install merge-gate@moka-harness
```

## Set a scope

The orchestrator runs this when it creates the worktree:

```
git -C <repo> config branch.<branch>.scope "plugins/a/ docs/notes.md"
```

Entries are separated by spaces and relative to the repo root. An entry ending in `/` is a folder prefix; any other entry is exactly one file. Git config is shared by every worktree of a repo, so the session that merges reads the scope the orchestrator set, and the worker never commits it.

The test command is the plugin option `testCommand`, for example `npm test`. It runs through `sh -c` in the branch's worktree. A branch with no worktree of its own is tested in a temporary detached checkout, so the command must work from a fresh checkout (no `node_modules`).

## Clear a branch's ledger lines

The ledger is `merge-gate-ledger.jsonl` in the plugin's data folder (`$CLAUDE_PLUGIN_DATA`, or `~/.claude` when that is unset). It holds one JSON line per gated attempt: time, repo, branch, head, round, the three check results and ok. A failed head counts once however many times it is retried. There is no command to reset a branch. Delete its lines by hand, for example:

```
grep -v '"branch":"t1"' merge-gate-ledger.jsonl > ledger.tmp && mv ledger.tmp merge-gate-ledger.jsonl
```

## License

MIT.
