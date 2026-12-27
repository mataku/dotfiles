/// <reference path="../nikol.d.ts" />
// @ts-check
// The buttons at the right end of Nikol's tab bar, in the order written here, with no tooltips.
// An id is a lens's folder name, or "scheduler" for Nikol's Scheduler.

const ORDER = ["inbox", "simulators", "scheduler"];

const tree = nikol.ui.row(
  ORDER.map((id) => nikol.ui.headerButton(id)),
  { gap: 4 },
);

nikol.register({
  render() {
    return tree;
  },
});
