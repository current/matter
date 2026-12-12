import { pinnedBotsFirst } from "@t3tools/client-runtime/matter/bot-pins";
import type { MatterBotArtifact } from "@t3tools/contracts";

type Section = "pinned" | "today" | "yesterday" | "week" | "earlier";

export function artifactLibrarySections(
  matches: readonly MatterBotArtifact[],
  hostId: string,
  pins: readonly string[],
  today: number,
) {
  const rows = pinnedBotsFirst(
    matches.map((item) => ({
      item,
      key: `artifact:${JSON.stringify([hostId, item.botId, item.id])}`,
    })),
    pins,
  );
  const day = new Date(today);
  const yesterday = new Date(today).setDate(day.getDate() - 1);
  const week = new Date(today).setDate(day.getDate() - 7);
  const groups = new Map<Section, typeof rows>();
  for (const row of rows) {
    const at = Date.parse(row.item.updatedAt);
    const section = row.pinned
      ? "pinned"
      : at >= today
        ? "today"
        : at >= yesterday
          ? "yesterday"
          : at >= week
            ? "week"
            : "earlier";
    const group = groups.get(section);
    if (group) group.push(row);
    else groups.set(section, [row]);
  }
  return [...groups];
}
