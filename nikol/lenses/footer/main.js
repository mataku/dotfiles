/// <reference path="../nikol.d.ts" />
// @ts-check
// nikol's own footer with the keys that move between tabs, panes and waiting agents: the branch of the shown tab on the left, and shortcuts on the right.

// The commands in a list are only shown: nikol does not let a lens run them, so a button for them would do nothing.
const SHORTCUTS = [
  ["app.shortcuts.toggle", "Shortcuts"],
  ["tab.create", "New tab"],
  ["workspace.create", "New workspace"],
  ["workspace.next", "Next workspace"],
  [["tab.previous", "tab.next"], "Switch tab"],
  [["pane.previous", "pane.next"], "Switch pane"],
  [["tab.nextWaiting"], "Waiting agent"],
  ["app.settings.open", "Settings"],
];

// The branch name, or the first 7 characters of the commit when no branch is checked out.
export function branchOf(head) {
  if (head === null) return null;
  const text = head.trim();
  const ref = /^ref: refs\/heads\/(.+)$/.exec(text);
  if (ref) return ref[1];
  return /^[0-9a-f]{7,}$/.test(text) ? text.slice(0, 7) : null;
}

// The folder that holds HEAD for the repository around directory: its .git folder, or for a git worktree the folder its .git file names.
export function gitFolderOf(directory, read) {
  let dir = directory.replace(/\/+$/, "");
  while (dir !== "") {
    if (read(`${dir}/.git/HEAD`) !== null) return `${dir}/.git`;
    const link = read(`${dir}/.git`);
    const target = link === null ? null : /^gitdir: (.+)$/m.exec(link);
    if (target) {
      const path = target[1].trim();
      return path.startsWith("/") ? path : `${dir}/${path}`;
    }
    dir = dir.slice(0, dir.lastIndexOf("/"));
  }
  return null;
}

const MODIFIERS = /^[⌃⌥⇧⌘]*/;

export function joinedKeys(keys) {
  const [first, ...rest] = keys;
  const modifiers = MODIFIERS.exec(first)[0];
  const isShort = (key) => MODIFIERS.exec(key)[0] === modifiers && key.length === modifiers.length + 1;
  return keys.every(isShort) ? [first, ...rest.map((key) => key.slice(modifiers.length))].join(" ") : keys.join(" ");
}

export function shortcutsOf(keys) {
  const keyOf = (command) => (keys || []).find((k) => k.command === command)?.key;
  return SHORTCUTS.flatMap(([commands, label]) => {
    const found = [commands].flat().map(keyOf).filter(Boolean);
    return found.length === 0 ? [] : [{ run: Array.isArray(commands) ? null : commands, key: joinedKeys(found), label }];
  });
}

function shownDirectory(state) {
  const workspace = (state.workspaces || []).find((w) => w.active);
  const tab = workspace && workspace.tabs.find((t) => t.active);
  return tab ? tab.directory : "";
}

let directory = null;
let gitFolder = null;
let branch = null;
let lastKey = null;
let tree = null;

function readBranch() {
  gitFolder = directory ? gitFolderOf(directory, nikol.readTextFile) : null;
  branch = gitFolder === null ? null : branchOf(nikol.readTextFile(`${gitFolder}/HEAD`));
  if (gitFolder !== null) nikol.watchFolder(gitFolder);
}

function follow(state) {
  const shown = shownDirectory(state);
  if (shown !== directory) {
    directory = shown;
    readBranch();
  }
}

function view(shortcuts) {
  const ui = nikol.ui;
  const left = branch === null ? [] : [ui.row([ui.icon("branch", { size: 12, color: "dim" }), ui.text(branch, { style: "dim", fontSize: 12, grow: false, maxLines: 1 })], { gap: 4, height: 16 })];
  const right = shortcuts.map((s) => {
    const row = ui.row([ui.text(s.key, { style: "dim", fontSize: 12, grow: false }), ui.text(s.label, { style: "dim", fontSize: 12, grow: false })], { gap: 4, height: 16 });
    return s.run === null ? row : ui.button(s.run, [row], { tooltip: s.label, onClick: () => nikol.run(s.run, {}) });
  });
  return ui.row([...left, ui.fill(), ...right], { gap: 12, height: 16 });
}

nikol.register({
  start(state) {
    follow(state);
  },
  event(name, payload, state) {
    if (name === "folder") readBranch();
    follow(state);
  },
  render(state) {
    follow(state);
    const shortcuts = shortcutsOf(state.keys);
    const key = JSON.stringify([branch, shortcuts]);
    if (key !== lastKey) {
      lastKey = key;
      tree = view(shortcuts);
    }
    return tree;
  },
});
