<div align="center">

<img src="assets/icon.png" width="96" alt="TabWatch icon" />

# TabWatch

**A tabbed terminal that babysits your team of AI coding agents.**

It remembers which Claude Code, Codex and OpenCode session was running in every tab, and brings them all back after a crash, update or reboot with one shortcut.

`Windows` · `macOS` · `Linux` · `bash` · `zsh` · `Electron` · `xterm.js` · made with ☕ and 🌲 in Poland

</div>

---

## Why this exists

Somewhere along the way I became a manager. Nobody told me, there was no raise, but here we are: on a normal day I have **a team of 10+ employees**. They're all AI agents.

- Two Claudes who write the code and ask permission for every `rm`.
- Three Codexes on different profiles, one of them only for work and very serious about it.
- An OpenCode intern who tries things on the side.
- And on a good day, a few more whose names I've forgotten.

Each of them sits at their own desk (a terminal tab), each is in the middle of something important, and each has a long history of meetings behind them (the conversation).

Then Windows decides to update. Or the terminal crashes. Or I close the wrong window.

The next morning the whole team shows up with amnesia. Ten empty bash prompts. A resume list with forty sessions all called *"fix the thing"*. Who was doing Jira? Who was halfway through the deploy? Who has been waiting **two hours** for me to approve `npm test`?

So I built myself a team lead. TabWatch watches the open-space: it knows who sits where, what they're working on, who's busy and who's waiting for the boss. When the office burns down, one shortcut puts everyone back at their desks with their memory intact.

There's no company behind it and no roadmap committee. It's a hobby project, written after hours in a small home office by a forest in Poland, usually while the team is busy with something else. I made it with real care, because I use it every day and losing an employee's memory hurts. 🌲

## What it does

- 🧠 **Remembers every agent session per tab.** Hooks tell TabWatch the session ID, status and context usage of each Claude Code / Codex session. Where hooks can't reach, it matches session files on disk.
- ♻️ **Restores everything in one go.** `Ctrl+Shift+R` reopens all tabs in their folders and types the right `--resume` command in each one, including custom Codex profile launchers.
- 🛟 **Never forgets a session ID.** When an agent exits, its session is kept as *last session* (plus a short history), with a **↻ Resume last** button on the tab.
- 💾 **Session snapshots.** `Ctrl+Shift+S`, automatically on quit and every 10 minutes: plain text files with ready-to-paste `cd … && claude --resume …` lines, in case everything else fails.
- 🚦 **Status at a glance.** Each tab card shows whether the agent is working, done, or **waiting for you**, and why (`Approve: Bash — npm test`, `Has a question`), plus branch, worktree, changes and context %.
- 🔔 **Gets your attention.** Notifications, a sound, and a "1 waiting" pill that jumps to the agent that has been waiting the longest.
- 🔎 **Session search.** `Ctrl+Shift+F` searches all your past Claude and Codex sessions and opens one in a new tab.
- 🎨 **High contrast by default.** VS Code High Contrast–style UI and terminal colors, with Catppuccin as an option. Right click pastes, like a real terminal. The window comes back where you left it.

## Quick start

TabWatch was born on Windows and lives there every day. **macOS and Linux support is new and experimental:** it is tested in CI on all three systems, but it hasn't met many real Macs and Linux desktops yet. If something looks off, [open an issue](https://github.com/IWinnik/tabwatch/issues). Feedback is very welcome, screenshots even more.

**Requirements:** Node.js 20+ and Git, plus:

