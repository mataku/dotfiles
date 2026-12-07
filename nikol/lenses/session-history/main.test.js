import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const lens = await import("./main.js");
const { MAX_FOLDERS, createSessionHistory, failureOf, groupSessions, LOADS, parseRoots, parseSessions, phraseOf, promptRecord, rankSessions, workspaceFor } = lens;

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

function fakeNikol() {
  const runs = [];
  const commands = [];
  const timers = [];
  let closed = 0;
  const node = (type) => (...args) => ({ type, args });
  const ui = new Proxy({}, { get: (_, type) => node(type) });
  return {
    runs,
    commands,
    timers,
    closed: () => closed,
    home: HOME,
    ui,
    exec: (command, params, options) => runs.push({ id: options?.id ?? command, command, params, options }),
    run: (name, args) => commands.push({ name, args }),
    timer: { after: (millis, id) => timers.push({ millis, id }) },
    popup: { close: () => closed++ },
  };
}

function loaded(nikol, lens, roots) {
  for (const load of LOADS) {
    lens.event("exec", ended({ command: load, stdout: raw[load] }), undefined);
  }
  const asked = nikol.runs.find((run) => run.id === "roots").params.folders;
  lens.event("exec", ended({ command: "roots", stdout: asked.map((folder) => roots[folder] ?? folder).join("\0") + "\0" }));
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

test("a load runs at most three programs at once, so a search still has one", () => {
  const nikol = fakeNikol();
  const lens = createSessionHistory(nikol);
  lens.start(state());
  assert.equal(nikol.runs.length, 3);
  lens.event("exec", ended({ command: "files", stdout: raw.files }));
  assert.equal(nikol.runs.length, 4);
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

test("enter resumes the selected session where its repository is open and closes the popup", () => {
  const nikol = fakeNikol();
  const lens = createSessionHistory(nikol);
  lens.start(state());
  loaded(nikol, lens, { [`${HOME}/src/api/web`]: `${HOME}/src/api` });
  lens.event("key", { key: "enter" });
  assert.deepEqual(nikol.commands, [{ name: "agent.resume", args: { app: "claude-code", session: ID_A, directory: `${HOME}/src/nikol`, workspace: 1, title: "Fix the build" } }]);
  assert.equal(nikol.closed(), 1);
});

test("a session already running in a tab is selected instead of opened twice", () => {
  const nikol = fakeNikol();
  const lens = createSessionHistory(nikol);
  lens.start(state([{ id: 4, active: false, directory: `${HOME}/src/nikol`, session: ID_A }]));
  loaded(nikol, lens, {});
  lens.event("key", { key: "enter" });
  assert.deepEqual(nikol.commands, [{ name: "tab.select", args: { id: 4 } }]);
});

test("a session whose folder is gone says so instead of opening", () => {
  const nikol = fakeNikol();
  const lens = createSessionHistory(nikol);
  lens.start(state());
  loaded(nikol, lens, { [`${HOME}/src/nikol`]: "" });
  lens.event("key", { key: "enter" });
  assert.deepEqual(nikol.commands, []);
  assert.equal(lens.model.errors.get(PATH_A), "Its folder is gone");
});

test("typing filters at once and searches the transcripts once typing stops", () => {
  const nikol = fakeNikol();
  const lens = createSessionHistory(nikol);
  lens.start(state());
  loaded(nikol, lens, {});
  lens.event("change", { id: "query", text: "ロ" });
  lens.event("change", { id: "query", text: "ログ" });
  assert.deepEqual(nikol.timers.map((t) => t.id), ["search:2"]);
  lens.event("timer", { id: "search:2" });
  const search = nikol.runs.at(-1);
  assert.equal(search.id, "search:2");
  assert.deepEqual(search.params, { phrase: "ログ", root: `${HOME}/.claude/projects` });
  lens.event("exec", ended({ id: "search:2", command: "search", stdout: `${PATH_B}\n` }));
  assert.deepEqual([...lens.model.found], [PATH_B]);
  lens.event("key", { key: "o", ctrl: true });
  assert.equal(lens.model.cursor, PATH_B);
});

test("a search for older text is dropped", () => {
  const nikol = fakeNikol();
  const lens = createSessionHistory(nikol);
  lens.start(state());
  loaded(nikol, lens, {});
  lens.event("change", { id: "query", text: "abc" });
  lens.event("change", { id: "query", text: "abcd" });
  lens.event("timer", { id: "search:1" });
  assert.equal(nikol.runs.some((run) => run.id === "search:1"), false);
});

test("ageOf shows the largest whole unit", () => {
  const { ageOf } = lens;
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

test("a phrase Nikol refuses to pass to rg leaves the names searched, with no failure shown", () => {
  const nikol = fakeNikol();
  const lens = createSessionHistory(nikol);
  lens.start(state());
  loaded(nikol, lens, {});
  lens.event("change", { id: "query", text: "--build" });
  lens.event("timer", { id: "search:1" });
  lens.event("exec", { id: "search:1", command: "search", code: null, stdout: "", stderr: "", truncated: false, error: "invalid-params" });
  assert.equal(lens.model.found, null);
  assert.equal(lens.model.searchFailure, null);
  assert.equal(lens.model.searching, false);
});

test("more folders than Nikol takes in one list are asked in turns", () => {
  const nikol = fakeNikol();
  const lens = createSessionHistory(nikol);
  const tabs = Array.from({ length: MAX_FOLDERS + 2 }, (_, at) => ({ id: at + 10, active: false, directory: `${HOME}/many/${at}`, session: null }));
  lens.start(state(tabs));
  for (const load of LOADS) lens.event("exec", ended({ command: load, stdout: raw[load] }), undefined);
  const turns = () => nikol.runs.filter((run) => run.command === "roots").map((run) => run.params.folders);
  assert.equal(turns().length, 1);
  assert.equal(turns()[0].length, MAX_FOLDERS);
  lens.event("exec", ended({ command: "roots", stdout: turns()[0].map((folder) => `${folder}\0`).join("") }));
  assert.equal(lens.model.listed, false);
  assert.equal(turns().length, 2);
  lens.event("exec", ended({ command: "roots", stdout: turns()[1].map((folder) => `${folder}\0`).join("") }));
  assert.equal(lens.model.listed, true);
  assert.equal(lens.model.roots.get(`${HOME}/many/${MAX_FOLDERS + 1}`), `${HOME}/many/${MAX_FOLDERS + 1}`);
});
