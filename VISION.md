# Vision

> A good team lead doesn't do the work. They make sure nobody forgets what they were doing.

## Where we are

AI coding agents went from "a chatbot in a tab" to **a team**. On a normal day one person runs ten or more of them: Claude Code on the backend, Codex on the infra repo, another Codex on a different account, OpenCode trying an experiment. Each one has long context, half-finished work and, often, a question waiting for its human.

Terminals were never built for this. A terminal tab is a desk with no name tag. Close it and the employee walks out with no memory of the job.

## What TabWatch wants to be

**The team lead's desk for a team of agents.** Not another agent, and not an IDE. It's a terminal that knows:

1. **Who's on the team.** Every tab knows which agent is running, which session, which profile, which repo and branch.
2. **Who needs you.** Waiting for approval, has a question, finished, out of context. You see it at a glance and jump there with one key.
3. **That nobody gets lost.** A crash, reboot, update or wrong click costs you nothing. One shortcut and the whole team is back at their desks, mid-sentence.

## Principles

- **Never lose a session.** This is the one rule that matters. Anything that could drop a session ID is a bug, even if it's "just" a corner case. Session IDs are kept, snapshotted and written to plain text you can read without the app.
- **Plain files over magic.** State lives in readable JSON and text files in `~/.tabwatch`. If TabWatch dies, you can still recover everything with a text editor and a shell.
- **Agents are guests.** TabWatch watches through hooks and session files and never changes how an agent works. Uninstalling it leaves no trace in your agents' config, apart from the hook lines it backed up and can remove.
- **Local only.** No accounts, no telemetry, no cloud. Your agents' work is your business.
- **Readable at 2 a.m.** High contrast, clear status, no decoration that competes with the terminal.
- **Small and hackable.** Plain JavaScript, no build step, tests with `node:test`. Something you can open and change in an evening.

## Next on the list

- [ ] **Split `src/main/index.js`** into modules (restore, PTYs, hooks, snapshots). It grew up fast.
- [ ] **Import snapshot**: restore a whole team from a `snapshots/*.json` file, not only from the last state.
- [ ] **Session timeline per tab**: what this desk worked on today, and which sessions it went through.
- [ ] **More agents** with first-class resume: Gemini CLI and anything else with a `--resume`.
- [ ] **Team view**: one screen with every agent's status, waiting reason and context, for when the sidebar isn't enough.
- [ ] **Cross-platform**: macOS and Linux shells (zsh, fish). Today it's Windows + Git Bash.
- [ ] **Packaging**: an installer, so it isn't just `npm start`.

## Not the goal

- Running or orchestrating agents. They're good at their job; TabWatch only keeps track of who's doing what.
- Replacing your editor or your agents' own UIs.
- A SaaS dashboard. If it needs a login, it's a different project.

---

*Written in a small home office by the forest, for anyone whose terminal turned into an open-space.* 🌲
