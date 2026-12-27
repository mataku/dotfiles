import assert from "node:assert/strict";
import { test } from "node:test";

import { find, load } from "../nikol-node.js";

const MAIN = new URL("./main.js", import.meta.url);
const { SOURCES, ageOf, forSources, htmlUrlOf, isOnline, isReachable, keyOf, mergeResults, parseNotifications, pending, pruneDone, readDone, readState, resultOf, toItem } = (await load(MAIN)).module;
const github = SOURCES.find((source) => source.id === "github");

const fields = (over = {}) => ({
  id: "1",
  title: "Fix the login crash",
  context: "acme/app",
  reason: "review",
  url: "https://example.com/acme/app/pull/1",
  updatedAt: 1000,
  ...over,
});
const item = (over = {}) => toItem("github", fields(over));

test("builds an item that carries its source", () => {
  assert.deepEqual(item(), { source: "github", ...fields() });
});

test("refuses an item without an id or a title", () => {
  assert.equal(item({ id: "" }), null);
  assert.equal(item({ title: "  " }), null);
  assert.equal(item({ id: 7 }), null);
});

test("drops a url that is not http or https", () => {
  assert.equal(item({ url: "file:///etc/passwd" }).url, null);
  assert.equal(item({ url: undefined }).url, null);
});

test("fills missing optional fields with empty values", () => {
  assert.deepEqual(toItem("notes", { id: "a", title: "Read the spec" }), {
    source: "notes",
    id: "a",
    title: "Read the spec",
    context: "",
    reason: "",
    url: null,
    updatedAt: 0,
  });
});

test("keys an item by source and id", () => {
  assert.equal(keyOf(item({ id: "42" })), "github:42");
});

test("lists pending items newest first", () => {
  const list = [item({ id: "1", updatedAt: 1000 }), item({ id: "2", updatedAt: 3000 }), item({ id: "3", updatedAt: 2000 })];
  assert.deepEqual(pending(list, {}).map((i) => i.id), ["2", "3", "1"]);
});

test("hides an item marked done", () => {
  const list = [item({ id: "1" }), item({ id: "2" })];
  assert.deepEqual(pending(list, { "github:1": 1000 }).map((i) => i.id), ["2"]);
});

test("shows a done item again once it is updated", () => {
  const list = [item({ id: "1", updatedAt: 2000 })];
  assert.deepEqual(pending(list, { "github:1": 1000 }).map((i) => i.id), ["1"]);
});

test("forgets done marks whose items are gone", () => {
  const done = { "github:1": 1000, "github:9": 1000 };
  assert.deepEqual(pruneDone(done, [item({ id: "1" })]), { "github:1": 1000 });
});

test("replaces a source's items when its load succeeds", () => {
  const previous = { items: [item({ id: "1" })], errors: {}, fetchedAt: 1 };
  const next = mergeResults(previous, [{ source: "github", items: [item({ id: "2" })] }], 50);
  assert.deepEqual(next, { items: [item({ id: "2" })], errors: {}, fetchedAt: 50 });
});

test("keeps a source's last items when its load fails", () => {
  const previous = { items: [item({ id: "1" })], errors: {}, fetchedAt: 1 };
  const next = mergeResults(previous, [{ source: "github", error: "gh: not logged in" }], 50);
  assert.deepEqual(next, { items: [item({ id: "1" })], errors: { github: "gh: not logged in" }, fetchedAt: 50 });
});

test("leaves other sources' items alone", () => {
  const note = toItem("notes", { id: "a", title: "Read the spec" });
  const previous = { items: [item({ id: "1" }), note], errors: { notes: "old" }, fetchedAt: 1 };
  const next = mergeResults(previous, [{ source: "github", items: [] }], 50);
  assert.deepEqual(next, { items: [note], errors: { notes: "old" }, fetchedAt: 50 });
});

test("tells an item's age in the largest whole unit", () => {
  const now = 10 * 24 * 60 * 60 * 1000;
  const ago = (ms) => ageOf(now - ms, now);
  assert.equal(ago(20 * 1000), "now");
  assert.equal(ago(5 * 60 * 1000), "5m");
  assert.equal(ago(3 * 60 * 60 * 1000), "3h");
  assert.equal(ago(2 * 24 * 60 * 60 * 1000), "2d");
});

