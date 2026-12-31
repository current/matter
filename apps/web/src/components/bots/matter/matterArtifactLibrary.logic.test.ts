import { botPinKey, withBotPin } from "@t3tools/client-runtime/matter/bot-pins";
import type { MatterBotArtifact } from "@t3tools/contracts/matterBotArtifacts";
import { expect, it } from "vite-plus/test";

import { artifactLibraryRows, type ArtifactOrder } from "./matterArtifactLibrary.logic";

const today = new Date(2026, 2, 9).getTime();
const at = (day: number) => new Date(2026, 2, day, 12).toISOString();
const guide: MatterBotArtifact = {
  id: "guide",
  botId: "scout",
  title: "Private plan 10",
  kind: "doc",
  version: 3,
  createdAt: at(1),
  updatedAt: at(9),
};
const notes = {
  ...guide,
  id: "notes",
  title: "Private plan 2",
  updatedAt: at(8),
  createdAt: at(8),
};
const app = { ...guide, id: "app", title: "Calculator", updatedAt: at(3), createdAt: at(3) };

it("isolates artifact pins from Crew and other owners, even through a rename and revision", () => {
  const crew = [botPinKey("mac", "scout")];
  const pin = artifactLibraryRows([guide], "mac", crew, "updated", "en", today)[0]!;
  expect(pin.pinned).toBe(false);
  expect(pin.key).toBe('artifact:["mac","scout","guide"]');
  const pins = withBotPin(crew, pin.key, true);
  const revised = { ...guide, title: "Renamed", version: 4 };
  const pinned = (host: string, item: MatterBotArtifact) =>
    artifactLibraryRows([item], host, pins, "updated", "en", today)[0]?.pinned;
  expect(pinned("mac", revised)).toBe(true);
  expect(pinned("other", revised)).toBe(false);
  expect(pinned("mac", { ...revised, botId: "other" })).toBe(false);
  expect(pinned("mac", notes)).toBe(false);
  expect(withBotPin(pins, pin.key, false)).toEqual(crew);
});

it("keeps the selected order within pins and dates only the remaining matches", () => {
  const items = [guide, notes, app];
  const pins = artifactLibraryRows([guide, notes], "mac", [], "updated", "en", today).map(
    (row) => row.key,
  );
  const order = (sort: ArtifactOrder, matches = items) =>
    artifactLibraryRows(matches, "mac", pins, sort, "en", today).map(({ item, section }) => [
      item.id,
      section,
    ]);
  expect(order("updated")).toEqual([
    ["guide", "pinned"],
    ["notes", "pinned"],
    ["app", "week"],
  ]);
  expect(order("title")).toEqual([
    ["notes", "pinned"],
    ["guide", "pinned"],
    ["app", "other"],
  ]);
  expect(order("created", [guide, notes])).toEqual([
    ["notes", "pinned"],
    ["guide", "pinned"],
  ]);
  expect(order("updated", [app])).toEqual([["app", "week"]]);
  expect(
    artifactLibraryRows(items, "mac", [], "created", "en", today).map((row) => row.section),
  ).toEqual(["yesterday", "week", "earlier"]);
});
