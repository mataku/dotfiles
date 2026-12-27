import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { find, load } from "../nikol-node.js";

const MAIN = new URL("./main.js", import.meta.url);
const { MAX_FOLDERS, ageOf, failureOf, groupSessions, LOADS, parseRoots, parseSessions, phraseOf, promptRecord, rankSessions, workspaceFor } = (await load(MAIN)).module;

const HOME = "/Users/me";
const ROOT = `${HOME}/.claude/projects`;
const ID_A = "3ebfc2a0-dbc3-4249-8cba-0368c2577591";
const ID_B = "5c1d9e4f-0a1b-4c2d-8e3f-7a6b5c4d3e2f";
const PATH_A = `${ROOT}/-Users-me-src-nikol/${ID_A}.jsonl`;
const PATH_B = `${ROOT}/-Users-me-src-api/${ID_B}.jsonl`;

const raw = {
  files: `1764806400 120 ${PATH_A}\n1764720000 80 ${PATH_B}\n`,
  folders: `${PATH_A}:"cwd":"${HOME}/src/nikol"\n${PATH_B}:"cwd":"${HOME}/src/api"\n`,
  titles: `${PATH_A}:{"type":"ai-title","aiTitle":"Fix the build"}\n`,
  prompts: `${PATH_B}:"lastPrompt":"ログを\\u30`,
  names: "",
};

const ended = (fields) => ({ code: 0, stdout: "", stderr: "", truncated: false, error: null, ...fields });

function state(tabs = []) {
  return { workspaces: [{ id: 1, active: true, tabs: [{ id: 3, active: true, directory: `${HOME}/src/nikol`, session: null }, ...tabs] }, { id: 2, active: false, tabs: [{ id: 5, active: true, directory: `${HOME}/src/api/web`, session: null }] }] };
}

const open = async (windows = state()) => {
  const lens = await load(MAIN, { home: HOME, place: "popup" });
  lens.start(windows);
  return lens;
};
const execs = (calls) => calls.filter(([name]) => name === "exec").map(([, run]) => run);
const ran = (calls) => calls.filter(([name]) => name === "run").map(([, command, args]) => [command, args]);
const cells = (tree, path) => find(tree, `row:${path}`).children[0].children;
const statusOf = (tree) => tree.children[0].children[1].text;
const RESUME_A = ["agent.resume", { app: "claude-code", session: ID_A, directory: `${HOME}/src/nikol`, workspace: 1, title: "Fix the build" }];
const CLOSE = ["lens.popup.close", {}];

function loaded({ calls, event }, roots) {
  for (const command of LOADS) event("exec", ended({ command, stdout: raw[command] }));
  const asked = execs(calls).find((run) => run.command === "roots").params.folders;
  return event("exec", ended({ command: "roots", stdout: asked.map((folder) => roots[folder] ?? folder).join("\0") + "\0" }));
}

test("parseSessions takes the title, else the prompt, and the folder of each transcript", () => {
  const sessions = parseSessions(raw);
  assert.deepEqual(sessions.map((s) => [s.id, s.title, s.folder]), [
    [ID_A, "Fix the build", `${HOME}/src/nikol`],
    [ID_B, "ログを", `${HOME}/src/api`],
  ]);
});

test("a prompt cut inside an escape still reads", () => {
  assert.deepEqual(JSON.parse(promptRecord('"lastPrompt":"abc\\u30')), { lastPrompt: "abc" });
  assert.deepEqual(JSON.parse(promptRecord('"lastPrompt":"abc\\')), { lastPrompt: "abc" });
  assert.deepEqual(JSON.parse(promptRecord('"lastPrompt":"a\\"b')), { lastPrompt: 'a"b' });
});

test("a load runs at most three programs at once, so a search still has one", async () => {
  const lens = await open();
  assert.equal(execs(lens.calls).length, 3);
  lens.event("exec", ended({ command: "files", stdout: raw.files }));
  assert.equal(execs(lens.calls).length, 4);
});

