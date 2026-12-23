import { lazy, Suspense } from "react";

import { useIsAddonEnabled } from "../../../addons/useAddonRegistry";

const LazyMatterAsideFoot = lazy(() =>
  import("./MatterAsideCrew").then((module) => ({ default: module.MatterAsideFoot })),
);

/** Aside as the Timeline list's last row, loaded only while the Aside add-on is on. */
export function MatterAsideFoot({ needsOnly, nowMs }: { needsOnly: boolean; nowMs: number }) {
  const enabled = useIsAddonEnabled("aside");
  if (!enabled) return null;
  return (
    <Suspense fallback={null}>
      <LazyMatterAsideFoot needsOnly={needsOnly} nowMs={nowMs} />
    </Suspense>
  );
}
