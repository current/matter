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
  expect(rankVoiceTargets("Matter lead on Studio", [lead, twin]).unique).toBe(false);
  expect(rankVoiceTargets("captain on Mac in App", [lead, twin])).toEqual({
    unique: true,
    candidates: [lead],
  });
});
it("orders token overlap then edit distance without committing fuzzy matches", () => {
  const other = { ...twin, displayName: "Matter leader board" };
  expect(rankVoiceTargets("matter led", [other, lead])).toEqual({
    unique: false,
    candidates: [lead, other],
  });
  expect(rankVoiceTargets("ocean", [other, lead]).candidates).toEqual([]);
});

it.each(["Work on Mac", "Sign in App", "Work on release", "Sign in tomorrow"])(
  "preserves the title %s",
  (displayName) => {
    const target = { ...lead, displayName };
    expect(rankVoiceTargets(displayName, [target, twin])).toEqual({
      unique: true,
      candidates: [target],
    });
    expect(
      rankVoiceTargets(displayName, [{ ...target, displayName: displayName + " today" }])
        .candidates,
    ).toHaveLength(1);
  },
);
