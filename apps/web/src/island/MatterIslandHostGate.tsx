import { lazy, Suspense } from "react";

import { useVoiceAssistantHostWoken } from "./voiceAssistantWake";

const LazyMatterIslandHost = lazy(() =>
  import("./MatterIslandHost").then((module) => ({ default: module.MatterIslandHost })),
);

/**
 * Mounted once in the chat layout. On desktop it loads asynchronously in its own chunk; on web it
 * stays unloaded until Voice Mode opens.
 */
export function MatterIslandHost() {
  const voiceWoken = useVoiceAssistantHostWoken();
  const hasDesktopIsland = Boolean(window.desktopBridge?.island);
  if (!hasDesktopIsland && !voiceWoken) return null;
  return (
    <Suspense fallback={null}>
      <LazyMatterIslandHost />
    </Suspense>
  );
}
