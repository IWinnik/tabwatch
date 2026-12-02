# TabWatch v2: contract between modules

Three implementers work in parallel on **disjoint files**. Do not edit files outside your own scope.

| Implementer | Files |
|---|---|
| BACKEND | `src/main/index.js`, `src/main/git.js` (new), `src/main/settings.js` (new), `bin/tabwatch-hook.js`, `src/shared/context.js`, `src/shared/paths.js`, `src/shared/launchers.js`, `shell/bashrc-wrapper.sh`, `scripts/install-hooks.js` |
| UI | `src/preload.js`, `src/renderer/**` (may be split into multiple files loaded via `<script>` tags; no bundler) |
| CODEX | `src/main/sessionIndex.js`, `src/main/usage.js`, `scripts/test-index-usage.js` |

Environment: Electron 33, Node 22, Windows 11, Git Bash. No TypeScript and no bundler. CommonJS in main; the renderer uses plain scripts with globals (`window.Terminal`, `window.FitAddon.FitAddon`, `window.WebglAddon.WebglAddon`, `window.SearchAddon.SearchAddon`, `window.WebLinksAddon.WebLinksAddon` from `node_modules/@xterm/*/lib/*.js`). UI text is in English.

## 1. Tab object (snapshot sent to the renderer and saved in state.json)
Existing fields: `tabId, customTitle, shell, cwd, agent ('claude'|'codex'|null), agentName ('claude'|'codex'|'codex:work'…), sessionId, agentCwd, codexHome, status ('idle'|'working'|'needs-input'|'resuming'|null), contextPct`

New fields (filled in by BACKEND):
- `statusSince` (ms epoch): when `status` last changed
- `waitingSince` (ms epoch | null): when `needs-input` was entered; null in any other state
- `reason` (string | null): short reason for the status, e.g. `"Approve: Bash — rm -rf build"`, `"Approve: Edit — src/app.js"`, `"Has a question"`, `"Plan ready"`, `"Needs approval"`; null when not relevant
- `lastMessage` (string | null): the agent's last reply, max 300 chars, single line (whitespace collapsed)
- `lastPrompt` (string | null): the user's last prompt (UserPromptSubmit `prompt`), max 200 chars
- `repo` (string | null): repo name (basename of `git rev-parse --show-toplevel` for `agentCwd || cwd`)
- `branch` (string | null): current branch (`git rev-parse --abbrev-ref HEAD`)
- `isWorktree` (bool): cwd is inside a *linked* worktree (git-dir ≠ git-common-dir)
- `dirty` (number | null): number of changed files (line count of `git status --porcelain`)
- `color` (string | null): tab accent `#rrggbb`; manual (`customColor`) or automatic from a hash of the repo name into the Catppuccin palette (`#f5c2e7 #cba6f7 #f38ba8 #fab387 #f9e2af #a6e3a1 #94e2d5 #89dceb #89b4fa #b4befe`)
- `customColor` (string | null): manually set color (persisted)
- `split` (bool): whether the tab has a second pane (plain bash)
- `createdAt` (ms epoch)
- `lastSession` ({ agent, sessionId, codexHome, cwd, title, endedAt } | null): the session that ended last in this tab (agent exited, forgotten, replaced). Never resumed automatically; only via `tab:resumeLast`
- `sessionHistory` (array, max 5, newest first): recent ended sessions of the tab
- `agentStartedAt` (ms epoch | null): when the agent command was typed (Codex fallback matching, also after a restart)

## 2. Panes / PTY
- A tab's main pane has `paneId === tabId`. The second pane (split) has `paneId === tabId + '#2'`.
- All PTY events use `paneId`. The second pane is a plain Git Bash in the same cwd. It has `TABWATCH_TAB_ID` **unset**, so it doesn't track agents, but OSC 7 is still reported via `tab:prompt` with the paneId (BACKEND ignores prompts from the `#2` pane and does nothing beyond that).
- The `split` state is saved and restored.

