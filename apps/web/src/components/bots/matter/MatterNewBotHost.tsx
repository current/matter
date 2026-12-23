import { lazy, Suspense } from "react";

import { useMatterNewBotOpen } from "./matterNewBotStore";

const LazyMatterNewBotHost = lazy(() =>
  import("./MatterNewBotDialog").then((module) => ({ default: module.MatterNewBotHost })),
);

/** Mounted once in the chat layout; loads the New bot dialog chunk only when opened. */
export function MatterNewBotHost() {
  const isOpen = useMatterNewBotOpen();
  if (!isOpen) return null;
  return (
    <Suspense fallback={null}>
      <LazyMatterNewBotHost />
    </Suspense>
  );
}
