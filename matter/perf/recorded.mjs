// The scoreboard's numbers from real use, out of the performance recorder's folder:
//   node matter/perf/recorded.mjs <recorder data folder> [--since 2026-12-24T09:00]
// Prints one JSON line. Response times and the untouched window come only from minutes when the
// whole machine used less than four cores: under more they say more about that load than about us.

import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as NodeZlib from "node:zlib";

const { values, positionals } = NodeUtil.parseArgs({
  allowPositionals: true,
  options: { since: { type: "string" } },
});
const [data] = positionals;
if (!data) throw new Error("Name the recorder's data folder.");
const since = values.since === undefined ? 0 : Date.parse(values.since);

function* rows(stream) {
  for (const file of NodeFS.globSync(`raw/*/${stream}-??.ndjson*`, { cwd: data }).toSorted()) {
    const bytes = NodeFS.readFileSync(NodePath.join(data, file));
    const text = file.endsWith(".gz") ? NodeZlib.gunzipSync(bytes) : bytes;
    for (const line of text.toString("utf8").split("\n")) {
      if (line === "") continue;
      try {
        const row = JSON.parse(line);
        if ((row.t ?? row.s) >= since) yield row;
      } catch {
        // The hour still being written can end in half a line.
      }
    }
  }
}

const round = (value, digits = 0) => Math.round(value * 10 ** digits) / 10 ** digits;
const sum = (list) => list.reduce((total, value) => total + value, 0);
const at = (list, part) => {
  const sorted = list.toSorted((a, b) => a - b);
  return sorted.length === 0
    ? null
    : sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))];
};

const minutes = [...rows("minute")];
const hours = minutes.length / 60;
const loadAt = new Map(minutes.map((minute) => [Math.floor(minute.t / 60_000), minute.cpu]));
const quiet = (t) => (loadAt.get(Math.floor(t / 60_000)) ?? Number.POSITIVE_INFINITY) < 400;
const perCore = (role, among = minutes) =>
  round(sum(among.map(({ roles }) => roles[role]?.cpuMs ?? 0)) / among.length / 600, 1);

const sweeps = [];
const git = new Map();
const children = new Map();
for (const span of rows("span")) {
  if (span.src !== "server") continue;
  if (span.n === "StorageCleanup.sweep") sweeps.push(span);
  if (span.n === "runGitCommand") git.set(span.i, span);
  if (span.p) children.set(span.i, span.p);
}
const sweepIds = new Set(sweeps.map((span) => span.i));
const isInSweep = (id) => {
  for (let at = id, depth = 0; at !== undefined && depth < 40; at = children.get(at), depth += 1)
    if (sweepIds.has(at)) return true;
  return false;
};
const sweepMinutes = minutes.filter(({ t }) =>
  sweeps.some(({ s, d }) => t > s && t - 60_000 < s + d),
);

// One bucket per upper bound, as the recorder counts them.
const BOUNDS = [24, 40, 64, 100, 200, 500, 1000];
const keys = BOUNDS.map(() => 0);
const switches = new Map();
const idle = new Set(minutes.map(({ t }) => Math.floor(t / 60_000)));
let requests = 0;
let visibleMs = 0;
for (const page of rows("page")) {
  visibleMs += page.visMs ?? 0;
  if (Object.keys(page.cnt ?? {}).length > 0) idle.delete(Math.floor(page.t / 60_000));
  for (const [count] of Object.values(page.net ?? {})) requests += count;
  if (!quiet(page.t)) continue;
  for (const [index, count] of (page.ev?.keydown?.h ?? []).entries()) keys[index] += count;
  for (const move of page.nav ?? []) switches.set(`${page.id}:${move.t}`, move.first);
}
const keyBound = (part) => {
  let left = sum(keys) * part;
  return BOUNDS[keys.findIndex((count) => (left -= count) <= 0)] ?? null;
};
const untouched = minutes.filter(
  ({ t, onScreen }) => onScreen && quiet(t) && idle.has(Math.floor(t / 60_000)),
);

console.log(
  JSON.stringify({
    hours: round(hours, 1),
    quietShare: round(minutes.filter(({ cpu }) => cpu < 400).length / minutes.length, 2),
    untouchedMinutes: untouched.length,
    untouchedRendererPct: untouched.length === 0 ? null : perCore("renderer", untouched),
    untouchedGpuProcessPct: untouched.length === 0 ? null : perCore("gpu", untouched),
    serverPct: perCore("server"),
    sweepServerPct: sweepMinutes.length === 0 ? null : perCore("server", sweepMinutes),
    gitPerSweep:
      sweeps.length === 0 ? null : round([...git.keys()].filter(isInSweep).length / sweeps.length),
    requestsPerMinute: round(requests / Math.max(1, visibleMs / 60_000)),
    quietSwitchMs: { count: switches.size, p50: at([...switches.values()], 0.5) },
    quietKeyToPaintBelowMs: { count: sum(keys), p50: keyBound(0.5), p95: keyBound(0.95) },
  }),
);
