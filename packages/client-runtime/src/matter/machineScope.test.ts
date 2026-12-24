import { EnvironmentId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { pickSettingsMachine } from "./machineScope.ts";

const [a, b, offline] = ["a", "b", "offline"].map((id) => EnvironmentId.make(id)) as [
  EnvironmentId,
  EnvironmentId,
  EnvironmentId,
];
const machines = (...ids: EnvironmentId[]) => ids.map((environmentId) => ({ environmentId }));

it.each([
  { name: "picks just the machine tapped under All", from: null, tap: a, to: [a] },
  { name: "adds a second machine", from: [a], tap: b, to: [a, b] },
  { name: "removes one of several", from: [a, b], tap: a, to: [b] },
  { name: "keeps the last machine rather than going back to All", from: [a], tap: a, to: [a] },
  { name: "keeps the last one that is online", from: [a, offline], tap: a, to: [a, offline] },
  { name: "keeps an offline machine's place", from: [a, b, offline], tap: a, to: [b, offline] },
  { name: "is All again once every machine is picked", from: [a, offline], tap: b, to: null },
  { name: "ignores a machine that has just gone", from: [a], tap: offline, to: [a] },
])("$name", ({ from, tap, to }) => {
  const next = pickSettingsMachine(
    from && new Set(from),
    machines(a, b),
    tap,
    machines(a, b, offline),
  );
  expect(next).toEqual(to && new Set(to));
});