test("gives no age to an item without a time or from the future", () => {
  assert.equal(ageOf(0, 1000), "");
  assert.equal(ageOf(2000, 1000), "now");
});

test("reads stored done marks, dropping broken ones", () => {
  assert.deepEqual(readDone({ "github:1": 1000, "github:2": "x" }), { "github:1": 1000 });
  assert.deepEqual(readDone(null), {});
});

test("reads stored state back through the item shape", () => {
  const stored = { items: [item(), { source: "github", id: "", title: "x" }, "junk"], errors: { github: "boom", notes: 3 }, fetchedAt: 9 };
  assert.deepEqual(readState(stored), { items: [item()], errors: { github: "boom" }, fetchedAt: 9 });
});

test("reads missing or broken stored state as empty", () => {
  const empty = { items: [], errors: {}, fetchedAt: null };
  assert.deepEqual(readState(undefined), empty);
  assert.deepEqual(readState("nope"), empty);
  assert.deepEqual(readState({ items: "x", errors: null, fetchedAt: "y" }), empty);
});

const notification = (over = {}) => ({
  id: "100",
  unread: true,
  reason: "review_requested",
  updated_at: "2026-11-20T14:01:59Z",
  subject: { title: "Fix the login crash", type: "PullRequest", url: "https://api.github.com/repos/acme/app/pulls/12" },
  repository: { full_name: "acme/app", html_url: "https://github.com/acme/app" },
  ...over,
});
const subject = (type, url) => notification({ subject: { title: "t", type, url } });

test("turns a notification into an inbox item", () => {
  assert.deepEqual(parseNotifications(JSON.stringify([notification()])), [
    {
      source: "github",
      id: "100",
      title: "Fix the login crash",
      context: "acme/app",
      reason: "review",
      url: "https://github.com/acme/app/pull/12",
      updatedAt: Date.parse("2026-11-20T14:01:59Z"),
    },
  ]);
});

test("names the common reasons and passes unknown ones through", () => {
  const reasonOf = (reason) => parseNotifications(JSON.stringify([notification({ reason })]))[0].reason;
  assert.equal(reasonOf("mention"), "mention");
  assert.equal(reasonOf("team_mention"), "mention");
  assert.equal(reasonOf("assign"), "assigned");
  assert.equal(reasonOf("ci_activity"), "ci");
  assert.equal(reasonOf("author"), "your thread");
  assert.equal(reasonOf("something_new"), "something new");
});

test("skips notifications already read", () => {
  assert.deepEqual(parseNotifications(JSON.stringify([notification({ unread: false })])), []);
});

test("skips entries it cannot turn into an item", () => {
  const list = [notification({ id: "1" }), { id: "2" }, null, notification({ id: "3", subject: null })];
  assert.deepEqual(parseNotifications(JSON.stringify(list)).map((i) => i.id), ["1"]);
});

test("fails on a response that is not a list", () => {
  assert.throws(() => parseNotifications('{"message":"Bad credentials"}'));
  assert.throws(() => parseNotifications("not json"));
});

test("links a pull request, an issue and a commit to their pages", () => {
  assert.equal(htmlUrlOf(subject("PullRequest", "https://api.github.com/repos/acme/app/pulls/12")), "https://github.com/acme/app/pull/12");
  assert.equal(htmlUrlOf(subject("Issue", "https://api.github.com/repos/acme/app/issues/82")), "https://github.com/acme/app/issues/82");
  assert.equal(htmlUrlOf(subject("Commit", "https://api.github.com/repos/acme/app/commits/abc123")), "https://github.com/acme/app/commit/abc123");
});

test("links subjects without a page of their own to the closest list", () => {
  assert.equal(htmlUrlOf(subject("Release", "https://api.github.com/repos/acme/app/releases/555")), "https://github.com/acme/app/releases");
  assert.equal(htmlUrlOf(subject("Discussion", null)), "https://github.com/acme/app/discussions");
  assert.equal(htmlUrlOf(subject("CheckSuite", null)), "https://github.com/acme/app/actions");
  assert.equal(htmlUrlOf(subject("RepositoryInvitation", null)), "https://github.com/acme/app");
});