test("two ASCII characters are too few to search the transcripts, two Japanese ones are not", () => {
  assert.equal(phraseOf("ab"), null);
  assert.equal(phraseOf("abc"), "abc");
  assert.equal(phraseOf("ログ"), "ログ");
  assert.equal(phraseOf('a"b'), 'a\\"b');
});

test("sessions found only in the text come after the ones whose title matches", () => {
  const sessions = parseSessions(raw);
  const ranked = rankSessions(sessions, "build", new Set([PATH_B]));
  assert.deepEqual(ranked.map((s) => [s.id, Boolean(s.inText)]), [[ID_A, false], [ID_B, true]]);
});

test("sessions of the repository on screen come first and the others fold", () => {
  const groups = groupSessions(parseSessions(raw), `${HOME}/src/nikol`, HOME, false);
  assert.deepEqual(groups.map((g) => [g.key, g.sessions.length, g.open]), [["here", 1, true], ["other", 1, false]]);
});

test("parseRoots reads one answer per folder, empty for a folder that is gone", () => {
  const roots = parseRoots(`${HOME}/src/nikol\0\0`, [`${HOME}/src/nikol/app`, `${HOME}/gone`]);
  assert.equal(roots.get(`${HOME}/src/nikol/app`), `${HOME}/src/nikol`);
  assert.equal(roots.get(`${HOME}/gone`), "");
});

test("a session opens in the workspace showing the same repository, the shown one first", () => {
  const roots = new Map([[`${HOME}/src/nikol`, `${HOME}/src/nikol`], [`${HOME}/src/api/web`, `${HOME}/src/api`]]);
  assert.equal(workspaceFor(`${HOME}/src/api`, state(), roots), 2);
  assert.equal(workspaceFor(`${HOME}/src/other`, state(), roots), null);
});

test("enter resumes the selected session where its repository is open and closes the popup", async () => {
  const lens = await open();
  loaded(lens, { [`${HOME}/src/api/web`]: `${HOME}/src/api` });
  lens.event("key", { key: "enter" });
  assert.deepEqual(ran(lens.calls), [RESUME_A, CLOSE]);
});

test("a session already running in a tab is selected instead of opened twice", async () => {
  const lens = await open(state([{ id: 4, active: false, directory: `${HOME}/src/nikol`, session: ID_A }]));
  loaded(lens, {});
  lens.event("key", { key: "enter" });
  assert.deepEqual(ran(lens.calls), [["tab.select", { id: 4 }], CLOSE]);
});

test("a session whose folder is gone says so instead of opening", async () => {
  const lens = await open();
  loaded(lens, { [`${HOME}/src/nikol`]: "" });
  const refused = lens.event("key", { key: "enter" });
  assert.deepEqual(ran(lens.calls), []);
  assert.equal(cells(refused, PATH_A)[2].text, "Its folder is gone");
});

test("a click on a session resumes that one, whichever the cursor is on", async () => {
  const lens = await open();
  loaded(lens, { [`${HOME}/src/api/web`]: `${HOME}/src/api` });
  lens.event("click", { id: "others" });
  lens.event("click", { id: `row:${PATH_B}` });
  assert.deepEqual(ran(lens.calls), [["agent.resume", { app: "claude-code", session: ID_B, directory: `${HOME}/src/api`, workspace: 2, title: "ログを" }], CLOSE]);
  assert.deepEqual(lens.logs, []);
});

test("a click goes by the tabs open when it is made, not when the list was drawn", async () => {
  const lens = await open();
  loaded(lens, {});
  lens.event("click", { id: `row:${PATH_A}` }, state([{ id: 4, active: false, directory: `${HOME}/src/nikol`, session: ID_A }]));
  assert.deepEqual(ran(lens.calls), [["tab.select", { id: 4 }], CLOSE]);
});

test("a click on the other folders' heading shows and hides their sessions", async () => {
  const lens = await open();
  const folded = loaded(lens, {});
  assert.equal(find(folded, `row:${PATH_B}`), null);
  assert.equal(find(folded, "others").children[0].children[0].text, "▸");
  const shown = lens.event("click", { id: "others" });
  assert.equal(find(shown, "others").children[0].children[0].text, "▾");
  assert.equal(find(shown, `row:${PATH_B}`).selected, true);
  const hidden = lens.event("click", { id: "others" });
  assert.equal(find(hidden, `row:${PATH_B}`), null);
  assert.equal(find(hidden, `row:${PATH_A}`).selected, true);
  assert.deepEqual(lens.logs, []);
});

