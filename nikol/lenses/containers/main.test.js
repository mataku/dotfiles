import assert from "node:assert/strict";
import { test } from "node:test";

import { find, load } from "../nikol-node.js";

const MAIN = new URL("./main.js", import.meta.url);
const { actionOf, clockOf, failureOf, formatPorts, groupContainers, mergeStats, parseContainers, parseStats, rowsOf, stepCursor, summaryOf } = (await load(MAIN)).module;

const line = (fields) => JSON.stringify(fields);
const WEB = { ID: "aaa111", Names: "myapp-web-1", Image: "nginx:1.27", State: "running", Status: "Up 2 hours", Ports: "0.0.0.0:8080->80/tcp, :::8080->80/tcp", Labels: "com.docker.compose.project=myapp,com.docker.compose.service=web" };
const WORKER = { ID: "bbb222", Names: "myapp-worker-1", Image: "myapp-worker", State: "exited", Status: "Exited (0) 3 hours ago", Ports: "", Labels: "com.docker.compose.service=worker,com.docker.compose.project=myapp" };
const REDIS = { ID: "ccc333", Names: "redis", Image: "redis:7", State: "running", Status: "Up 5 days", Ports: "6379/tcp", Labels: "" };

test("parseContainers reads one container per line", () => {
  const containers = parseContainers([line(WEB), line(WORKER), line(REDIS)].join("\n"));
  assert.deepEqual(containers.map((c) => c.id), ["aaa111", "bbb222", "ccc333"]);
  assert.deepEqual(containers[0], { id: "aaa111", name: "myapp-web-1", image: "nginx:1.27", state: "running", active: true, status: "Up 2 hours", ports: "8080→80", project: "myapp" });
});

test("parseContainers finds the compose project wherever the label stands", () => {
  const [, worker, redis] = parseContainers([line(WEB), line(WORKER), line(REDIS)].join("\n"));
  assert.equal(worker.project, "myapp");
  assert.equal(redis.project, null);
});

test("parseContainers skips blank and broken lines and entries without an id", () => {
  const printed = ["", "not json", line({ Names: "no-id" }), line(REDIS), ""].join("\n");
  assert.deepEqual(parseContainers(printed).map((c) => c.name), ["redis"]);
});

test("parseContainers treats paused and restarting containers as active", () => {
  const states = ["running", "paused", "restarting", "exited", "created", "dead"];
  const containers = parseContainers(states.map((State, index) => line({ ...REDIS, ID: `id${index}`, State })).join("\n"));
  assert.deepEqual(containers.map((c) => c.active), [true, true, true, false, false, false]);
});

test("parseContainers replaces control characters in what it shows", () => {
  const [container] = parseContainers(line({ ...REDIS, Names: "re\u001b[31mdis", Status: "Up\n5 days" }));
  assert.equal(container.name, "re [31mdis");
  assert.equal(container.status, "Up 5 days");
});

test("formatPorts shows each published port once", () => {
  assert.equal(formatPorts("0.0.0.0:8080->80/tcp, :::8080->80/tcp"), "8080→80");
  assert.equal(formatPorts("0.0.0.0:8080->80/tcp, [::]:8080->80/tcp, 0.0.0.0:8443->443/tcp"), "8080→80, 8443→443");
});

test("formatPorts keeps exposed ports, udp and ranges", () => {
  assert.equal(formatPorts("5432/tcp"), "5432");
  assert.equal(formatPorts("0.0.0.0:53->53/udp"), "53→53/udp");
  assert.equal(formatPorts("0.0.0.0:8000-8002->8000-8002/tcp"), "8000-8002→8000-8002");
  assert.equal(formatPorts(""), "");
  assert.equal(formatPorts(undefined), "");
});

test("parseStats maps a container id to its cpu and memory", () => {
  const printed = [line({ ID: "aaa111", CPUPerc: "0.30%", MemUsage: "24.5MiB / 7.75GiB" }), line({ ID: "ccc333", CPUPerc: "1.20%", MemUsage: "180MiB / 7.75GiB" }), "broken"].join("\n");
  assert.deepEqual([...parseStats(printed)], [["aaa111", { cpu: "0.30%", memory: "24.5MiB" }], ["ccc333", { cpu: "1.20%", memory: "180MiB" }]]);
});

test("mergeStats matches ids of different lengths and leaves the rest without numbers", () => {
  const containers = parseContainers([line({ ...WEB, ID: "aaa111ffffff0000" }), line(WORKER)].join("\n"));
  const merged = mergeStats(containers, new Map([["aaa111ffffff", { cpu: "0.30%", memory: "24MiB" }]]));
  assert.equal(merged[0].cpu, "0.30%");
  assert.equal(merged[0].memory, "24MiB");
  assert.equal(merged[1].cpu, undefined);
});

