import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { mSource } from "gt-i18n";
import { expect, it } from "vite-plus/test";

import { matterStoppedLabel } from "./turnSteps.ts";

const agent = { stoppedBy: { threadId: ThreadId.make("lead") } };

it.each([
  ["the owner reads their own stop", {}, undefined, "You stopped after 5s"],
  ["the owner reads an agent's", agent, undefined, "Stopped after 5s"],
  // The provider cut the turn, or a restart did.
  ["the owner reads one nobody asked for", undefined, undefined, "Stopped after 5s"],
  ["a guest reads one nobody asked for", undefined, "Gus", "Stopped after 5s"],
  ["the owner reads a guest's", { stoppedByGuest: "Ivy" }, undefined, "Ivy stopped after 5s"],
  ["a guest reads their own", { stoppedByGuest: "Ivy" }, "Ivy", "You stopped after 5s"],
  ["a guest reads another's", { stoppedByGuest: "Ivy" }, "Gus", "Ivy stopped after 5s"],
  ["a guest reads the owner's", {}, "Gus", "The owner stopped after 5s"],
  ["a guest reads an agent's", agent, "Gus", "Stopped after 5s"],
])("%s", (_, stop, guest, expected) => {
  const reader = guest === undefined ? undefined : { name: guest };
  expect(matterStoppedLabel(stop, "5s", mSource, reader)).toBe(expected);
});
