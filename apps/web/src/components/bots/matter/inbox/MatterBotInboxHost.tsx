import { lazy, Suspense } from "react";

import { useMatterBotHostIds } from "../matterBotHosts";
import { useMatterBotQuickChatOpenKey } from "./matterBotQuickChatStore";

const LazyBotInboxActiveHost = lazy(() => import("./MatterBotInboxActiveHost"));
const LazyMatterBotQuickChat = lazy(() =>
  import("./MatterBotQuickChat").then((module) => ({ default: module.MatterBotQuickChat })),
);

/** Holds each bot computer's inbox live, notifies by each bot's setting, and hosts quick chat. */
export function MatterBotInboxHost() {
  const ids = useMatterBotHostIds();
  const quickChatOpenKey = useMatterBotQuickChatOpenKey();
  if (ids.length === 0) return null;
  return (
    <>
      <Suspense fallback={null}>
        <LazyBotInboxActiveHost ids={ids} />
      </Suspense>
      {quickChatOpenKey !== null ? (
        <Suspense fallback={null}>
          <LazyMatterBotQuickChat />
        </Suspense>
      ) : null}
    </>
  );
}