test("the reload button reads the sessions again, but not while they are being read", async () => {
  const lens = await open();
  lens.event("click", { id: "reload" });
  assert.equal(execs(lens.calls).length, 3);
  loaded(lens, {});
  const reading = lens.event("click", { id: "reload" });
  assert.deepEqual(execs(lens.calls).slice(-3).map((run) => run.command), ["files", "folders", "titles"]);
  assert.equal(find(reading, "reload").children[0].children[0].type, "spinner");
  assert.deepEqual(lens.logs, []);
});

test("typing filters at once and searches the transcripts once typing stops", async () => {
  const lens = await open();
  loaded(lens, {});
  lens.event("change", { id: "query", text: "ロ" });
  const typed = lens.event("change", { id: "query", text: "ログ" });
  assert.equal(find(typed, `row:${PATH_A}`), null);
  assert.equal(statusOf(typed), "Searching transcripts…");
  assert.deepEqual(lens.calls.filter(([name]) => name === "timer.after").map(([, timer]) => timer.id), ["search:2"]);
  lens.event("timer", { id: "search:2" });
  assert.deepEqual(execs(lens.calls).at(-1), { id: "search:2", command: "search", timeout: 15000, params: { phrase: "ログ", root: `${HOME}/.claude/projects` } });
  const found = lens.event("exec", ended({ id: "search:2", command: "search", stdout: `${PATH_A}\n${PATH_B}\n` }));
  assert.equal(cells(found, PATH_A)[2].text, "in text");
  const wide = lens.event("key", { key: "o", ctrl: true });
  assert.equal(find(wide, `row:${PATH_B}`).selected, true);
  assert.deepEqual(lens.logs, []);
});

test("a search for older text is dropped", async () => {
  const lens = await open();
  loaded(lens, {});
  lens.event("change", { id: "query", text: "abc" });
  lens.event("change", { id: "query", text: "abcd" });
  lens.event("timer", { id: "search:1" });
  assert.equal(execs(lens.calls).some((run) => run.id === "search:1"), false);
});

test("ageOf shows the largest whole unit", () => {
  assert.equal(ageOf(0, 30_000), "now");
  assert.equal(ageOf(0, 5 * 60_000), "5m");
  assert.equal(ageOf(0, 2 * 3_600_000), "2h");
  assert.equal(ageOf(0, 3 * 86_400_000), "3d");
});

test("failureOf treats rg finding nothing as no failure", () => {
  assert.equal(failureOf(ended({ code: 1 }), "rg"), null);
  assert.equal(failureOf(ended({ error: "not-found" }), "rg"), "rg was not found in PATH");
  assert.equal(failureOf(ended({ code: 2, stderr: "bad\nmore" }), "rg"), "bad");
});

test("the roots script finds the nearest repository, a worktree's too, and marks a folder that is gone", () => {
  const base = mkdtempSync(join(tmpdir(), "session-history-"));
  mkdirSync(join(base, "repo/.git"), { recursive: true });
  mkdirSync(join(base, "repo/app/src"), { recursive: true });
  mkdirSync(join(base, "worktree/lib"), { recursive: true });
  writeFileSync(join(base, "worktree/.git"), "gitdir: elsewhere\n");
  mkdirSync(join(base, "plain"), { recursive: true });
  const folders = [join(base, "repo/app/src"), join(base, "worktree/lib"), join(base, "plain"), join(base, "gone"), join(base, "repo")];
  const rootsCommand = JSON.parse(readFileSync(new URL("./manifest.json", import.meta.url), "utf8")).permissions.exec.roots;
  assert.deepEqual(rootsCommand.args.slice(2), ["sh", "{folders...}"]);
  const printed = execFileSync(rootsCommand.program, [...rootsCommand.args.slice(0, 3), ...folders]).toString();
  const roots = parseRoots(printed, folders);
  assert.deepEqual(folders.map((folder) => roots.get(folder)), [join(base, "repo"), join(base, "worktree"), join(base, "plain"), "", join(base, "repo")]);
});

