/// <reference path="../nikol.d.ts" />
// @ts-check
const ROW_HEIGHT = 30;
const PADDING_X = 16;

const wordsOf = (query) => query.toLowerCase().split(/\s+/).filter(Boolean);

export function matchesOf(workspaces, query) {
  const words = wordsOf(query);
  if (words.length === 0) return workspaces;
  const matches = workspaces.filter((it) => words.every((word) => it.name.toLowerCase().includes(word)));
  const starts = (it) => it.name.toLowerCase().startsWith(words[0]);
  return [...matches.filter(starts), ...matches.filter((it) => !starts(it))];
}

const isBlocked = (agent) => agent.status === "blocked" || agent.children.some(isBlocked);

export const waits = (workspace) => workspace.tabs.some((tab) => tab.agents.some(isBlocked));

// Why not simply the first: going to the workspace already on screen does nothing.
const firstOf = (listed) => listed.find((it) => !it.active) ?? listed[0];

const { ui } = nikol;
let workspaces = [];
let query = "";
let cursor = null;

const listed = () => matchesOf(workspaces, query);

function update(state) {
  if (state) workspaces = state.workspaces ?? [];
  const list = listed();
  if (!list.some((it) => it.id === cursor)) cursor = firstOf(list)?.id ?? null;
}

function step(by) {
  const ids = listed().map((it) => it.id);
  if (ids.length > 0) cursor = ids[(ids.indexOf(cursor) + by + ids.length) % ids.length];
}

function jump(id) {
  if (id === null) return;
  nikol.run("workspace.select", { id });
  nikol.popup.close();
}

function onKey({ key, cmd, alt, ctrl }) {
  if (cmd || alt || ctrl) return;
  if (key === "down") step(1);
  else if (key === "up") step(-1);
  else if (key === "enter") jump(cursor);
}

function typed(payload, state) {
  update(state);
  query = payload.text;
  cursor = null;
  update();
}

function rowView(workspace) {
  const parts = [ui.text(workspace.name, { maxLines: 1 })];
  if (workspace.active) parts.push(ui.text("current", { style: "dim", grow: false }));
  if (waits(workspace)) parts.push(ui.dot("status.blocked", { size: 8 }));
  return ui.button(`row:${workspace.id}`, [ui.row(parts, { height: ROW_HEIGHT, gap: 8, paddingX: PADDING_X, align: "center" })], {
    selected: workspace.id === cursor,
    onClick: () => jump(workspace.id),
  });
}

nikol.register({
  start: update,
  event(name, payload, state) {
    update(state);
    if (name === "key") onKey(payload);
  },
  render(state) {
    update(state);
    const list = listed();
    return ui.column(
      [
        ui.row([ui.textField("query", "", { placeholder: "Go to workspace…", onChange: typed })], { paddingX: PADDING_X, paddingY: 8 }),
        ui.divider(),
        ui.spacer(4),
        list.length === 0
          ? ui.row([ui.text("No workspace matches", { style: "dim", maxLines: 1 })], { height: ROW_HEIGHT, paddingX: PADDING_X })
          : ui.scroll(list.map(rowView), { gap: 1, reveal: `row:${cursor}` }),
      ],
      { padding: 4 },
    );
  },
});