test("gives no link when the repository page is unknown", () => {
  assert.equal(htmlUrlOf(notification({ repository: { full_name: "acme/app" } })), null);
});

const NETWORK_UP = `Network information

IPv4 network interface information
     en0 : flags      : 0x5 (IPv4,DNS)
           address    : 192.0.2.10
           reach      : 0x00000002 (Reachable)

   REACH : flags 0x00000002 (Reachable)

IPv6 network interface information
   No IPv6 states found


   REACH : flags 0x00000000 (Not Reachable)

Network interfaces: en0
`;
const NETWORK_DOWN = `Network information

IPv4 network interface information
   No IPv4 states found


   REACH : flags 0x00000000 (Not Reachable)

IPv6 network interface information
   No IPv6 states found


   REACH : flags 0x00000000 (Not Reachable)

Network interfaces:
`;
test("reads the network as reachable when either address family is", () => {
  assert.equal(isReachable(NETWORK_UP), true);
  assert.equal(isReachable(NETWORK_UP.replace("IPv4", "IPv6")), true);
});

test("reads the network as unreachable when no address family is", () => {
  assert.equal(isReachable(NETWORK_DOWN), false);
});

test("forgets items and errors of a source that is no longer registered", () => {
  const kept = item({ id: "1" });
  const gone = toItem("retired", { id: "a", title: "Old" });
  const state = { items: [kept, gone], errors: { github: "boom", retired: "old" }, fetchedAt: 9 };
  assert.deepEqual(forSources(state, ["github"]), { items: [kept], errors: { github: "boom" }, fetchedAt: 9 });
});


const ended = (over = {}) => ({ id: "x", code: 0, stdout: "", stderr: "", truncated: false, error: null, ...over });

test("reads the network as up when it cannot be asked", () => {
  assert.equal(isOnline(ended({ stdout: NETWORK_UP })), true);
  assert.equal(isOnline(ended({ stdout: NETWORK_DOWN })), false);
  assert.equal(isOnline(ended({ error: "not-found", code: null })), true);
  assert.equal(isOnline(ended({ code: 1 })), true);
});

test("turns what gh printed into items or an error", () => {
  assert.deepEqual(resultOf(github, ended({ stdout: JSON.stringify([notification()]) })).items.map((i) => i.id), ["100"]);
  assert.deepEqual(resultOf(github, ended({ code: 1, stderr: "gh: not logged in\n" })), { source: "github", error: "gh: not logged in" });
  assert.deepEqual(resultOf(github, ended({ code: 1 })), { source: "github", error: "gh exited with 1" });
  assert.deepEqual(resultOf(github, ended({ code: null, error: "not-found" })), { source: "github", error: "gh is not installed" });
  assert.equal(resultOf(github, ended({ stdout: '{"message":"Bad credentials"}' })).error, "GitHub did not return a list of notifications");
});

const ON = { "settings.json": '{"enabled":true}' };

const open = async (data = {}) => {
  const lens = await load(MAIN, { place: "side", data: { ...data } });
  return { ...lens, started: lens.start() };
};
const commands = (calls) => calls.filter(([name]) => name === "exec").map(([, run]) => run.command);
const timers = (calls) => calls.filter(([name]) => name === "timer.after").map(([, timer]) => timer);
const ranOf = (calls, command) => calls.filter(([name, ran]) => name === "run" && ran === command).map(([, , args]) => args);
const reads = (calls) => calls.filter(([name, run]) => name === "exec" && run.command === "github-read").map(([, run]) => run.params.thread);
const rowsOf = (tree) => tree.body.children.at(-1).children;

const loadOnce = (event, list) => {
  event("exec", ended({ command: "network", stdout: NETWORK_UP }));
  return event("exec", ended({ command: "github", stdout: JSON.stringify(list) }));
};

