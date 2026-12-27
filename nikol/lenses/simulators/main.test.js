import assert from "node:assert/strict";
import { test } from "node:test";

import { find, load } from "../nikol-node.js";

const MAIN = new URL("./main.js", import.meta.url);
const lens = (await load(MAIN)).module;
const viewerIds = await import("../../simulators-viewer/ids.js");
const { bootCommand, displayName, failureOf, groupDevices, isOpen, parseEmulators, parseSimulators, readFolds, rowsOf, stopCommand, viewerCommand } = lens;

// The lens cannot import the viewer's modules (nikol loads a module only from inside the lens's folder), so both sides carry the id checks and these cases hold them to the same answers.
for (const [side, ids] of [["lens", lens], ["viewer", viewerIds]]) {
  test(`${side}: accepts simulator UDIDs only in their exact form`, () => {
    assert.equal(ids.isUdid("71E66660-C8B7-447B-AF87-531431BF3F50"), true);
    for (const value of ["71e66660-c8b7-447b-af87-531431bf3f50", "71E66660-C8B7-447B-AF87-531431BF3F50\n", " 71E66660-C8B7-447B-AF87-531431BF3F50", "71E66660C8B7447BAF87531431BF3F50", "booted", "", null, 7]) {
      assert.equal(ids.isUdid(value), false);
    }
  });

  test(`${side}: accepts emulator serials only as adb prints them`, () => {
    assert.equal(ids.isSerial("emulator-5554"), true);
    assert.equal(ids.isSerial("emulator-55540"), true);
    for (const value of ["emulator-5554 ", "emulator-", "emulator-5554;x", "192.168.0.2:5555", "-s", "", undefined]) assert.equal(ids.isSerial(value), false);
  });

  test(`${side}: accepts AVD ids that cannot be read as an option or a path`, () => {
    for (const value of ["Small_Phone_36", "Pixel_Tablet_E2E_36.1", "a", "Pixel-7"]) assert.equal(ids.isAvdId(value), true);
    for (const value of ["-avd", "--headless", ".hidden", "a b", "a/b", "a\nb", "", "x".repeat(129), null]) assert.equal(ids.isAvdId(value), false);
  });

  test(`${side}: accepts only pseudo-terminal device paths`, () => {
    assert.equal(ids.isTty("/dev/ttys014"), true);
    for (const value of ["/dev/tty", "/dev/ttys", "/dev/ttys014/..", "/dev/ttys01a", "ttys014", "/tmp/ttys014", ""]) assert.equal(ids.isTty(value), false);
  });
}

const UDID_A = "71E66660-C8B7-447B-AF87-531431BF3F50";
const UDID_B = "8AF905E9-8045-4CA8-86E7-BF15F3306525";
const UDID_C = "08D97595-94AF-41ED-B954-B1FF0A842706";

const simctl = (devices) => JSON.stringify({ devices });
const sim = (over) => ({ udid: UDID_A, name: "iPhone 17", state: "Shutdown", isAvailable: true, ...over });

const EMULATOR_TABLE = [
  "AVD ID                   AVD Name                      API Level      Status         Serial",
  "Pixel_Tablet_E2E_35      Pixel Tablet E2E 35           android-35     Offline",
  "Small_Phone_36           Small Phone 36                android-36.1   Online         emulator-5554",
  "Pixel_Tablet_E2E_36.1    Pixel Tablet E2E 36.1         android-36.1   Offline",
  "",
].join("\n");

test("reads iOS simulators with their runtime, state and last use", () => {
  const devices = parseSimulators(simctl({
    "com.apple.CoreSimulator.SimRuntime.iOS-26-3": [
      sim({ state: "Booted", lastUsedAt: "2026-11-21T03:18:24Z" }),
      sim({ udid: UDID_C, name: "iPhone 17 Pro Max" }),
    ],
  }));
  assert.deepEqual(devices, [
    { key: `ios:${UDID_A}`, kind: "ios", id: UDID_A, name: "iPhone 17", running: true, runtime: "iOS 26.3", version: [26, 3], lastUsedAt: Date.parse("2026-11-21T03:18:24Z") },
    { key: `ios:${UDID_C}`, kind: "ios", id: UDID_C, name: "iPhone 17 Pro Max", running: false, runtime: "iOS 26.3", version: [26, 3], lastUsedAt: 0 },
  ]);
});