- **Windows:** [Git for Windows](https://git-scm.com/download/win) (tabs run Git Bash).
- **macOS:** nothing extra. Tabs run your `$SHELL` (zsh or bash).
- **Linux:** `python3`, `make` and `g++`, so `npm install` can build node-pty (e.g. `sudo apt install python3 make g++`). Tabs run your `$SHELL` (bash or zsh).

### Windows

```bash
npm install
npm run install-hooks    # adds hooks to ~/.claude/settings.json and ~/.codex/hooks.json (backs them up first)
start-tabwatch.cmd       # or: npm start
```

### macOS / Linux

```bash
npm install
npm run install-hooks    # same hooks, same backups
./start-tabwatch.sh      # or: npm start
```

Tabs start your login shell through a small wrapper. It loads your own `~/.bashrc` / `~/.zshrc` as usual and tells TabWatch the current directory (OSC 7). Other shells (fish, nushell…) aren't supported yet, so those tabs run bash. `TABWATCH_SHELL=/path/to/zsh` picks the shell by hand.

**Codex:** in every Codex profile run `/hooks` once and trust the TabWatch hooks. Until you do, TabWatch finds the session from the rollout files in `~/.codex*/sessions`, which works but is slower.

**Codex profiles:** the installer detects all `~/.codex`, `~/.codex-*` homes and the launcher functions in your `~/.bashrc`. For example, with

```bash
codexw() { CODEX_HOME="$HOME/.codex-work" codex "$@"; }
```

sessions from that profile are resumed with `codexw resume <id>`. On macOS/Linux, TabWatch also looks in `~/.bash_profile`, `~/.bash_aliases` and `~/.zshrc`. You can also map them by hand in `~/.tabwatch/config.json`:

```json
{ "codexLaunchers": { "C:\\Users\\me\\.codex-work": "codexw" } }
```

## Shortcuts

On macOS, use **⌘** wherever the table says `Ctrl`: `⇧⌘P` for the palette, `⌘1..9` for tabs, `⌘C` / `⌘V` to copy and paste. Plain `Ctrl` keys always go to the terminal, so `^C` and `^R` work as usual (`Ctrl+Tab` still switches tabs). `Option` acts as Meta, which is handy for `Option+Enter` in Claude Code. The app shows the right symbols on each system.

| Shortcut | Action |
|---|---|
| `Ctrl+Shift+P` | command palette |
| `Ctrl+Shift+F` | search past sessions |
| `Ctrl+Shift+R` | restore all previous tabs |
| `Ctrl+Shift+S` | save sessions to a file |
| `Ctrl+Shift+U` | jump to the session waiting longest |
| `Ctrl+Shift+T` / `Ctrl+Shift+W` | new / close tab |
| `Ctrl+Shift+Z` | reopen closed tab |
| `Ctrl+Shift+D` | split pane |
| `Ctrl+Shift+G` | show git diff |
| `Ctrl+Shift+Q` | quit (state is kept for restore) |
| `Alt+1..9` | go to tab (9 = last) |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | next / previous tab |
| `Ctrl+Shift+←/→` | move tab |
| `F2` / double-click | rename tab |
| `Ctrl+,` | settings |
| right click | copy selection, or paste if nothing is selected (macOS: a context menu, switchable in Settings) |
| middle click | paste (Linux: the primary selection, like other Linux terminals) |

## Status dots

🔴 needs your input · 🟢 working · ⚪ ready · 🔵 context ≥ 70% · 🟡 resuming

## How it works

```
 ┌──────────── TabWatch (Electron main) ────────────┐
 │  tab ──► bash / zsh (node-pty), TABWATCH_TAB_ID   │
 │            │                                      │
 │            ▼                                      │
 │   claude / codex / opencode                       │
 │            │ hooks: bin/tabwatch-hook.js          │
 │            ▼                                      │
 │   ~/.tabwatch/tabs/<tabId>.json ──► watched ──►  state.json
 └───────────────────────────────────────────────────┘
```

- Every tab gets `TABWATCH_TAB_ID` in its environment. The agents' hooks write `session_id`, status, the reason they are waiting, the last prompt and reply, and context % to `~/.tabwatch/tabs/<id>.json`.
- The app keeps the tab list in `~/.tabwatch/state.json` and saves it on every change.
- **No hooks?** Codex sessions are matched from `<CODEX_HOME>/sessions/**/rollout-*.jsonl` across all profiles, by working directory and start time. Codex writes that file only on the first prompt, so TabWatch keeps looking for hours. OpenCode sessions come from `opencode session list` and are resumed with `opencode --session <id>`, or `--continue` as a fallback.
- **Agent exited?** When the shell prompt comes back (OSC 7, read from the live terminal output), the session moves to the tab's `lastSession` instead of disappearing.
- Git info (repo, branch, worktree, changes) is refreshed every 15 s and after each prompt.

### Files

| Path | What's in it |
|---|---|
| `~/.tabwatch/state.json` | open tabs, pending restore, recently closed |
| `~/.tabwatch/tabs/<id>.json` | live per-tab data written by the hooks |
| `~/.tabwatch/snapshots/` | session snapshots (`latest.txt` + history, last 50) |
| `~/.tabwatch/config.json` | settings (`ui` key) and Codex launcher mapping |
| `~/.tabwatch/window.json` | window position, size, maximized |

### Environment variables

| Variable | Meaning |
|---|---|
| `TABWATCH_AUTORESTORE=1` | restore tabs on start without asking |
| `TABWATCH_CLAUDE_WINDOW` | Claude context window size for % (default 200000) |
| `TABWATCH_GIT_BASH` | Windows: path to `bash.exe` |
| `TABWATCH_SHELL` | macOS/Linux: the tab shell (bash or zsh), default `$SHELL` |

## Development

```bash
npm start          # run the app
npm test           # node:test suite (no extra dependencies)
npm run smoke      # runs the real app once with a throw-away state dir: checks a tab, takes screenshots
npm run uninstall-hooks
```

CI (GitHub Actions) runs the tests and the smoke test on Windows, macOS and Linux and keeps the screenshots as artifacts. `scripts/make-icon.py` and `scripts/set-shortcut-aumid.ps1` are Windows / dev-only helpers.

The code is plain JavaScript, with no build step:

- `src/main/` is the Electron main process: PTYs, session tracking, restore, git.
- `src/renderer/` is the UI.
- `src/shared/` holds code used by both and by the hook.
- `bin/` holds the hook and status line scripts the agents call.

## Where it's going

See [VISION.md](VISION.md) for the principles (the main one: **never lose a session**) and what's next.

## License

[MIT](LICENSE). Use it, fork it, hire more agents.

## FAQ

**Does it send anything anywhere?** No. Everything stays in `~/.tabwatch` and your agents' own folders.

**macOS / Linux?** Yes, experimentally. TabWatch grew up on Windows and Git Bash, because that's what runs in the office by the forest. The Mac and Linux versions have passed CI, but they haven't survived a real working week yet. Bash and zsh are supported. If your agents lose their memory on a Mac or a penguin, please tell me. PRs welcome too.

**Linux: Electron says "The SUID sandbox helper binary was found, but is not configured correctly".** Some distros (e.g. Ubuntu 24.04) block Electron's sandbox for apps started from a folder. Fix the helper once with `sudo chown root node_modules/electron/dist/chrome-sandbox && sudo chmod 4755 node_modules/electron/dist/chrome-sandbox`, or start with `./start-tabwatch.sh --no-sandbox`.

**macOS: a tab says "posix_spawnp failed".** node-pty's helper lost its executable bit. `npm install` fixes it (postinstall); by hand: `chmod +x node_modules/node-pty/prebuilds/darwin-*/spawn-helper`.

**I lost a session anyway. Now what?** Look in `~/.tabwatch/snapshots/latest.txt`: every session TabWatch has seen is there as a command you can paste.

---

<div align="center">

Made with patience, too much coffee and a view of the trees 🌲<br/>
No agents were harmed in the making of this terminal. A few lost their memory, which is why it exists.

*Zrobione z pasją, w gabinecie pod lasem.*

</div>
