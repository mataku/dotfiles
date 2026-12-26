import assert from "node:assert/strict";
import { test } from "node:test";

const registered = [];
const files = {};
const ui = new Proxy({}, { get: (_, type) => (...args) => ({ type, args }) });
globalThis.nikol = { register: (lens) => registered.push(lens), ui, readTextFile: (path) => files[path] ?? null, watchFolder: () => {}, run: () => {} };
const { agentLines, nestedLines, menuOf, workspaceLook, workspaceMove, readPlans, stepColor, orderItems, reorderGroup, sectionsOf, workspaceMenu, moveOf } = await import("./main.js");

const agent = (name, status, children = []) => ({ app: "claude-code", name, status, unread: false, message: "", since: 1000, children });
const tab = (id, name, agents = [], extra = {}) => ({ id, name, directory: `/src/${name}`, active: false, agents, session: null, shown: false, startedBy: null, idleWorkers: 0, app: null, ...extra });
const state = {
  workspaces: [
    {
      id: 1,
      name: "nikol",
      active: true,
      tabs: [
        tab(1, "Claude Code", [agent("Fix the build", "working", [agent("Explore", "working")])], { idleWorkers: 1, shown: true }),
        tab(2, "fish"),
        tab(3, "Codex", [agent("Review", "done")], { startedBy: 1, shown: true }),
        tab(4, "Codex", [], { startedBy: 1, app: "codex" }),
      ],
    },
    { id: 2, name: "dotfiles", active: false, tabs: [tab(5, "fish")] },
    { id: 3, name: "api", active: false, tabs: [tab(6, "Claude Code", [agent("Asks", "blocked")])] },
  ],
};

const agents = (lines) => lines.map((line) => (line.group ? `# ${line.group.name}` : `${"  ".repeat(line.depth)}${line.name}`));

test("workspaces without agents are left out, and the one whose agent waits on you comes first", () => {
  assert.deepEqual(agents(agentLines(state)), ["# api", "Asks", "# nikol", "Fix the build", "  Explore", "  Review", "  Codex"]);
});

// A worker that stops before its first report, at a trust or permission prompt, is the one the user most needs to reach.
test("a worker without a report gets a line named after its tab, with its agent's icon", () => {
  const line = agentLines(state).at(-1);
  assert.equal(line.name, "Codex");
  assert.equal(line.app, "codex");
});

const ranked = (workspaceOrder) => ({
  workspaceOrder,
  workspaces: [
    {
      id: 1,
      name: "nikol",
      active: true,
      tabs: [
        tab(1, "Claude Code", [agent("Never typed in", "idle")], { updateRank: 0 }),
        tab(2, "Claude Code", [agent("Older", "blocked")], { updateRank: 1 }),
        tab(3, "Claude Code", [agent("Never typed in either", "idle")], { updateRank: 0 }),
        tab(4, "Claude Code", [agent("Newest", "working", [agent("Explore", "working")])], { updateRank: 2 }),
        tab(5, "Codex", [agent("Review", "done")], { startedBy: 4, updateRank: 0 }),
      ],
    },
  ],
});

test("in the recent order a workspace's agents go by which was updated last, each with its subagents and workers", () => {
  assert.deepEqual(agents(agentLines(ranked("recent"))), ["# nikol", "Newest", "  Explore", "  Review", "Older", "Never typed in", "Never typed in either"]);
});

test("in the recent order the panes of a split tab stay together, where the one updated last puts them", () => {
  const pane = (id, name, group, updateRank) => tab(id, "Claude Code", [agent(name, "idle")], { group, updateRank });
  const tabs = [pane(1, "Other", 1, 2), pane(2, "Left", 2, 1), pane(3, "Right", 2, 3)];
  assert.deepEqual(agents(agentLines({ workspaceOrder: "recent", workspaces: [{ id: 1, name: "nikol", active: true, tabs }] })), ["# nikol", "Left", "Right", "Other"]);
});

test("in the manual order a workspace's agents keep the order of the tab bar", () => {
  assert.deepEqual(agents(agentLines(ranked("manual"))), ["# nikol", "Never typed in", "Older", "Never typed in either", "Newest", "  Explore", "  Review"]);
});

test("a worker closes on its own, and an agent with workers that are done can close those", () => {
  const menus = agentLines(state).filter((line) => !line.group).map((line) => menuOf(line).map((item) => item.id));
  assert.deepEqual(menus, [[], ["closeIdle"], [], ["close"], ["close"]]);
});

// Shown lines one under another are filled as one, so the tab on screen reads as one block with its subagents and workers.
test("a shown line joins the shown lines next to it, and a group heading breaks the join", () => {
  const joins = agentLines(state).filter((line) => !line.group).map((line) => [line.name, line.joinAbove, line.joinBelow]);
  assert.deepEqual(joins, [
    ["Asks", false, false],
    ["Fix the build", false, true],
    ["Explore", true, true],
    ["Review", true, false],
    ["Codex", false, false],
  ]);
});

test("a line stopped for a minute or more shows since when, and a working one does not", () => {
  const since = agentLines(state).filter((line) => !line.group).map((line) => line.since);
  assert.deepEqual(since, [1000, null, null, 1000, null]);
});