test("is off until it is turned on, then loads and polls", async (t) => {
  const now = Date.now;
  t.after(() => {
    Date.now = now;
  });
  Date.now = () => 5000;
  const { calls, data, logs, event } = await open();
  assert.deepEqual(commands(calls), []);
  event("click", { id: "switch" });
  assert.equal(data["settings.json"], '{"enabled":true}');
  assert.deepEqual(commands(calls), ["network"]);
  const loaded = loadOnce(event, [notification()]);
  assert.equal(commands(calls).at(-1), "github");
  assert.deepEqual(rowsOf(loaded).map((row) => row.id), ["row:github:100"]);
  assert.equal(JSON.parse(data["state.json"]).fetchedAt, 5000);
  assert.deepEqual(timers(calls).at(-1), { millis: 300000, id: "poll:1" });
  assert.deepEqual(ranOf(calls, "lens.button.badge").at(-1), { on: true });
  assert.deepEqual(ranOf(calls, "lens.dock.badge"), [{ count: 0 }, { count: 1 }]);
  assert.deepEqual(logs, []);
});

test("loads nothing while the network is down", async () => {
  const { calls, event } = await open(ON);
  const down = event("exec", ended({ command: "network", stdout: NETWORK_DOWN }));
  assert.equal(commands(calls).length, 1);
  assert.equal(down.header.at(-3).text, "Offline");
  assert.equal(down.header.at(-2).id, "reload");
});

test("marking an item done hides it, keeps the mark and clears the dot", async () => {
  const { calls, data, logs, event } = await open(ON);
  loadOnce(event, [notification()]);
  const marked = event("click", { id: "done:github:100" });
  assert.equal(find(marked, "row:github:100"), null);
  assert.deepEqual(JSON.parse(data["done.json"]), { "github:100": Date.parse("2026-11-20T14:01:59Z") });
  assert.deepEqual(ranOf(calls, "lens.button.badge").at(-1), { on: false });
  assert.deepEqual(ranOf(calls, "lens.dock.badge").at(-1), { count: 0 });
  assert.deepEqual(logs, []);
  const again = await open(data);
  assert.equal(find(again.started, "row:github:100"), null);
  assert.equal(again.started.body.children[0].children[0].text, "Nothing waiting");
});

test("a click on a row copies its link and says so in a notice, leaving the row's time as it is", async () => {
  const { calls, logs, event } = await open(ON);
  loadOnce(event, [notification()]);
  const before = timers(calls).length;
  const clicked = event("click", { id: "row:github:100" });
  assert.deepEqual(ranOf(calls, "clipboard.write"), [{ text: "https://github.com/acme/app/pull/12" }]);
  assert.deepEqual(ranOf(calls, "lens.notice.show"), [{ text: "Copied the link" }]);
  assert.equal(timers(calls).length, before);
  const [button] = rowsOf(clicked);
  const time = button.children[0].children[1];
  assert.equal(time.width, 28);
  assert.notEqual(time.text, "Copied");
  assert.deepEqual(logs, []);
});

test("a click on a row without a link copies nothing", async () => {
  const { calls, logs, event } = await open(ON);
  loadOnce(event, [notification({ repository: { full_name: "acme/app" } })]);
  event("click", { id: "row:github:100" });
  assert.deepEqual(ranOf(calls, "clipboard.write"), []);
  assert.deepEqual(ranOf(calls, "lens.notice.show"), []);
  assert.deepEqual(logs, []);
});

test("the reload button loads again and gives its place to a spinner meanwhile", async () => {
  const { calls, logs, event } = await open(ON);
  const loaded = loadOnce(event, []);
  assert.equal(loaded.header.at(-2).id, "reload");
  const loading = event("click", { id: "reload" });
  assert.deepEqual(commands(calls), ["network", "github", "network"]);
  assert.equal(find(loading, "reload"), null);
  assert.equal(loading.header.at(-2).children[0].type, "spinner");
  assert.deepEqual(logs, []);
});

// The reload button is not drawn while loading, so turning the inbox off and on again is what asks for a reload then.
test("a reload asked for while loading runs once the load ends", async () => {
  const { calls, event } = await open(ON);
  event("click", { id: "switch" });
  event("click", { id: "switch" });
  assert.equal(commands(calls).length, 1);
  loadOnce(event, []);
  assert.equal(commands(calls).at(-1), "network");
  assert.equal(commands(calls).length, 3);
});

test("turning it off stops polling", async () => {
  const { calls, event } = await open(ON);
  loadOnce(event, []);
  const poll = timers(calls).at(-1).id;
  event("click", { id: "switch" });
  const count = commands(calls).length;
  event("timer", { id: poll });
  assert.equal(commands(calls).length, count);
});

