import { botPinKey, withBotPin } from "@t3tools/client-runtime/matter/bot-pins";
import { expect, it } from "vite-plus/test";

import { artifactLibrarySections } from "./artifactLibrary";

it("pins only the current bot’s matching artifacts and restores local date groups on unpin", () => {
  const today = new Date(2026, 2, 9).getTime();
  const item = (id: string, day: number) => ({
    id,
    botId: "scout",
    title: "Private plan",
    kind: "doc" as const,
    version: 1,
    createdAt: new Date(2026, 1, 1).toISOString(),
    updatedAt: new Date(2026, 2, day, 12).toISOString(),
  });
  const items = [item("a", 9), item("b", 8), item("c", 2), item("d", 1)];
  const crew = [botPinKey("mac", "scout")];
  const key = artifactLibrarySections([item("c", 2)], "mac", crew, today)[0]![1][0]!.key;
  expect(key).toBe('artifact:["mac","scout","c"]');
  const pins = withBotPin(crew, key, true);
  const groups = (host: string, saved: readonly string[], visible = items) =>
    artifactLibrarySections(visible, host, saved, today).map(([section]) => section);
  const original = ["today", "yesterday", "week", "earlier"];
  expect(groups("mac", pins)).toEqual(["pinned", "today", "yesterday", "earlier"]);
  expect(groups("other", pins)).toEqual(original);
  expect(
    groups(
      "mac",
      pins,
      items.map((row) => ({ ...row, botId: "other" })),
    ),
  ).toEqual(original);
  expect(groups("mac", pins, items.slice(0, 2))).toEqual(["today", "yesterday"]);
  expect(groups("mac", withBotPin(pins, key, false))).toEqual(original);
});
