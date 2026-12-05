const FIND = "/usr/bin/find";
// Why stat is named by path: a GNU stat earlier in PATH does not know -f.
const STAT = "/usr/bin/stat";
const LOAD_TIMEOUT_MS = 15_000;
const SEARCH_TIMEOUT_MS = 15_000;
const ROOTS_TIMEOUT_MS = 15_000;
const SEARCH_DELAY_MS = 300;
// Why three: nikol runs four programs of a lens at once, and one is kept for a search typed while the list loads.
const MAX_LOADS = 3;
const MIN_PHRASE = 2;
const MAX_TITLE = 200;
const MAX_ROWS = 200;
const ROW_HEIGHT = 30;
const GROUP_HEIGHT = 28;
const STATUS_WIDTH = 72;
const FOLDER_WIDTH = 220;
// Why the age has a width: ui.age is as wide as its text, so "2m" and "1h" would move the columns before it.
const AGE_WIDTH = 36;
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// Every line's text starts 20dp from the popup's edge: 4 of the outer column and 16 of its own, so that a selected row's highlight reaches 4dp from the edge.
const PADDING_X = 16;

// Why --no-config and --no-ignore: the person's ripgreprc could change the output, and an ignore file must not hide a transcript.
// Why --max-columns: one unexpectedly long record would fill the 1 MB that exec returns.
const RG_ARGS = ["--no-config", "--no-ignore", "--color", "never", "--no-heading", "--with-filename", "--no-line-number", "--max-columns", "4000", "--max-depth", "2", "--glob", "*.jsonl"];
const FOLDER = String.raw`"cwd":"(?:[^"\\]|\\.)*"`;
const TITLE = '"type":"ai-title"';
// Why the key and not "type":"last-prompt": the first record of that type holds no prompt in most transcripts.
// Why the prompt is cut at 500 characters: with whole lines, a few thousand transcripts would pass the 1 MB that exec returns.
const PROMPT = String.raw`"lastPrompt":"(?:[^"\\]|\\.){0,500}`;
const NAME = '"type":"(custom-title|agent-name)"';

// Why the shell walks up to the nearest .git rather than asking git rev-parse: a git per folder took 143ms for 39 folders and held the list back, the walk 5ms with the same roots.
// Why -e and not -d: a worktree's .git is a file. A folder outside any repository is its own root, as git's failure was before.
// An empty answer means the folder is gone; NUL ends each answer, since a folder's name may hold a line break.
export const ROOTS_SCRIPT = 'for d; do if [ -d "$d" ]; then r=$d; while [ -n "$r" ] && [ ! -e "$r/.git" ]; do r=${r%/*}; done; printf "%s\\0" "${r:-$d}"; else printf "\\0"; fi; done';

const BLANK = /[\u0000-\u001f\u007f-\u009f\s]+/g;
const NOT_ASCII = /[^\x00-\x7f]/;
const TRANSCRIPT = /^(\d+) (\d+) (.+\.jsonl)$/;
const CUT_ESCAPE = /\\(?:u[0-9a-fA-F]{0,3})?$/;

const clean = (value) => (typeof value === "string" ? value.replace(BLANK, " ").trim() : "");
const linesOf = (printed) => printed.split("\n").filter((line) => line !== "");
const byNewest = (a, b) => b.updatedAt - a.updatedAt;

export function failureOf(result, program) {
  if (result.error === "not-found") return `${program} was not found in PATH`;
  if (result.error === "timeout") return `${program} did not answer in time`;
  if (result.error === "busy") return "too many programs are running";
  if (result.error) return clean(result.error) || `${program} could not be run`;
  if (result.code === 0 || result.stdout !== "") return null;
  // Why rg's 1 is no failure: it means nothing matched.
  if (program === "rg" && result.code === 1) return null;
  return clean(result.stderr.split("\n")[0]) || `${program} exited with code ${result.code}`;
}

export function splitMatch(line) {
  const at = line.indexOf(".jsonl:");
  if (at < 0) return null;
  const end = at + ".jsonl".length;
  return { path: line.slice(0, end), text: line.slice(end + 1) };
}

export function parseFiles(printed) {
  return linesOf(printed)
    .map((line) => line.match(TRANSCRIPT))
    .filter(Boolean)
    .map(([, seconds, , path]) => ({ path, id: path.slice(path.lastIndexOf("/") + 1, -".jsonl".length), updatedAt: Number(seconds) * 1000 }));
}

