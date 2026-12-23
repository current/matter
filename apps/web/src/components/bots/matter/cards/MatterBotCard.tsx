import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import { lazy, Suspense } from "react";

import { matterBotCardOfItem } from "./matterBotCardEntry";
import { useBotCardHost } from "./useBotCardHost";

export { useBotCardHost };

const LazyMatterBotCardRow = lazy(() =>
  import("./MatterBotCardContent").then((module) => ({ default: module.MatterBotCardRow })),
);

/** A card tool's row in the timeline, drawn as its card. */
export function MatterBotCardRow({ item }: { readonly item: OrchestrationV2TurnItem }) {
  const ref = matterBotCardOfItem(item);
  if (!ref) return null;
  return (
    <Suspense
      fallback={
        <div
          role="region"
          aria-busy="true"
          data-matter-bot-card=""
          data-kind={ref.kind}
          className="my-1 min-h-24 rounded-xl border border-border/60 bg-card/40"
        />
      }
    >
      <LazyMatterBotCardRow item={item} />
    </Suspense>
  );
}