test("leaves out simulators it cannot use: other platforms, unavailable ones, odd ids", () => {
  const devices = parseSimulators(simctl({
    "com.apple.CoreSimulator.SimRuntime.watchOS-11-0": [sim({ name: "Watch" })],
    "com.apple.CoreSimulator.SimRuntime.iOS-18-0": [
      sim({ isAvailable: false }),
      sim({ udid: "not-a-udid" }),
      sim({ udid: `${UDID_B}; rm -rf ~` }),
      sim({ udid: UDID_B, name: 7 }),
      "junk",
      null,
    ],
    "com.apple.CoreSimulator.SimRuntime.iOS-18-3": "junk",
  }));
  assert.deepEqual(devices.map((device) => [device.id, device.name]), [[UDID_B, "Simulator"]]);
});

test("reads nothing from simctl output that is not the expected JSON", () => {
  for (const text of ["", "xcrun: error: unable to find utility", "[]", "{}", '{"devices":[]}', '{"devices":null}', null, undefined]) {
    assert.deepEqual(parseSimulators(text), []);
  }
});

test("reads the emulator table, names with spaces and ids with dots included", () => {
  assert.deepEqual(parseEmulators(EMULATOR_TABLE), [
    { key: "android:Pixel_Tablet_E2E_35", kind: "android", id: "Pixel_Tablet_E2E_35", name: "Pixel Tablet E2E 35", running: false, serial: null },
    { key: "android:Small_Phone_36", kind: "android", id: "Small_Phone_36", name: "Small Phone 36", running: true, serial: "emulator-5554" },
    { key: "android:Pixel_Tablet_E2E_36.1", kind: "android", id: "Pixel_Tablet_E2E_36.1", name: "Pixel Tablet E2E 36.1", running: false, serial: null },
  ]);
});

test("drops emulator rows it cannot trust and survives unexpected output", () => {
  const table = [
    "AVD ID      AVD Name      API Level      Status      Serial",
    "--version   Evil          android-35     Offline",
    "Ok_1        Fine          android-35     Online      emulator-5554; reboot",
    "Ok_2        Fine          android-35     Online",
    "Lonely",
  ].join("\n");
  assert.deepEqual(parseEmulators(table).map((device) => [device.id, device.running, device.serial]), [["Ok_1", false, null], ["Ok_2", false, null]]);
  for (const text of ["", "command not found: android", "Error: SDK not found\n  at x", null, undefined]) {
    assert.deepEqual(parseEmulators(text), []);
  }
});

const ios = (id, over = {}) => ({ key: `ios:${id}`, kind: "ios", id, name: id.slice(0, 4), running: false, runtime: "iOS 26.3", version: [26, 3], lastUsedAt: 0, ...over });
const android = (id, over = {}) => ({ key: `android:${id}`, kind: "android", id, name: id, running: false, serial: null, ...over });

test("groups Android first, then iOS runtimes newest first", () => {
  const groups = groupDevices(
    [android("B"), android("A", { running: true, serial: "emulator-5554" })],
    [
      ios(UDID_A, { runtime: "iOS 18.3", version: [18, 3] }),
      ios(UDID_B),
      ios(UDID_C, { runtime: "iOS 18.0", version: [18, 0] }),
    ],
  );
  assert.deepEqual(groups.map((group) => [group.key, group.title, group.devices.map((device) => device.id)]), [
    ["android", "Android", ["A", "B"]],
    ["iOS 26.3", "iOS 26.3", [UDID_B]],
    ["iOS 18.3", "iOS 18.3", [UDID_A]],
    ["iOS 18.0", "iOS 18.0", [UDID_C]],
  ]);
});

test("orders a group by running, then last use, then name without regard to case, then id", () => {
  const [group] = groupDevices([], [
    ios(UDID_A, { name: "b", lastUsedAt: 5 }),
    ios(UDID_B, { name: "a" }),
    ios(UDID_C, { name: "c", running: true }),
    ios("AAAAAAAA-0000-0000-0000-000000000000", { name: "A" }),
  ]);
  assert.deepEqual(group.devices.map((device) => device.name), ["c", "b", "a", "A"]);
});