test("the switch sits at the right end of the title row and shows whether it is on", async () => {
  const { started, event } = await open();
  assert.deepEqual(started.header, [{ type: "switch", id: "switch", on: false }]);
  event("click", { id: "switch" });
  const { header } = loadOnce(event, [notification()]);
  assert.deepEqual(header.at(-1), { type: "switch", id: "switch", on: true });
  assert.deepEqual(header.slice(0, 2), [{ type: "text", text: "1", style: "dim", grow: false }, { type: "fill" }]);
});

test("an item's row centres its time and Done button against a title of one or two lines", async () => {
  const { event } = await open(ON);
  const [button] = rowsOf(loadOnce(event, [notification()]));
  assert.equal(button.id, "row:github:100");
  assert.equal(button.children[0].align, "center");
});

test("an item's title is as small as its labels but in the text color, with room between items", async () => {
  const { event } = await open(ON);
  const list = loadOnce(event, [notification()]).body.children.at(-1);
  assert.equal(list.gap, 8);
  const title = list.children[0].children[0].children[0].children[1];
  assert.deepEqual([title.text, title.style, title.color], ["Fix the login crash", "dim", "fg"]);
});

test("an item's row shows no tooltip", async () => {
  const { event } = await open(ON);
  const [button] = rowsOf(loadOnce(event, [notification()]));
  assert.equal(button.tooltip, undefined);
});

test("rows reach near the panel's edges while their text lines up with the inbox's name", async () => {
  const { event } = await open(ON);
  const panel = loadOnce(event, [notification()]);
  assert.equal(panel.paddingX, 8);
  const [button] = rowsOf(panel);
  assert.deepEqual([button.children[0].paddingX, button.children[0].paddingY], [8, 4]);
  const [empty] = loadOnce(event, []).body.children;
  assert.deepEqual([empty.type, empty.paddingX, empty.children[0].text], ["row", 8, "Nothing waiting"]);
});

test("marking an item done marks its thread read on GitHub", async () => {
  const { calls, event } = await open(ON);
  loadOnce(event, [notification()]);
  event("click", { id: "done:github:100" });
  assert.deepEqual(reads(calls), ["100"]);
});

test("marks threads read one at a time, going on after a failure", async () => {
  const { calls, logs, event } = await open(ON);
  loadOnce(event, [notification({ id: "1" }), notification({ id: "2" }), notification({ id: "3" })]);
  ["1", "2", "3"].forEach((id) => event("click", { id: `done:github:${id}` }));
  assert.deepEqual(reads(calls), ["1"]);
  event("exec", ended({ command: "github-read", params: { thread: "1" } }));
  assert.deepEqual(reads(calls), ["1", "2"]);
  event("exec", ended({ command: "github-read", params: { thread: "2" }, code: 1, stderr: "gh: HTTP 403" }));
  assert.deepEqual(reads(calls), ["1", "2", "3"]);
  assert.deepEqual(logs, []);
});

test("an item stays done and nothing is shown when GitHub did not mark it read", async () => {
  const { data, event } = await open(ON);
  loadOnce(event, [notification()]);
  event("click", { id: "done:github:100" });
  const done = data["done.json"];
  const failed = event("exec", ended({ command: "github-read", params: { thread: "100" }, code: 1, stderr: "gh: HTTP 403" }));
  assert.equal(data["done.json"], done);
  assert.equal(failed.body.children[0].children[0].text, "Nothing waiting");
});

test("a new state alone is not drawn again, so an item's age stays until the next event", async (t) => {
  const now = Date.now;
  t.after(() => {
    Date.now = now;
  });
  const updated = Date.parse("2026-11-20T14:01:59Z");
  const ageIn = (tree) => rowsOf(tree)[0].children[0].children[1].text;
  Date.now = () => updated + 60_000;
  const { calls, render, event } = await open(ON);
  const loaded = loadOnce(event, [notification()]);
  const before = calls.length;
  Date.now = () => updated + 2 * 3_600_000;
  assert.equal(render({ workspaces: [{ id: 1, name: "nikol", active: true, tabs: [] }] }), loaded);
  assert.equal(calls.length, before);
  assert.notEqual(ageIn(event("timer", { id: "poll:0" })), ageIn(loaded));
});