test("groupContainers puts compose projects first by name and the rest last", () => {
  const extra = { ...REDIS, ID: "ddd444", Names: "api", Labels: "com.docker.compose.project=alpha" };
  const groups = groupContainers(parseContainers([line(REDIS), line(WEB), line(WORKER), line(extra)].join("\n")));
  assert.deepEqual(groups.map((g) => [g.key, g.title, g.containers.map((c) => c.name)]), [
    ["project:alpha", "alpha", ["api"]],
    ["project:myapp", "myapp", ["myapp-web-1", "myapp-worker-1"]],
    ["standalone", "standalone", ["redis"]],
  ]);
});

test("groupContainers lists active containers before stopped ones, then by name", () => {
  const stopped = { ...REDIS, ID: "eee555", Names: "a-stopped", State: "exited" };
  const other = { ...REDIS, ID: "fff666", Names: "b-running" };
  const [group] = groupContainers(parseContainers([line(stopped), line(REDIS), line(other)].join("\n")));
  assert.deepEqual(group.containers.map((c) => c.name), ["b-running", "redis", "a-stopped"]);
});

test("groupContainers returns nothing for no containers", () => {
  assert.deepEqual(groupContainers([]), []);
});

test("rowsOf lays out a heading before each group's containers", () => {
  const groups = groupContainers(parseContainers([line(WEB), line(REDIS)].join("\n")));
  assert.deepEqual(rowsOf(groups).map((row) => row.group?.key ?? row.container.id), ["project:myapp", "aaa111", "standalone", "ccc333"]);
});

test("stepCursor moves through the ids and wraps", () => {
  const ids = ["a", "b", "c"];
  assert.equal(stepCursor(ids, "a", 1), "b");
  assert.equal(stepCursor(ids, "c", 1), "a");
  assert.equal(stepCursor(ids, "a", -1), "c");
});

test("stepCursor starts at an end when the cursor is not in the list", () => {
  assert.equal(stepCursor(["a", "b"], null, 1), "a");
  assert.equal(stepCursor(["a", "b"], "gone", -1), "b");
  assert.equal(stepCursor([], "a", 1), null);
});

test("summaryOf counts active and stopped containers", () => {
  const containers = parseContainers([line(WEB), line(WORKER), line(REDIS)].join("\n"));
  assert.equal(summaryOf(containers), "2 running · 1 stopped");
  assert.equal(summaryOf([]), "No containers");
});

test("actionOf stops an active container and starts a stopped one", () => {
  const [web, worker] = parseContainers([line(WEB), line(WORKER)].join("\n"));
  assert.deepEqual(actionOf(web), { label: "Stop", busy: "Stopping", command: "stop" });
  assert.deepEqual(actionOf(worker), { label: "Start", busy: "Starting", command: "start" });
});

test("clockOf prints the time of day", () => {
  assert.equal(clockOf(new Date(2026, 10, 22, 9, 5, 7).getTime()), "09:05:07");
});

const ended = (fields) => ({ code: 0, stdout: "", stderr: "", truncated: false, error: null, ...fields });

test("failureOf tells a missing docker and a timeout from other errors", () => {
  assert.equal(failureOf(ended({ code: null, error: "not-found" })), "docker was not found in PATH");
  assert.equal(failureOf(ended({ code: null, error: "timeout" })), "docker did not answer in time");
  assert.equal(failureOf(ended({ code: null, error: "busy" })), "too many docker commands are running");
  assert.equal(failureOf(ended({ code: null, error: "permission denied" })), "permission denied");
});

test("failureOf tells a stopped daemon from another error", () => {
  const down = "failed to connect to the docker API at unix:///var/run/docker.sock; check if the path is correct and if the daemon is running: dial unix /var/run/docker.sock: connect: no such file or directory";
  assert.equal(failureOf(ended({ code: 1, stderr: down })), "Docker is not running");
  assert.equal(failureOf(ended({ code: 1, stderr: "Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?" })), "Docker is not running");
  assert.equal(failureOf(ended({ code: 125, stderr: "permission denied\nmore" })), "permission denied");
  assert.equal(failureOf(ended({ code: 2 })), "docker exited with code 2");
  assert.equal(failureOf(ended({ code: 0 })), null);
});

const open = async () => {
  const lens = await load(MAIN, { place: "popup" });
  lens.start();
  return lens;
};
const ran = (command, timeout, params) => ["exec", params === undefined ? { id: command, command, timeout } : { id: command, command, timeout, params }];
const commands = (calls) => calls.filter(([name]) => name === "exec").map(([, run]) => run.command);
const cells = (tree, id) => find(tree, `row:${id}`).children[0].children;
const selected = (tree) => ["aaa111", "bbb222", "ccc333"].filter((id) => find(tree, `row:${id}`)?.selected);

