import assert from "node:assert/strict";
import { test } from "node:test";

import { load } from "../nikol-node.js";

const MAIN = new URL("./main.js", import.meta.url);
const { matchesOf, waits } = (await load(MAIN)).module;

const agent = (status, children = []) => ({ name: status, status, children });
const workspace = (id, name, active = false, agents = []) => ({ id, name, active, tabs: [{ id: id * 10, agents }] });
const state = () => ({ workspaces: [workspace(1, "nikol", true), workspace(2, "my-api"), workspace(3, "API docs", false, [agent("blocked")]), workspace(4, "dotfiles")] });

const jumpedTo = (id) => [["run", "workspace.select", { id }], ["run", "lens.popup.close", {}]];

async function open(first = state()) {
  const lens = await load(MAIN, { place: "popup" });
  lens.start(first);
  const press = (key, modifiers = {}) => lens.event("key", { key, shift: false, cmd: false, alt: false, ctrl: false, ...modifiers });
  const type = (text) => lens.event("change", { id: "query", text });
  return { ...lens, press, type };
}

const rows = (node) => {
  if (Array.isArray(node)) return node.flatMap(rows);
  if (!node || typeof node !== "object") return [];
  if (node.type === "button") return [node];
  return rows(node.children);
};
const selected = (tree) => rows(tree).find((row) => row.selected)?.id;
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

test("Return goes to the first workspace that is not on screen and closes the popup", async () => {
  const { calls, press } = await open();
  press("enter");
  assert.deepEqual(calls, jumpedTo(2));
});

test("Return after typing goes to the best match", async () => {
  const { calls, press, type } = await open();
  assert.deepEqual(rows(type("api")).map((row) => row.id), ["row:3", "row:2"]);
  press("enter");
  assert.deepEqual(calls, jumpedTo(3));
});

test("the arrows move the selection and wrap around", async () => {
  const { press } = await open();
  assert.equal(selected(press("up")), "row:1");
  assert.equal(selected(press("up")), "row:4");
  assert.equal(selected(press("down")), "row:1");
});

test("a click goes to the workspace clicked", async () => {
  const { calls, logs, event } = await open();
  event("click", { id: "row:4" });
  assert.deepEqual(calls, jumpedTo(4));
  assert.deepEqual(logs, []);
});

test("Return does nothing when no workspace matches", async () => {
  const { calls, press, type } = await open();
  assert.deepEqual(rows(type("nothing")), []);
  press("enter");
  assert.deepEqual(calls, []);
});

test("a selected workspace that closes gives its place to the first one not on screen", async () => {
  const { calls, render, event, press } = await open();
  press("down");
  const left = { workspaces: state().workspaces.filter((it) => it.id !== 3) };
  assert.equal(selected(render(left)), "row:2");
  event("key", { key: "enter" }, left);
  assert.deepEqual(calls, jumpedTo(2));
});

test("a query typed as a workspace closes selects among those left", async () => {
  const { calls, event, press } = await open();
  const left = { workspaces: state().workspaces.filter((it) => it.id !== 3) };
  assert.equal(selected(event("change", { id: "query", text: "api" }, left)), "row:2");
  press("enter");
  assert.deepEqual(calls, jumpedTo(2));
});

test("the only workspace is selected though it is on screen", async () => {
  const only = { workspaces: [workspace(1, "nikol", true)] };
  const { render } = await open(only);
  assert.equal(selected(render(only)), "row:1");
});