test("opens Android, the newest runtime and groups with a running device unless folded by hand", () => {
  const groups = groupDevices([android("A")], [
    ios(UDID_A),
    ios(UDID_B, { runtime: "iOS 18.3", version: [18, 3], running: true }),
    ios(UDID_C, { runtime: "iOS 18.0", version: [18, 0] }),
  ]);
  assert.deepEqual(groups.map((group) => isOpen(group, new Map())), [true, true, true, false]);
  assert.deepEqual(groups.map((group) => isOpen(group, new Map([["android", false], ["iOS 18.0", true]]))), [false, true, true, true]);
});

test("leaves out empty sections", () => {
  assert.deepEqual(groupDevices([], []), []);
  assert.deepEqual(groupDevices([], [ios(UDID_A)]).map((group) => group.key), ["iOS 26.3"]);
});

test("lists rows for drawing: every group, and the devices of the open ones", () => {
  const groups = groupDevices([android("A")], [ios(UDID_A), ios(UDID_C, { runtime: "iOS 18.0", version: [18, 0] })]);
  assert.deepEqual(rowsOf(groups, new Map()).map((row) => (row.device ? row.device.id : `# ${row.group.key} ${row.open}`)), [
    "# android true", "A", "# iOS 26.3 true", UDID_A, "# iOS 18.0 false",
  ]);
});

test("builds boot and stop commands from validated ids only", () => {
  assert.deepEqual(bootCommand(ios(UDID_A)), { command: "boot-ios", params: { udid: UDID_A }, timeout: 120_000 });
  assert.deepEqual(stopCommand(ios(UDID_A)), { command: "stop-ios", params: { udid: UDID_A }, timeout: 60_000 });
  assert.deepEqual(bootCommand(android("Small_Phone_36")), { command: "boot-android", params: { avd: "Small_Phone_36" }, timeout: 120_000 });
  assert.deepEqual(stopCommand(android("Small_Phone_36")), { command: "stop-android", params: { avd: "Small_Phone_36" }, timeout: 60_000 });
  for (const device of [ios("x"), android("--headless"), android("a b"), { kind: "tv", id: UDID_A }, null]) {
    assert.equal(bootCommand(device), null);
    assert.equal(stopCommand(device), null);
  }
});

test("makes any device name safe to show on one line", () => {
  assert.equal(displayName("iPhone 17"), "iPhone 17");
  assert.equal(displayName("a\nb\tc\u0007d\u001b[31m"), "a b c d [31m");
  assert.equal(displayName("x".repeat(200)).length, 80);
  assert.equal(displayName(""), "Unnamed");
  assert.equal(displayName(undefined), "Unnamed");
});


test("names the viewer command of the device's kind, or nothing when a value is off", () => {
  assert.deepEqual(viewerCommand(ios(UDID_A, { name: "x\n--evil" }), "/dev/ttys014"), { command: "viewer-ios", params: { device: UDID_A, tty: "/dev/ttys014" } });
  assert.deepEqual(viewerCommand(android("A", { running: true, serial: "emulator-5554" }), "/dev/ttys014"), { command: "viewer-android", params: { device: "emulator-5554", tty: "/dev/ttys014" } });
  assert.equal(viewerCommand(android("A"), "/dev/ttys014"), null);
  assert.equal(viewerCommand(ios(UDID_A), "/dev/ttys014; true"), null);
  assert.equal(viewerCommand(ios(UDID_A), "/tmp/x"), null);
  assert.equal(viewerCommand(ios("nope"), "/dev/ttys014"), null);
});

test("reads stored folds, dropping broken entries", () => {
  assert.deepEqual(readFolds([["android", false], ["x"], [1, true], "junk"]), new Map([["android", false]]));
  assert.deepEqual(readFolds(null), new Map());
});

const ended = (over = {}) => ({ id: "x", code: 0, stdout: "", stderr: "", truncated: false, error: null, ...over });

test("tells a failure from what a program reported, and a stop by the lens from neither", () => {
  assert.equal(failureOf(ended()), null);
  assert.equal(failureOf(ended({ error: "stopped", code: null })), null);
  assert.equal(failureOf(ended({ error: "not-found", code: null })), "the tool is not installed");
  assert.equal(failureOf(ended({ code: 149, stderr: "Booting\nUnable to boot device in current state: Booted\n" })), "Unable to boot device in current state: Booted");
  assert.equal(failureOf(ended({ code: 2 })), "exited with 2");
});