function parseRecord(text) {
  try {
    const record = JSON.parse(text);
    return record !== null && typeof record === "object" ? record : null;
  } catch {
    return null;
  }
}

function recordsOf(printed, textOf = (text) => text) {
  return linesOf(printed)
    .map(splitMatch)
    .filter(Boolean)
    .map(({ path, text }) => ({ path, record: parseRecord(textOf(text)) }))
    .filter(({ record }) => record !== null);
}

// A prompt cut by the pattern has no closing quote, and may end inside an escape such as \u30.
export const promptRecord = (text) => `{${text.replace(CUT_ESCAPE, "")}"}`;

const lastRecords = (records) => new Map(records.map(({ path, record }) => [path, record]));
const firstRecords = (records) => lastRecords([...records].reverse());
const isFolder = (value) => typeof value === "string" && value.startsWith("/");

export function titleOf({ custom, generated, prompt, name }) {
  const title = [custom, generated, prompt, name].map(clean).find((text) => text !== "") ?? "";
  return [...title].slice(0, MAX_TITLE).join("");
}

export const transcriptsOf = (home) => `${home}/.claude/projects`;

export function loadsOf(home) {
  const root = transcriptsOf(home);
  const scan = (...args) => ({ program: "rg", args: [...RG_ARGS, ...args, root] });
  return [
    { id: "files", program: FIND, args: [root, "-mindepth", "2", "-maxdepth", "2", "-type", "f", "-name", "*.jsonl", "-exec", STAT, "-f", "%m %z %N", "{}", "+"] },
    { id: "folders", ...scan("--only-matching", "--max-count", "1", "--regexp", FOLDER) },
    { id: "titles", ...scan("--max-count", "1", "--regexp", TITLE) },
    { id: "prompts", ...scan("--only-matching", "--max-count", "1", "--regexp", PROMPT) },
    { id: "names", ...scan("--regexp", NAME) },
  ];
}

export function parseSessions(raw) {
  const folders = firstRecords(recordsOf(raw.folders, (text) => `{${text}}`));
  const titles = firstRecords(recordsOf(raw.titles));
  const prompts = firstRecords(recordsOf(raw.prompts, promptRecord));
  const names = recordsOf(raw.names);
  const customs = lastRecords(names.filter(({ record }) => record.type === "custom-title"));
  const agents = firstRecords(names.filter(({ record }) => record.type === "agent-name"));
  return parseFiles(raw.files)
    .map(({ path, id, updatedAt }) => {
      const prompt = clean(prompts.get(path)?.lastPrompt);
      const title = titleOf({ custom: customs.get(path)?.customTitle, generated: titles.get(path)?.aiTitle, prompt, name: agents.get(path)?.agentName });
      // Why the path and not the session id: one id can have a transcript in two folders, and two rows under one key would share the cursor.
      return { key: path, id, path, folder: folders.get(path)?.cwd, title, prompt, updatedAt };
    })
    .filter((session) => isFolder(session.folder) && session.title !== "")
    .sort(byNewest);
}

export function searchArgs(home, phrase) {
  return ["--no-config", "--no-ignore", "--files-with-matches", "--ignore-case", "--fixed-strings", "--max-depth", "2", "--glob", "*.jsonl", "--regexp", phrase, transcriptsOf(home)];
}