const marksOf = (tabs) => {
  const lines = agentLines({ workspaces: [{ id: 1, name: "nikol", active: true, tabs }] });
  return lines.filter((line) => !line.group).map((line) => [line.name, line.mark]);
};

test("an agent working on its own turns", () => {
  assert.deepEqual(marksOf([tab(1, "Claude Code", [agent("Fix", "working")])]), [["Fix", "working"]]);
  assert.deepEqual(marksOf([tab(1, "Claude Code", [agent("Fix", "working", [agent("Explore", "done")])])]), [
    ["Fix", "working"],
    ["Explore", "done"],
  ]);
});

test("a working agent leaves its mark out while an agent it runs works, however far in", () => {
  const tabs = [tab(1, "Claude Code", [agent("Fix", "working", [agent("Plan", "working", [agent("Explore", "working")]), agent("Review", "working")])])];
  assert.deepEqual(marksOf(tabs), [
    ["Fix", null],
    ["Plan", null],
    ["Explore", "working"],
    ["Review", "working"],
  ]);
});

test("a working agent leaves its mark out while a worker it started works, or an agent that worker runs", () => {
  const tabs = [
    tab(1, "Claude Code", [agent("Orchestrate", "working")]),
    tab(2, "Codex", [agent("Implement", "working", [agent("Explore", "working")])], { startedBy: 1 }),
  ];
  assert.deepEqual(marksOf(tabs), [
    ["Orchestrate", null],
    ["Implement", null],
    ["Explore", "working"],
  ]);
});

test("a working agent keeps its mark over workers that do not work", () => {
  const tabs = [
    tab(1, "Claude Code", [agent("Orchestrate", "working")]),
    tab(2, "Codex", [agent("Review", "done")], { startedBy: 1 }),
    tab(3, "Codex", [], { startedBy: 1, app: "codex" }),
  ];
  assert.deepEqual(marksOf(tabs), [
    ["Orchestrate", "working"],
    ["Review", "done"],
    ["Codex", "idle"],
  ]);
});

// A dot asks for the user, which a working agent further in must not hide.
test("an agent that does not work keeps its mark over one that does", () => {
  for (const status of ["blocked", "error", "done", "idle"]) {
    const tabs = [tab(1, "Claude Code", [agent("Asks", status, [agent("Explore", "working")])]), tab(2, "Codex", [agent("Implement", "working")], { startedBy: 1 })];
    assert.deepEqual(marksOf(tabs), [
      ["Asks", status],
      ["Explore", "working"],
      ["Implement", "working"],
    ]);
  }
});

test("a line whose mark is left out keeps its status, and shows no age", () => {
  const line = agentLines(state).find((line) => line.name === "Fix the build");
  assert.deepEqual([line.status, line.mark, line.since], ["working", null, null]);
});

test("nested, every workspace is followed by its own agents", () => {
  const lines = nestedLines(state, agentLines(state)).map((line) => (line.workspace ? `# ${line.workspace.name}` : line.name));
  assert.deepEqual(lines, ["# nikol", "Fix the build", "Explore", "Review", "Codex", "# dotfiles", "# api", "Asks"]);
});

test("nested, every workspace name is bold, and the ones not active are faded rather than filled", () => {
  assert.deepEqual(workspaceLook({ active: true }, true), { bold: true, opacity: 1, selected: false });
  assert.deepEqual(workspaceLook({ active: false }, true), { bold: true, opacity: 0.6, selected: false });
});

test("a workspace dragged into another place moves before the one it now sits before, or to the end", () => {
  assert.deepEqual(workspaceMove({ id: "workspace:3", before: "workspace:1" }), { id: 3, before: 1 });
  assert.deepEqual(workspaceMove({ id: "workspace:3", before: null }), { id: 3, before: null });
});

test("split, the active workspace is filled and no name is bold or faded", () => {
  assert.deepEqual(workspaceLook({ active: true }, false), { bold: false, opacity: 1, selected: true });
  assert.deepEqual(workspaceLook({ active: false }, false), { bold: false, opacity: 1, selected: false });
});

const planFile = (tasks) => JSON.stringify({ version: 1, agent: "claude", plan: { title: "Ship", percent: 0, done: 1, total: 3, tasks } });
const tasks = [
  { title: "Research", status: "done", share: 0.5, children: [] },
  {
    title: "Build", status: "in_progress", share: 0.5,
    children: [
      { title: "Tree", status: "blocked", share: 0.25, children: [] },
      { title: "Bar", status: "in_progress", share: 0.25, children: [] },
    ],
  },
];

test("only a tab's first agent carries the tab's session, for itself and for each worker", () => {
  const withSessions = structuredClone(state);
  const tabs = withSessions.workspaces[0].tabs;
  tabs[0].session = "lead";
  tabs[2].session = "worker";
  const sessions = agentLines(withSessions).filter((line) => !line.group).map((line) => [line.name, line.session]);
  assert.deepEqual(sessions, [["Asks", null], ["Fix the build", "lead"], ["Explore", null], ["Review", "worker"], ["Codex", null]]);
});