const BOOTED = simctl({ "com.apple.CoreSimulator.SimRuntime.iOS-26-3": [sim({ state: "Booted" })] });
const SHUTDOWN = simctl({ "com.apple.CoreSimulator.SimRuntime.iOS-26-3": [sim()] });
const ROW_A = `row:ios:${UDID_A}`;
const ACT_A = `act:ios:${UDID_A}`;

const open = async (data = {}) => {
  const opened = await load(MAIN, { place: "side", data });
  opened.start();
  opened.event("shown", {});
  return opened;
};
const execs = (calls) => calls.filter(([name]) => name === "exec").map(([, run]) => run);
const commands = (calls) => execs(calls).map((run) => run.command);
const cells = (tree, id) => find(tree, id).children[0].children;
const noticeOf = (tree) => tree.children[0].children[0].text;

function listedWith(event, ios) {
  event("exec", ended({ command: "list-ios", stdout: ios }));
  return event("exec", ended({ command: "list-android", stdout: EMULATOR_TABLE }));
}

test("reads the devices the first time it is shown", async () => {
  const { calls, start, event } = await load(MAIN, { place: "side" });
  start();
  assert.deepEqual(calls, []);
  event("shown", {});
  assert.deepEqual(commands(calls), ["list-ios", "list-android"]);
  const listed = listedWith(event, BOOTED);
  assert.equal(cells(listed, ROW_A)[1].color, "status.inProgress");
  event("hidden", {});
  event("shown", {});
  assert.equal(commands(calls).filter((command) => command.startsWith("list-")).length, 2);
});

test("shows a running device's screen in a terminal and hands its tty to the viewer", async () => {
  const { calls, logs, event } = await open();
  listedWith(event, BOOTED);
  const screen = event("click", { id: ROW_A });
  assert.deepEqual(screen.body, { type: "terminal", id: "screen" });
  assert.equal(screen.showTitle, false, "the back button starts the title row in place of the lens's name");
  assert.equal(screen.header[0].id, "back");
  event("terminal", { id: "screen", tty: "/dev/ttys021" });
  assert.deepEqual(calls.at(-1), ["exec", { id: "viewer", command: "viewer-ios", timeout: 0, params: { device: UDID_A, tty: "/dev/ttys021" }, input: true }]);
  for (const id of ["home", "lock", "rotate"]) event("click", { id });
  assert.deepEqual(calls.slice(-3), [["exec.write", { id: "viewer", text: "h" }], ["exec.write", { id: "viewer", text: "l" }], ["exec.write", { id: "viewer", text: "r" }]]);
  assert.deepEqual(logs, []);
});

test("a click on a device that is not running, or is being booted, opens nothing", async () => {
  const { calls, logs, event } = await open();
  listedWith(event, SHUTDOWN);
  const before = calls.length;
  assert.equal(event("click", { id: ROW_A }).type, "column");
  assert.equal(calls.length, before);
  event("click", { id: ACT_A });
  assert.equal(event("click", { id: ROW_A }).type, "column");
  assert.deepEqual(logs, []);
});

test("going back stops the viewer and shuts the device down", async () => {
  const { calls, logs, event } = await open();
  listedWith(event, BOOTED);
  event("click", { id: ROW_A });
  event("terminal", { id: "screen", tty: "/dev/ttys021" });
  const list = event("click", { id: "back" });
  assert.deepEqual(calls.filter(([name]) => name === "exec.stop"), [["exec.stop", "viewer"]]);
  assert.deepEqual([execs(calls).at(-1).command, execs(calls).at(-1).params], ["stop-ios", { udid: UDID_A }]);
  assert.equal(list.type, "column");
  assert.equal(cells(list, ROW_A)[3].children[0].text, "Stopping");
  const stopped = event("exec", ended({ id: "viewer", command: "viewer-ios", error: "stopped", code: null }));
  assert.equal(noticeOf(stopped), "");
  assert.deepEqual(logs, []);
});

