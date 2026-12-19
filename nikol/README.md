# nikol

Lenses for nikol. `mise bootstrap` links each lens folder listed in the repository's `mise.toml` into `~/.config/nikol/lenses/`. nikol follows edits made inside a linked folder, so no step is needed after editing a lens.

## Lenses

### timeline

The task plan of the coding agent in the shown tab, with its progress, in the panel on the right. The plan comes from the `task-timeline` Claude Code mod (`claude/mods/task-timeline`), which writes `~/.local/state/agent-timeline/<session id>.json` when it runs in nikol; this lens reads the file named after the session nikol reports for the shown tab.

- When the shown tab has no plan, it shows the first plan among the other tabs of the shown workspace, so that moving from the agent's tab to a shell tab does not close the panel and resize the terminal.
- It reads files only when the folder or the sessions to show change, not on every change of nikol's state, and returns the same tree while the file is unchanged, which lets nikol skip it.
- It is off (`"enabled": false` in its manifest) while the sidebar lens shows the same plans.
- Only the first child of a task branches off its parent's line; the others hang from the child before them.

### sidebar

Nikol's own sidebar (`examples/lenses/sidebar` in nikol) with the task plan of each agent under its line. The plan is the same `~/.local/state/agent-timeline/<session id>.json` the timeline lens reads, for the session nikol reports for each tab.

- Under the first agent of a tab, or of a worker's tab, it shows the plan's title, the count of tasks done and the plan's bar. A click on that line opens every task of the plan as the timeline lens draws it, and another click closes it; it does not select the tab.
- It reads the files only when the folder reports a change or the sessions on the list change, not on every change of nikol's state.

### containers

A popup of the Docker containers, grouped by compose project, with their state, CPU, memory and ports; ↑↓ select, Enter starts or stops the selected one, `r` reads them again. It is the herdr.app mod `herdr-app/mods/containers` moved to nikol's API: `docker` runs through `exec`, and the polling loop became `exec` events and a 30-second `timer.after`.

- nikol opens it with the key set for "Open Containers" in Settings, Keyboard Shortcuts (⌘⇧C in herdr.app), which is stored in `~/.config/nikol/settings.json`.
- It reads the containers while the popup is open and stops when it closes, since nikol drops a popup lens on close.

### inbox

Unread GitHub notifications beside the terminal, opened from the Inbox button in the tab bar. It is the herdr.app mod `herdr-app/mods/inbox` moved to nikol's side slot, with its SVG icons copied as they are.

- It is off until turned on; while on, it runs in the background (`"side": { "background": true }`), loads the first 50 of `gh api notifications` every 5 minutes after `scutil --nwi` says the network is up, and puts a dot on its button while anything waits.
- A click on a row copies the notification's link; Done hides it until it is updated and marks its thread read on GitHub with `gh api --method PATCH notifications/threads/<id>`, one thread at a time; a failure is ignored and the row stays hidden. The on/off switch, the last load and the done marks are kept with nikol's `data` API in `~/Library/Application Support/nikol/lens-data/inbox/`.

### simulators

iOS simulators and Android emulators beside the terminal, opened from the Simulator button in the tab bar: boot and stop them, and show a running one's screen in the panel, where clicks and drags become taps and swipes. It is the herdr.app mod `herdr-app/mods/simulators` moved to nikol's side slot.

- The screen is drawn by the viewer in `nikol/simulators-viewer`, a copy of the herdr mod's, which nikol runs with `exec` and hands the tty of a `ui.terminal`; it is kept outside the lens's folder, since nikol would watch every file of its `node_modules`. `mise bootstrap` installs its npm packages. Its log goes to `~/Library/Logs/nikol/simulators-viewer.log`.
- Going back to the list or closing the panel stops the viewer and shuts the device down. A boot waits 120 seconds at most, nikol's limit for a program.
- It stops the adb server after each Android CLI run, unless an Android screen is shown, since the server outlives nikol and keeps it in the Dock as running in the background.

### session-history

A popup of past Claude Code sessions across every folder, newest first, with those of the repository on screen at the top; typing filters them by title, folder and last prompt, and after two characters of Japanese or three of other text also searches the transcripts' text. ↑↓ select, Enter or a click resumes the selected session in a new tab, ⌃O shows or hides the sessions of other folders. It is the herdr.app mod `herdr-app/mods/session-history` moved to nikol's API.

- The session opens in the workspace showing the same git repository, the shown one first, or in a new workspace; nikol types `claude --resume <id>` itself through `run("agent.resume")`. A session already open in a tab is selected instead, and one whose folder is gone says so.
- Transcripts are read with `find`, `stat` and `rg` through `exec`, at most three at once, since nikol runs four programs of a lens at once and one is kept for a search. The last prompt is cut at 500 characters, so that the scans stay under the 1 MB that `exec` returns.
- The folders' repositories are found when the popup opens, since nikol lets a lens resume only while it handles a click or a key, not after a program it ran ends. One `sh` walks up from every folder to the nearest `.git`; running `git rev-parse` per folder took 143 ms for 39 folders and held the list back.
- nikol opens it with the key set for "Open Session history" in Settings, Keyboard Shortcuts.

### markdown

A Markdown file beside the terminal. Its popup lists the Markdown files of the repository the shown tab is in, tracked or untracked and not ignored; typing filters them, ↑↓ select, Enter or a click shows the selected file in the side panel.

- The panel follows the file as it is saved, and opens the last shown file again after nikol restarts. nikol reads files under the home folder of at most 1 MB.
- The files are listed with `git ls-files` through `exec`, with `core.fsmonitor` set to false, since a repository's own config may name a program there that git would run.
- nikol opens the popup with the key set for "Open Markdown" in Settings, Keyboard Shortcuts.

### workspace-jump

A popup that goes to a workspace by name: typing filters the workspaces, ↑↓ select, Enter or a click goes to the selected one. A red dot marks a workspace where an agent waits for an answer.

- It starts on the first workspace that is not on screen, and lists names that start with the typed text first.
- nikol opens it with the key set for "Open Workspace jump" in Settings, Keyboard Shortcuts (⌘⇧J).

### footer

Nikol's own footer (`examples/lenses/footer` in nikol) with the keys that switch tabs and panes and go to the next waiting agent. The keys for previous and next are one entry, such as `⇧⌘[ ]`, and follow the keys set in Settings.

- These three only show their keys and take no click, since nikol does not let a lens run `tab.next`, `pane.next` or `tab.nextWaiting`.

### header

The buttons at the right end of nikol's tab bar in a fixed order: Inbox, Simulator, then nikol's Scheduler.
