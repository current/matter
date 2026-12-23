import { lazy, Suspense } from "react";

import { useIsAddonEnabled } from "../../addons/useAddonRegistry";
import { MATTER_DESIGN_ADDON_ID } from "./matterDesignRoutes";

const LazyMatterDesignEventBridge = lazy(() =>
  import("./useCanvasLibrary").then((module) => ({ default: module.MatterDesignEventBridge })),
);

/** Mounted once in the chat layout; loads the Matter Design event bridge only while the add-on is on. */
export function MatterDesignEventBridge() {
  const enabled = useIsAddonEnabled(MATTER_DESIGN_ADDON_ID);
  if (!enabled) return null;
  return (
    <Suspense fallback={null}>
      <LazyMatterDesignEventBridge />
    </Suspense>
  );
}