test("closing the panel over a screen shuts the device down too", async () => {
  const { calls, event } = await open();
  listedWith(event, BOOTED);
  event("click", { id: ROW_A });
  event("hidden", {});
  assert.deepEqual(calls.filter(([name]) => name === "exec.stop"), [["exec.stop", "viewer"]]);
  assert.deepEqual([execs(calls).at(-1).command, execs(calls).at(-1).params], ["stop-ios", { udid: UDID_A }]);
});

test("a viewer that ends by itself leaves the screen and says so, without shutting anything down", async () => {
  const { calls, event } = await open();
  listedWith(event, BOOTED);
  event("click", { id: ROW_A });
  event("terminal", { id: "screen", tty: "/dev/ttys021" });
  const before = calls.length;
  const list = event("exec", ended({ id: "viewer", command: "viewer-ios", code: 1, stderr: "could not start: no device\n" }));
  assert.equal(list.type, "column");
  assert.equal(noticeOf(list), "The screen of iPhone 17 closed: could not start: no device");
  assert.equal(commands(calls.slice(before)).includes("stop-ios"), false);
});

test("boots a device and then opens its screen", async () => {
  const { calls, logs, event } = await open();
  listedWith(event, SHUTDOWN);
  const booting = event("click", { id: ACT_A });
  assert.deepEqual([execs(calls).at(-1).command, execs(calls).at(-1).params], ["boot-ios", { udid: UDID_A }]);
  assert.equal(cells(booting, ROW_A)[3].children[0].text, "Booting");
  event("exec", ended({ command: "boot-ios", params: { udid: UDID_A } }));
  const screen = listedWith(event, BOOTED);
  assert.deepEqual(screen.body, { type: "terminal", id: "screen" });
  assert.equal(screen.header[1].text, "iPhone 17");
  assert.deepEqual(logs, []);
});

test("a boot that fails says why next to the device and opens nothing", async () => {
  const { event } = await open();
  listedWith(event, SHUTDOWN);
  event("click", { id: ACT_A });
  event("exec", ended({ command: "boot-ios", params: { udid: UDID_A }, error: "timeout", code: null }));
  const list = listedWith(event, SHUTDOWN);
  assert.equal(list.type, "column");
  assert.equal(cells(list, ROW_A)[2].children[1].text, "timeout");
});

test("folding a group is kept for the next load", async () => {
  const { data, logs, event } = await open();
  const listed = listedWith(event, BOOTED);
  assert.notEqual(find(listed, "row:android:Small_Phone_36"), null);
  const folded = event("click", { id: "fold:android" });
  assert.equal(find(folded, "row:android:Small_Phone_36"), null);
  assert.deepEqual(JSON.parse(data["folds.json"]), [["android", false]]);
  assert.deepEqual(logs, []);
  const again = await open({ ...data });
  assert.equal(find(listedWith(again.event, BOOTED), "row:android:Small_Phone_36"), null);
});

test("stops the adb server the Android CLI started, unless an Android screen is shown", async () => {
  const { calls, event } = await open();
  listedWith(event, BOOTED);
  const stops = () => commands(calls).filter((command) => command === "adb-stop").length;
  assert.equal(stops(), 1);
  event("click", { id: "act:android:Small_Phone_36" });
  event("exec", ended({ command: "stop-android", params: { avd: "Small_Phone_36" } }));
  assert.equal(stops(), 2);
  listedWith(event, BOOTED);
  // The screen has no reload button, so the list is read again over it by the end of a stop asked for before it opened.
  event("click", { id: ACT_A });
  const screen = event("click", { id: "row:android:Small_Phone_36" });
  const before = stops();
  event("exec", ended({ command: "stop-ios", params: { udid: UDID_A } }));
  assert.deepEqual(commands(calls).slice(-2), ["list-ios", "list-android"]);
  assert.deepEqual(listedWith(event, BOOTED), screen);
  assert.equal(screen.header[1].text, "Small Phone 36");
  assert.equal(stops(), before);
});

test("a new state alone is not drawn again, since the panel shows nothing of it", async () => {
  const { render, event } = await open();
  const listed = listedWith(event, BOOTED);
  assert.equal(render({ workspaces: [{ id: 1, name: "nikol", active: true, tabs: [] }] }), listed);
  const screen = event("click", { id: ROW_A });
  assert.equal(render({ workspaces: [] }), screen);
});