test("a plan file whose text did not change keeps its parsed plan, and a session without a plan has none", () => {
  const path = "~/.local/state/agent-timeline/s1.json";
  const read = (p) => (p === path ? planFile(tasks) : null);
  const first = readPlans(["s1", "s2"], read, new Map());
  assert.deepEqual([...first.keys()], ["s1"]);
  assert.equal(readPlans(["s1"], read, first).get("s1"), first.get("s1"));
});

const find = (node, match, found = []) => {
  if (node === null || typeof node !== "object") return found;
  if (match(node)) found.push(node);
  for (const value of Array.isArray(node) ? node : Object.values(node)) find(value, match, found);
  return found;
};

test("an agent with a plan shows a header with its bar, and a click on it opens every task without selecting the tab", () => {
  const lens = registered[0];
  const withPlan = structuredClone(state);
  withPlan.sidebar = { layout: "split" };
  withPlan.workspaces[0].tabs[0].session = "lead";
  files["~/.local/state/agent-timeline/lead.json"] = planFile(tasks);
  const runs = [];
  nikol.run = (...args) => runs.push(args);

  lens.start(withPlan);
  const bottom = (tree) => find(tree, (node) => node.type === "button" && node.args[0].startsWith("tab:1:"))[0].args[1][0].args[0].at(-1).args[0];
  const closed = lens.render(withPlan);
  assert.equal(bottom(closed), 8);
  assert.deepEqual(find(closed, (node) => node.type === "disclosure").map((node) => node.args.slice(0, 2)), [["plan:lead", false]]);
  assert.equal(find(closed, (node) => node.type === "progress").length, 1);
  assert.equal(find(closed, (node) => node.type === "item").length, 0);
  assert.ok(find(closed, (node) => node.type === "text" && node.args[0] === "Ship").length > 0);
  assert.equal(find(closed, (node) => node.type === "text" && node.args[0] === "Bar").length, 0);

  lens.event("click", { id: "plan:lead" }, withPlan);
  const open = lens.render(withPlan);
  assert.equal(bottom(open), 4);
  assert.deepEqual(find(open, (node) => node.type === "item").map((node) => node.args[0]), ["Research", "Build", "Tree", "Bar"]);
  assert.deepEqual(runs, []);

  lens.event("click", { id: "plan:lead" }, withPlan);
  assert.equal(find(lens.render(withPlan), (node) => node.type === "item").length, 0);
});

test("a changed plan file shows once the folder reports it", () => {
  const lens = registered[0];
  const withPlan = structuredClone(state);
  withPlan.sidebar = { layout: "nested" };
  withPlan.workspaces[0].tabs[0].session = "lead";
  files["~/.local/state/agent-timeline/lead.json"] = planFile(tasks);
  lens.start(withPlan);
  files["~/.local/state/agent-timeline/lead.json"] = JSON.stringify({ version: 1, plan: { title: "Renamed", tasks } });
  lens.event("folder", {}, withPlan);
  assert.ok(find(lens.render(withPlan), (node) => node.type === "text" && node.args[0] === "Renamed").length > 0);
});

test("only the steps in progress or blocked keep the full text colour", () => {
  assert.deepEqual(["pending", "in_progress", "blocked", "done"].map(stepColor), ["dim", "fg", "fg", "dim"]);
});

test("the heading's menu offers both orders and checks the one in use", () => {
  const checked = (state) => orderItems(state).filter((item) => item.checked).map((item) => item.id);
  assert.deepEqual(orderItems({ workspaceOrder: "recent" }).map((item) => item.id), ["manual", "recent"]);
  assert.deepEqual(checked({ workspaceOrder: "manual" }), ["manual"]);
  assert.deepEqual(checked({ workspaceOrder: "recent" }), ["recent"]);
  assert.deepEqual(checked({}), ["manual"]);
});

test("workspaces are dragged only in the manual order", () => {
  assert.equal(reorderGroup({ workspaceOrder: "manual" }), "workspaces");
  assert.equal(reorderGroup({ workspaceOrder: "recent" }), undefined);
});

test("open projects have a section of their own, and a Nikol without projects lists the workspaces alone", () => {
  const project = "a".repeat(32);
  const workspaces = [{ id: 9, name: "Ruby 4.1", project, tabs: [] }, { id: 1, name: "nikol", project: null, tabs: [] }];
  const names = (state) => sectionsOf(state).map((section) => [section.id, section.workspaces.map((workspace) => workspace.name)]);
  assert.deepEqual(names({ workspaces, sidebar: { sections: ["projects", "workspaces"] } }), [["projects", ["Ruby 4.1"]], ["workspaces", ["nikol"]]]);
  assert.deepEqual(names({ workspaces: [{ id: 1, name: "nikol", tabs: [] }], sidebar: { layout: "nested" } }), [["workspaces", ["nikol"]]]);
  assert.deepEqual(workspaceMenu(workspaces[0]).map((item) => item.id), [`edit:${project}`, "close"]);
  assert.deepEqual(moveOf({ id: "section:projects", before: null }), ["sidebar.section.move", { id: "projects", before: null }]);
});