## 3. IPC (preload exposes it as `window.tabwatch.*`)
Renderer → main (`send` unless marked `invoke`):
| Channel | Arguments | Description |
|---|---|---|
| `init` (invoke) | — | `{ tabs, activeTabId, pending, settings }` |
| `tab:new` | `{ cwd?, command?, worktreeBranch?, cols?, rows? }` | new tab; `command` (e.g. `"claude"`, `"codex"`, `"codexw"`) is typed after the first prompt; `worktreeBranch` → BACKEND runs `git worktree add <repoParent>/<repo>.wt/<branch> -b <branch>` (or without `-b` if the branch exists) from the active tab's repo and opens a tab there |
| `tab:input` | `paneId, data` | |
| `tab:resize` | `paneId, cols, rows` | |
| `tab:close` | `tabId` | |
| `tab:activate` | `tabId` | |
| `tab:rename` | `tabId, title` | empty = clear the custom name |
| `tab:setColor` | `tabId, hex|null` | |
| `tab:prompt` | `paneId, rawOsc7` | ignored (kept for compatibility): main detects OSC 7 on the live PTY stream, because xterm re-fires OSC 7 from replayed history after a reload |
| `tab:resumeLast` | `tabId` | resume the tab's `lastSession` in that tab (only when no agent is running there) |
| `tab:forget` | `tabId` | forget the agent session |
| `tab:move` | `tabId, dir(-1|1)` or `tabId, toIndex` (number ≥ 0 with 3rd arg `absolute=true`) | |
| `tab:split` | `tabId` | toggles split (creates/closes the `#2` pane) |
| `restore:accept` / `restore:decline` | — | |
| `app:quit` | — | |
| `devtools` | — | |
| `clip:read` (invoke) / `clip:write` | | |
| `sessions:search` (invoke) | `query: string` | → `SessionItem[]` (from `sessionIndex.search`) |
| `sessions:open` | `SessionItem` | new tab resuming that session |
| `usage:get` (invoke) | — | → `UsageSnapshot` |
| `git:diff` (invoke) | `tabId` | → `{ stat: string, diff: string }` (`git diff --stat` and `git diff` for the tab's cwd, diff truncated to 400 KB) |
| `settings:set` | `partialSettings` | saved to `~/.tabwatch/config.json` (`ui` key) |
| `badge:set` | `count, pngDataUrl|null` | BACKEND: `win.setOverlayIcon(nativeImage.createFromDataURL(png), "N waiting")` or clears it; `flashFrame` as before |
| `window:minimize` / `window:maximize` / `window:close` | — | for the custom title bar |

Main → renderer:
| Channel | Arguments |
|---|---|
| `pty:data` | `paneId, data` |
| `tab:added` | `tab, index` |
| `tab:updated` | `tab` |
| `tab:removed` | `tabId` |
| `tab:activated` | `tabId` |
| `tabs:order` | `tabIds[]` |
| `pane:added` | `tabId, paneId` |
| `pane:removed` | `tabId, paneId` |
| `restore:changed` | `pending[]` |
| `usage:updated` | `UsageSnapshot` (every 60 s) |
| `notify:click` | `tabId` (toast clicked → renderer activates and focuses it) |

## 4. Settings (`settings`, `ui` key in `~/.tabwatch/config.json`)
`{ theme: 'catppuccin-mocha', fontFamily: 'JetBrains Mono, Cascadia Mono, Consolas, monospace', fontSize: 14, sidebarWidth: 280, sidebarCollapsed: false, autoRestore: false, sound: true }`
`autoRestore: true` behaves like `TABWATCH_AUTORESTORE=1`.

## 5. Window
BACKEND: `BrowserWindow({ frame: false, titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: '#cdd6f4', height: 36 }, backgroundMaterial: 'mica', backgroundColor: '#00000000' })` (Win 11, falling back to `#1e1e2e` when mica is unavailable). The renderer draws its own 36 px title bar with `-webkit-app-region: drag`; window buttons come from `titleBarOverlay` (top-right corner, leave ~140 px free).

## 6. CODEX modules
### `src/main/sessionIndex.js`
```js
// SessionItem = { agent:'claude'|'codex', codexHome:string|null, sessionId, cwd, title, firstPrompt, updatedAt:number, project:string, file:string }
module.exports = { search(query: string, limit = 50): Promise<SessionItem[]>, refresh(): Promise<void> }
```
### `src/main/usage.js`
```js
// UsageSnapshot = {
//   claude: { tokens5h:number, tokens7d:number, cost5hUsd:number|null, sessions5h:number },
//   codex: [{ home:string, label:string, primaryPct:number|null, primaryResetsAt:number|null, secondaryPct:number|null, secondaryResetsAt:number|null, plan:string|null }],
//   updatedAt:number }
module.exports = { getUsage(): Promise<UsageSnapshot> }
```
