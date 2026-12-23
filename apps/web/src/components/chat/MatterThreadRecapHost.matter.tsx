import { lazy, Suspense } from "react";

import { useMatterThreadRecapOpen } from "./matterThreadRecapStore";

const LazyMatterThreadRecapHost = lazy(() =>
  import("./MatterThreadRecap.matter").then((module) => ({
    default: module.MatterThreadRecapHost,
  })),
);

/** Mounted once beside the chat routes; loads the recap dialog chunk only when opened. */
export function MatterThreadRecapHost() {
  const { ref } = useMatterThreadRecapOpen();
  if (ref === null) return null;
  return (
    <Suspense fallback={null}>
      <LazyMatterThreadRecapHost />
    </Suspense>
  );
}
