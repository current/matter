import { useAtomValue } from "@effect/atom-react";
import { deriveLiveActivityPhrase } from "@t3tools/client-runtime/matter/live-activity-summary";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useMessages } from "gt-react";

import { environmentThreadDetails } from "../state/threads";

const inactive = Atom.make(null);

/** Quiet projections omit live reasoning. Select just the phrase so tokens don't redraw the row. */
export function useMatterLiveActivity(ref: ScopedThreadRef | null, title?: string) {
  const m = useMessages();
  return useAtomValue(ref ? environmentThreadDetails.threadAtom(ref) : inactive, (thread) =>
    thread
      ? deriveLiveActivityPhrase(thread.projection, title ?? thread.projection.thread.title, m)
      : null,
  );
}
