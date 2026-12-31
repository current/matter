import { pinnedBotsFirst } from "@t3tools/client-runtime/matter/bot-pins";
import type { MatterBotArtifact } from "@t3tools/contracts/matterBotArtifacts";

export type ArtifactOrder = "updated" | "created" | "title";

export function artifactLibraryRows(
  matches: readonly MatterBotArtifact[],
  hostId: string | null,
  pins: readonly string[],
  order: ArtifactOrder,
  locale: string | undefined,
  today: number,
) {
  // The panel already supplies last-edited order, including for ties in the other sorts.
  let ranked = matches;
  if (order === "title") {
    const collator = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
    ranked = matches.toSorted((a, b) => collator.compare(a.title, b.title));
  } else if (order === "created") {
    ranked = matches.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  const rows = pinnedBotsFirst(
    ranked.map((item) => ({
      item,
      key: `artifact:${JSON.stringify([hostId, item.botId, item.id])}`,
    })),
    pins,
  );
  const day = new Date(today);
  const yesterday = new Date(today).setDate(day.getDate() - 1);
  const week = new Date(today).setDate(day.getDate() - 7);
  return rows.map(({ item, key, pinned }) => {
    const at = Date.parse(order === "created" ? item.createdAt : item.updatedAt);
    const section = pinned
      ? "pinned"
      : order === "title"
        ? "other"
        : at >= today
          ? "today"
          : at >= yesterday
            ? "yesterday"
            : at >= week
              ? "week"
              : "earlier";
    return { item, key, pinned, section } as const;
  });
}
