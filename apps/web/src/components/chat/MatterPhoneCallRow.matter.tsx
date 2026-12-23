import type { PhoneCall, ThreadId } from "@t3tools/contracts";
import { lazy, Suspense, useState } from "react";

import { useMatterApiConfig } from "../../addons/matterApi";
import { isPhoneCallOnLine, usePhoneCallSync, usePhoneCalls } from "../../addons/phoneApi";
import { useIsAddonEnabled } from "../../addons/useAddonRegistry";
import { usePhoneCallStatusText } from "./matterPhoneStatusText.matter";

export { usePhoneCallStatusText };

const LazyThreadPhoneCallPresence = lazy(() => import("./MatterPhoneCallPanel.matter"));

/** This thread's call that is still on the line (or with the user after Take over). */
function useLivePhoneCall(threadId: ThreadId | null): PhoneCall | null {
  const enabled = useIsAddonEnabled("matter-phone");
  usePhoneCallSync(useMatterApiConfig(), enabled);
  const calls = usePhoneCalls();
  if (!enabled || threadId === null) return null;
  let live: PhoneCall | null = null;
  for (const call of calls.values()) {
    if (call.threadId !== threadId) continue;
    if (!isPhoneCallOnLine(call)) continue;
    if (live === null || call.createdAt > live.createdAt) live = call;
  }
  return live;
}

/** The shelf's call row for a thread; nothing while the add-on is off or no call is live. */
export function MatterThreadPhoneCall({ threadId }: { readonly threadId: ThreadId }) {
  const call = useLivePhoneCall(threadId);
  const [seenThreadId, setSeenThreadId] = useState<ThreadId | null>(null);
  if (call !== null && seenThreadId !== threadId) setSeenThreadId(threadId);
  if (call === null && seenThreadId !== threadId) return null;
  return (
    <Suspense fallback={null}>
      <LazyThreadPhoneCallPresence key={threadId} call={call} />
    </Suspense>
  );
}
