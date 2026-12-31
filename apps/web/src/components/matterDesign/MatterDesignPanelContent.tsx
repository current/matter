import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { lazy, Suspense } from "react";

import type { MatterDesignSurface } from "./matterDesignSurface";

const CanvasDockPane = lazy(() => import("./CanvasDockPane"));

/** The right panel's design tab: the editor loads with the first tab that shows one. */
export function MatterDesignPanelContent({
  threadRef,
  surface,
}: {
  threadRef: ScopedThreadRef;
  surface: MatterDesignSurface;
}) {
  return (
    <Suspense fallback={null}>
      <CanvasDockPane
        key={surface.id}
        hostThreadRef={threadRef}
        environmentId={surface.environmentId as EnvironmentId}
        workId={surface.workId}
        pageId={surface.pageId}
      />
    </Suspense>
  );
}