export function filterSessions(sessions, typed) {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  return sessions.filter((session) => {
    const text = `${session.title} ${session.folder} ${session.prompt}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

// Why two ASCII characters are not enough: they match nearly every transcript, while two characters of Japanese are a whole word.
export function phraseOf(typed) {
  const trimmed = typed.trim();
  const { length } = [...trimmed];
  if (length < MIN_PHRASE || (length === MIN_PHRASE && !NOT_ASCII.test(trimmed))) return null;
  return JSON.stringify(trimmed).slice(1, -1);
}

export function rankSessions(sessions, typed, found) {
  const matches = filterSessions(sessions, typed);
  if (found === null) return matches;
  const matched = new Set(matches);
  const inText = sessions.filter((session) => !matched.has(session) && found.has(session.path));
  return [...matches, ...inText.map((session) => ({ ...session, inText: true }))];
}

export const isInside = (folder, root) => folder === root || folder.startsWith(`${root}/`);

export const labelOf = (path, home) => (isInside(path, home) ? `~${path.slice(home.length)}` : path);

export function groupSessions(sessions, here, home, wide) {
  if (sessions.length === 0) return [];
  if (here === null) return [{ key: "all", title: "All sessions", sessions, folds: false, open: true }];
  const inside = sessions.filter((session) => isInside(session.folder, here));
  const outside = sessions.filter((session) => !isInside(session.folder, here));
  const group = { key: "here", title: labelOf(here, home), sessions: inside, folds: false, open: true };
  return outside.length === 0 ? [group] : [group, { key: "other", title: "Other folders", sessions: outside, folds: true, open: wide }];
}

export function rowsOf(groups, max) {
  let left = max;
  return groups.flatMap((group) => {
    const listed = group.open ? group.sessions.slice(0, left) : [];
    left -= listed.length;
    return [{ group }, ...listed.map((session) => ({ session }))];
  });
}

export function ageOf(at, now) {
  const age = now - at;
  if (age < MINUTE) return "now";
  if (age < HOUR) return `${Math.floor(age / MINUTE)}m`;
  if (age < DAY) return `${Math.floor(age / HOUR)}h`;
  return `${Math.floor(age / DAY)}d`;
}

export const keysOf = (rows) => rows.filter((row) => row.session).map((row) => row.session.key);

export function stepCursor(keys, cursor, step) {
  if (keys.length === 0) return null;
  const at = keys.indexOf(cursor);
  return keys[at < 0 ? (step > 0 ? 0 : keys.length - 1) : (at + step + keys.length) % keys.length];
}

export const cursorOf = (keys, cursor) => (keys.includes(cursor) ? cursor : (keys[0] ?? null));

export function statusOf({ failed, listed, searching, shown, total }) {
  if (failed) return "";
  if (!listed) return "Loading…";
  if (searching) return "Searching transcripts…";
  return shown === total ? `${total} sessions` : `${shown} of ${total}`;
}

// Why a failed load has no text: it does not know whether the machine has sessions, so it must not say that there are none.
export function emptyTextOf({ listed, failed, total, searching }) {
  if (!listed) return "Looking for sessions…";
  if (total === 0) return failed ? null : "No Claude Code sessions on this machine";
  return searching ? "Searching transcripts…" : "No session matches";
}

export function parseRoots(printed, folders) {
  const answers = printed.split("\0");
  return new Map(folders.map((folder, index) => [folder, answers[index] ?? null]));
}

const tabsOf = (state) => (state?.workspaces ?? []).flatMap((workspace) => workspace.tabs.map((tab) => ({ ...tab, workspace })));

export function hereOf(state) {
  const workspace = state?.workspaces?.find((candidate) => candidate.active);
  return workspace?.tabs.find((tab) => tab.active)?.directory ?? null;
}

// Why the active workspace comes first: the person most likely wants the session beside what they look at.
export function workspaceFor(root, state, roots) {
  const matching = (state?.workspaces ?? []).filter((workspace) => workspace.tabs.some((tab) => tab.directory && roots.get(tab.directory) === root));
  return (matching.find((workspace) => workspace.active) ?? matching[0])?.id ?? null;
}

export const openTabOf = (session, state) => tabsOf(state).find((tab) => tab.session === session.id) ?? null;

export function createSessionHistory(nikol) {
  const { ui } = nikol;
  const model = {
    state: null,
    raw: {},
    loading: new Set(),
    queue: [],
    failures: [],
    sessions: [],
    roots: new Map(),
    here: null,
    listed: false,
    query: "",
    found: null,
    searching: false,
    searchFailure: null,
    searches: 0,
    wide: false,
    cursor: null,
    errors: new Map(),
  };
  let tree = null;

  const groups = () => groupSessions(rankSessions(model.sessions, model.query, model.found), model.here, nikol.home, model.wide);
  const rows = () => rowsOf(groups(), MAX_ROWS);

  function startLoads() {
    while (model.loading.size < MAX_LOADS && model.queue.length > 0) {
      const load = model.queue.shift();
      model.loading.add(load.id);
      nikol.exec(`load:${load.id}`, load.program, load.args, { timeout: LOAD_TIMEOUT_MS });
    }
  }

  function load() {
    model.raw = {};
    model.failures = [];
    model.queue = loadsOf(nikol.home);
    startLoads();
  }

  function loaded(id, result) {
    model.loading.delete(id);
    const program = id === "files" ? "find" : "rg";
    const failure = failureOf(result, program);
    if (failure !== null) model.failures.push(failure);
    model.raw[id] = failure === null ? result.stdout : "";
    startLoads();
    if (model.loading.size > 0 || model.queue.length > 0) return;
    model.sessions = model.failures.length > 0 ? [] : parseSessions(model.raw);
    model.raw = {};
    findRoots();
  }

  function findRoots() {
    const here = hereOf(model.state);
    const folders = [...new Set([...model.sessions.map((session) => session.folder), ...tabsOf(model.state).map((tab) => tab.directory).filter(isFolder), ...(here ? [here] : [])])];
    model.rootsAsked = folders;
    nikol.exec("roots", "sh", ["-c", ROOTS_SCRIPT, "sh", ...folders], { timeout: ROOTS_TIMEOUT_MS });
  }

  function foundRoots(result) {
    model.roots = failureOf(result, "sh") === null ? parseRoots(result.stdout, model.rootsAsked) : new Map();
    const here = hereOf(model.state);
    const root = here ? model.roots.get(here) || null : null;
    model.here = root === nikol.home ? null : root;
    model.listed = true;
    model.cursor = keysOf(rows())[0] ?? null;
  }

  function search() {
    const phrase = phraseOf(model.query);
    model.searches++;
    model.found = null;
    model.searchFailure = null;
    model.searching = phrase !== null;
    model.cursor = keysOf(rows())[0] ?? null;
    if (phrase !== null) nikol.timer.after(SEARCH_DELAY_MS, `search:${model.searches}`);
  }

  function searched(id, result) {
    if (id !== `search:${model.searches}`) return;
    model.searching = false;
    model.searchFailure = failureOf(result, "rg");
    model.found = new Set(model.searchFailure === null ? linesOf(result.stdout) : []);
    model.cursor = cursorOf(keysOf(rows()), model.cursor);
  }

  function resume(key) {
    const session = model.sessions.find((candidate) => candidate.key === key);
    if (!session || !model.listed) return;
    const open = openTabOf(session, model.state);
    if (open !== null) {
      nikol.run("tab.select", { id: open.id });
      nikol.popup.close();
      return;
    }
    const root = model.roots.get(session.folder);
    if (root === "") {
      model.errors.set(session.key, "Its folder is gone");
      return;
    }
    const workspace = root ? workspaceFor(root, model.state, model.roots) : null;
    nikol.run("agent.resume", { app: "claude-code", session: session.id, directory: session.folder, workspace, title: session.title });
    nikol.popup.close();
  }

  function onKey({ key, cmd, alt, ctrl }) {
    if (ctrl && !cmd && !alt && key === "o") return toggleOthers();
    if (cmd || alt || ctrl) return;
    if (key === "down") model.cursor = stepCursor(keysOf(rows()), model.cursor, 1);
    else if (key === "up") model.cursor = stepCursor(keysOf(rows()), model.cursor, -1);
    else if (key === "enter") resume(model.cursor);
  }

  function toggleOthers() {
    if (!groups().some((group) => group.key === "other")) return;
    model.wide = !model.wide;
    const listed = rows();
    const at = listed.findIndex((row) => row.group?.key === "other");
    model.cursor = model.wide && at >= 0 ? (listed[at + 1]?.session?.key ?? model.cursor) : cursorOf(keysOf(listed), model.cursor);
  }

  function onClick(id) {
    if (id === "reload") {
      if (model.loading.size === 0 && model.queue.length === 0) load();
    } else if (id === "others") toggleOthers();
    else if (id.startsWith("row:")) {
      model.cursor = id.slice(4);
      resume(model.cursor);
    }
  }

  function rowView(session) {
    const error = model.errors.get(session.key);
    const gone = model.roots.get(session.folder) === "";
    const column = (width, text, options = {}) => ui.text(text, { width, maxLines: 1, style: "dim", ...options });
    const now = Date.now();
    const recent = now - session.updatedAt < DAY;
    const cells = error
      ? [column(STATUS_WIDTH + FOLDER_WIDTH + 8, error, { color: "status.blocked", style: "body" })]
      : [column(STATUS_WIDTH, gone ? "folder gone" : session.inText ? "in text" : ""), column(FOLDER_WIDTH, labelOf(session.folder, nikol.home))];
    return ui.button(
      `row:${session.key}`,
      [
        ui.row(
          [ui.dot("dim", { size: 7 }), ui.text(session.title, { maxLines: 1, color: recent ? "fg" : "dim" }), ...cells, column(AGE_WIDTH, ageOf(session.updatedAt, now), { align: "end" })],
          { height: ROW_HEIGHT, gap: 8, paddingX: PADDING_X },
        ),
      ],
      { selected: session.key === model.cursor },
    );
  }

  function groupView(group) {
    const parts = [ui.text(group.title, { style: "label", maxLines: 1 }), ui.text(String(group.sessions.length), { style: "dim", grow: false })];
    if (!group.folds) return ui.row(parts, { height: GROUP_HEIGHT, gap: 8, paddingX: PADDING_X });
    return ui.button("others", [ui.row([ui.text(group.open ? "▾" : "▸", { style: "dim", grow: false }), ...parts], { height: GROUP_HEIGHT, gap: 8, paddingX: PADDING_X })]);
  }

  function view() {
    const failed = model.failures.length > 0;
    const listed = model.listed ? rows() : [];
    const shown = keysOf(listed).length;
    const busy = model.loading.size > 0 || model.queue.length > 0;
    const header = ui.row(
      [
        ui.text("Session history", { style: "heading", maxLines: 1 }),
        ui.text(statusOf({ failed, listed: model.listed, searching: model.searching, shown, total: model.sessions.length }), { style: "dim", grow: false }),
        ui.button("reload", [ui.row([busy ? ui.spinner({ size: 14, color: "dim" }) : ui.icon("reload", { size: 14, color: "dim" })], { padding: 4 })], { tooltip: "Reload" }),
      ],
      { height: 36, gap: 8, paddingX: PADDING_X, paddingRight: PADDING_X - 4 },
    );
    const field = ui.row([ui.textField("query", "", { placeholder: "Search sessions…" })], { paddingX: PADDING_X, paddingY: 8 });
    const messages = [];
    const message = (text, options) => ui.row([ui.text(text, { maxLines: 1, ...options })], { paddingX: PADDING_X });
    for (const failure of model.failures) messages.push(message(failure, { color: "status.blocked" }));
    if (model.searchFailure !== null) messages.push(message(model.searchFailure, { color: "status.blocked" }));
    const empty = listed.length > 0 ? null : emptyTextOf({ listed: model.listed, failed, total: model.sessions.length, searching: model.searching });
    if (empty !== null) messages.push(message(empty, { style: "dim" }));
    const list = listed.length === 0 ? [] : [ui.scroll(listed.map((row) => (row.session ? rowView(row.session) : groupView(row.group))), { gap: 1, reveal: model.cursor === null ? undefined : `row:${model.cursor}` })];
    const others = groups().find((group) => group.key === "other");
    const hints = ["↑↓  select", "⏎  resume", ...(others ? [others.open ? "⌃O  hide other folders" : `⌃O  ${others.sessions.length} in other folders`] : []), "esc  close"];
    return ui.column(
      [header, ui.divider(), field, ui.spacer(4), ...messages, ...list, ui.spacer(4), ui.divider(), ui.row(hints.map((hint) => ui.text(hint, { style: "dim", grow: false })), { height: 28, gap: 16, paddingX: PADDING_X })],
      { padding: 4 },
    );
  }

  const redraw = () => {
    tree = view();
  };

  return {
    model,
    start(state) {
      model.state = state;
      load();
      redraw();
    },
    event(name, payload, state) {
      if (state) model.state = state;
      if (name === "exec") {
        if (payload.id.startsWith("load:")) loaded(payload.id.slice(5), payload);
        else if (payload.id === "roots") foundRoots(payload);
        else if (payload.id.startsWith("search:")) searched(payload.id, payload);
      } else if (name === "timer") {
        if (payload.id === `search:${model.searches}`) {
          const phrase = phraseOf(model.query);
          if (phrase !== null) nikol.exec(payload.id, "rg", searchArgs(nikol.home, phrase), { timeout: SEARCH_TIMEOUT_MS });
        }
      } else if (name === "change") {
        model.query = payload.text;
        search();
      } else if (name === "key") {
        onKey(payload);
      } else if (name === "click") {
        onClick(payload.id);
      }
      redraw();
    },
    render(state) {
      if (state) model.state = state;
      return tree;
    },
  };
}

if (globalThis.nikol?.exec) globalThis.nikol.register(createSessionHistory(globalThis.nikol));
