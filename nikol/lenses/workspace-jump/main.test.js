import assert from "node:assert/strict";
import { test } from "node:test";

const { createWorkspaceJump, matchesOf, waits } = await import("./main.js");

const agent = (status, children = []) => ({ name: status, status, children });
const workspace = (id, name, active = false, agents = []) => ({ id, name, active, tabs: [{ id: id * 10, agents }] });
const state = () => ({ workspaces: [workspace(1, "nikol", true), workspace(2, "my-api"), workspace(3, "API docs", false, [agent("blocked")]), workspace(4, "dotfiles")] });

function open(first = state()) {
  const runs = [];
  const nikol = {
    ui: new Proxy({}, { get: (_, type) => (...args) => ({ type, args }) }),
    run: (name, args) => runs.push([name, args]),
    popup: { close: () => runs.push(["close"]) },
  };
  const lens = createWorkspaceJump(nikol);
  lens.start(first);
  const press = (key, modifiers = {}) => lens.event("key", { key, shift: false, cmd: false, alt: false, ctrl: false, ...modifiers }, first);
  const type = (text) => lens.event("change", { id: "query", text }, first);
  return { lens, runs, press, type };
}

const selected = (tree) => rows(tree).find((row) => row.args[2].selected)?.args[0];
const rows = (node) => {
  if (Array.isArray(node)) return node.flatMap(rows);
  if (!node || typeof node !== "object") return [];
  if (node.type === "button") return [node];
  return rows(node.args);
};
const names = (list) => list.map((it) => it.name);

test("without a query every workspace is listed in the sidebar's order", () => {
  assert.deepEqual(names(matchesOf(state().workspaces, "  ")), ["nikol", "my-api", "API docs", "dotfiles"]);
});

test("a query keeps the names holding every word, ignoring case, those starting with it first", () => {
  assert.deepEqual(names(matchesOf(state().workspaces, "api")), ["API docs", "my-api"]);
  assert.deepEqual(names(matchesOf(state().workspaces, "docs API")), ["API docs"]);
});

test("a workspace waits when an agent in it, or one that agent runs, is blocked", () => {
  assert.equal(waits(workspace(1, "a", false, [agent("blocked")])), true);
  assert.equal(waits(workspace(1, "a", false, [agent("working", [agent("blocked")])])), true);
  assert.equal(waits(workspace(1, "a", false, [agent("working")])), false);
});

test("Return goes to the first workspace that is not on screen and closes the popup", () => {
  const { runs, press } = open();
  press("enter");
  assert.deepEqual(runs, [["workspace.select", { id: 2 }], ["close"]]);
});

test("Return after typing goes to the best match", () => {
  const { runs, press, type } = open();
  type("api");
  press("enter");
  assert.deepEqual(runs[0], ["workspace.select", { id: 3 }]);
});

test("the arrows move the selection and wrap around", () => {
  const { lens, press } = open();
  press("up");
  assert.equal(selected(lens.render(state())), "row:1");
  press("up");
  assert.equal(selected(lens.render(state())), "row:4");
  press("down");
  assert.equal(selected(lens.render(state())), "row:1");
});

test("a click goes to the workspace clicked", () => {
  const { lens, runs } = open();
  lens.event("click", { id: "row:4" }, state());
  assert.deepEqual(runs, [["workspace.select", { id: 4 }], ["close"]]);
});

test("Return does nothing when no workspace matches", () => {
  const { runs, press, type } = open();
  type("nothing");
  press("enter");
  assert.deepEqual(runs, []);
});

test("a selected workspace that closes gives its place to the first one not on screen", () => {
  const { lens, press, runs } = open();
  press("down");
  const left = { workspaces: state().workspaces.filter((it) => it.id !== 3) };
  assert.equal(selected(lens.render(left)), "row:2");
  lens.event("key", { key: "enter" }, left);
  assert.deepEqual(runs[0], ["workspace.select", { id: 2 }]);
});

test("the only workspace is selected though it is on screen", () => {
  const { lens } = open({ workspaces: [workspace(1, "nikol", true)] });
  assert.equal(selected(lens.render({ workspaces: [workspace(1, "nikol", true)] })), "row:1");
});
