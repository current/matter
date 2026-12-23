import { lazy, Suspense } from "react";

import { useMatterNewRoomOpen } from "./matterNewRoomStore";

const LazyMatterNewRoomHost = lazy(() =>
  import("./MatterBotRoomSettings").then((module) => ({ default: module.MatterNewRoomHost })),
);

/** Mounted once in the chat layout; loads the New room dialog chunk only when opened. */
export function MatterNewRoomHost() {
  const initialHost = useMatterNewRoomOpen();
  if (initialHost === null) return null;
  return (
    <Suspense fallback={null}>
      <LazyMatterNewRoomHost />
    </Suspense>
  );
}