test("the popup lists containers, measures the running ones, then waits to poll again", async () => {
  const { calls, event } = await open();
  assert.deepEqual(calls, [ran("ps", 15000)]);

  const listed = event("exec", ended({ command: "ps", stdout: [line(WEB), line(WORKER)].join("\n") }));
  assert.deepEqual(selected(listed), ["aaa111"]);
  assert.deepEqual(calls.at(-1), ran("stats", 15000));
  assert.equal(find(listed, "reload").children[0].children[0].type, "spinner");

  const measured = event("exec", ended({ command: "stats", stdout: line({ ID: "aaa111", CPUPerc: "0.30%", MemUsage: "24MiB / 7GiB" }) }));
  assert.equal(cells(measured, "aaa111")[4].text, "0.30%");
  assert.deepEqual(calls.at(-1), ["timer.after", { millis: 30000, id: "poll:1" }]);
  assert.equal(find(measured, "reload").children[0].children[0].type, "icon");
});

test("keys move the cursor and enter starts or stops the container under it", async () => {
  const { calls, event } = await open();
  event("exec", ended({ command: "ps", stdout: [line(WEB), line(WORKER)].join("\n") }));
  assert.deepEqual(selected(event("key", { key: "down" })), ["bbb222"]);
  const starting = event("key", { key: "enter" });
  assert.deepEqual(calls.at(-1), ran("start", 60000, { id: "bbb222" }));
  assert.equal(cells(starting, "bbb222")[3].text, "Starting…");
  assert.equal(find(starting, "act:bbb222"), null);

  const failed = event("exec", ended({ command: "start", params: { id: "bbb222" }, code: 1, stderr: "no such container" }));
  assert.deepEqual(cells(failed, "bbb222")[2], { type: "text", text: "no such container", width: 618, maxLines: 1, color: "status.blocked" });
  assert.equal(find(failed, "act:bbb222").tooltip, "Start");
});

test("a click on a container moves the cursor to it, for enter to start or stop", async () => {
  const { calls, logs, event } = await open();
  event("exec", ended({ command: "ps", stdout: [line(WEB), line(WORKER), line(REDIS)].join("\n") }));
  const before = calls.length;
  const clicked = event("click", { id: "row:ccc333" });
  assert.deepEqual(selected(clicked), ["ccc333"]);
  assert.equal(clicked.children[3].reveal, "row:ccc333");
  assert.equal(calls.length, before);
  event("key", { key: "enter" });
  assert.deepEqual(calls.at(-1), ran("stop", 60000, { id: "ccc333" }));
  assert.deepEqual(logs, []);
});

test("a click on a container's button starts or stops it and leaves the cursor where it is", async () => {
  const { calls, logs, event } = await open();
  event("exec", ended({ command: "ps", stdout: [line(WEB), line(WORKER)].join("\n") }));
  const stopping = event("click", { id: "act:aaa111" });
  assert.deepEqual(calls.at(-1), ran("stop", 60000, { id: "aaa111" }));
  assert.equal(cells(stopping, "aaa111")[3].text, "Stopping…");
  const starting = event("click", { id: "act:bbb222" });
  assert.deepEqual(calls.at(-1), ran("start", 60000, { id: "bbb222" }));
  assert.deepEqual(selected(starting), ["aaa111"]);
  assert.deepEqual(logs, []);
});

test("a reload asked for while reading runs once the read ends", async () => {
  const { calls, logs, event } = await open();
  event("key", { key: "r" });
  event("click", { id: "reload" });
  assert.equal(calls.length, 1);
  event("exec", ended({ command: "ps", stdout: line(WORKER) }));
  assert.deepEqual(commands(calls), ["ps", "ps"]);
  assert.deepEqual(logs, []);
});

test("a timer left from an earlier read does not start another one", async () => {
  const { calls, event } = await open();
  event("exec", ended({ command: "ps", stdout: "" }));
  event("click", { id: "reload" });
  event("exec", ended({ command: "ps", stdout: "" }));
  event("timer", { id: "poll:1" });
  assert.equal(commands(calls).length, 2);
  event("timer", { id: "poll:2" });
  assert.equal(commands(calls).length, 3);
});

test("a missing docker shows instead of the list", async () => {
  const { event } = await open();
  const failed = event("exec", ended({ command: "ps", code: null, error: "not-found" }));
  assert.deepEqual(failed.children[3], { type: "row", children: [{ type: "text", text: "docker was not found in PATH", maxLines: 1, color: "status.blocked" }], paddingX: 16 });
  assert.equal(failed.children.some((part) => part.type === "scroll"), false);
});

test("a new state alone is not drawn again, since the popup shows nothing of it", async () => {
  const { render, event } = await open();
  const listed = event("exec", ended({ command: "ps", stdout: line(WORKER) }));
  assert.equal(render({ workspaces: [{ id: 1, name: "nikol", active: true, tabs: [] }] }), listed);
});
