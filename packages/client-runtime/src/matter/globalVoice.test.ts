import { expect, it } from "vite-plus/test";
import { rankVoiceTargets } from "./globalVoice.ts";

const lead = {
  displayName: "Matter: Lead",
  machine: "Mac",
  hostLabel: "Mac · one",
  environmentId: "one",
  threadId: "lead",
  project: "App",
  aliases: ["captain"],
};
const twin = {
  ...lead,
  environmentId: "two",
  hostLabel: "Mac · two",
  project: "Docs",
  updated: 99,
};
it("keeps exact twins ambiguous even when one is newer", () => {
  expect(rankVoiceTargets("matter  LEAD thread", [lead, twin])).toEqual({
    unique: false,
    candidates: [twin, lead],
  });
  expect(rankVoiceTargets("captain in App on Mac", [lead, twin])).toEqual({
    unique: true,
    candidates: [lead],
  });
  expect(rankVoiceTargets("Matter lead on Mac one", [lead, twin]).candidates).toEqual([lead]);
  expect(rankVoiceTargets("Matter lead on Studio", [lead, twin]).candidates).toEqual([]);
});
it("orders token overlap then edit distance without committing fuzzy matches", () => {
  const other = { ...twin, displayName: "Matter leader board" };
  expect(rankVoiceTargets("matter led", [other, lead])).toEqual({
    unique: false,
    candidates: [lead, other],
  });
  expect(rankVoiceTargets("ocean", [other, lead]).candidates).toEqual([]);
});