test("a phrase Nikol refuses to pass to rg leaves the names searched, with no failure shown", async () => {
  const lens = await open();
  loaded(lens, {});
  lens.event("change", { id: "query", text: "--build" });
  lens.event("timer", { id: "search:1" });
  const refused = lens.event("exec", { id: "search:1", command: "search", code: null, stdout: "", stderr: "", truncated: false, error: "invalid-params" });
  assert.equal(statusOf(refused), "0 of 2");
  assert.deepEqual(refused.children.slice(4, -3), [{ type: "row", children: [{ type: "text", text: "No session matches", maxLines: 1, style: "dim" }], paddingX: 16 }]);
});

test("more folders than Nikol takes in one list are asked in turns", async () => {
  const tabs = Array.from({ length: MAX_FOLDERS + 2 }, (_, at) => ({ id: at + 10, active: false, directory: `${HOME}/many/${at}`, session: null }));
  const lens = await open(state(tabs));
  for (const command of LOADS) lens.event("exec", ended({ command, stdout: raw[command] }));
  const turns = () => execs(lens.calls).filter((run) => run.command === "roots").map((run) => run.params.folders);
  assert.equal(turns().length, 1);
  assert.equal(turns()[0].length, MAX_FOLDERS);
  const first = lens.event("exec", ended({ command: "roots", stdout: turns()[0].map((folder) => `${folder}\0`).join("") }));
  assert.equal(statusOf(first), "Loading…");
  assert.equal(turns().length, 2);
  const last = `${HOME}/many/${MAX_FOLDERS + 1}`;
  assert.equal(turns()[1].includes(last), true);
  const second = lens.event("exec", ended({ command: "roots", stdout: turns()[1].map((folder) => (folder === last ? `${HOME}/src/api\0` : `${folder}\0`)).join("") }));
  assert.equal(statusOf(second), "1 of 2");
  lens.event("key", { key: "o", ctrl: true });
  lens.event("key", { key: "enter" });
  assert.deepEqual(ran(lens.calls)[0], ["agent.resume", { app: "claude-code", session: ID_B, directory: `${HOME}/src/api`, workspace: 1, title: "ログを" }]);
});

test("a new state alone is not drawn again, so a session's age stays until the next event", async (t) => {
  const now = Date.now;
  t.after(() => {
    Date.now = now;
  });
  const updated = 1764806400 * 1000;
  const ageIn = (tree) => cells(tree, PATH_A).at(-1).text;
  Date.now = () => updated + 5 * 60_000;
  const lens = await open();
  const listed = loaded(lens, {});
  assert.equal(ageIn(listed), "5m");
  Date.now = () => updated + 3 * 3_600_000;
  const before = lens.calls.length;
  assert.equal(lens.render(state([{ id: 4, active: false, directory: `${HOME}/src/nikol`, session: ID_A }])), listed);
  assert.equal(lens.calls.length, before);
  assert.equal(ageIn(lens.event("key", { key: "x" })), "3h");
});

test("enter goes by the tabs open when it is pressed, though that state was not drawn", async () => {
  const lens = await open();
  loaded(lens, {});
  lens.render(state([{ id: 4, active: false, directory: `${HOME}/src/nikol`, session: ID_A }]));
  lens.event("key", { key: "enter" });
  assert.deepEqual(ran(lens.calls), [["tab.select", { id: 4 }], CLOSE]);
});

test("the folder the list starts from is the shown tab's when the sessions are read, not when the popup opened", async () => {
  const lens = await open();
  lens.render({ workspaces: [{ id: 1, active: true, tabs: [{ id: 3, active: true, directory: `${HOME}/src/api`, session: null }] }] });
  const listed = loaded(lens, {});
  assert.equal(find(listed, `row:${PATH_B}`).selected, true);
});
