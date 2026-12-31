import { useAtomValue } from "@effect/atom-react";
import { deriveLiveActivityPhrase } from "@t3tools/client-runtime/matter/live-activity-summary";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Atom from "effect/reactivity/Atom";
import { useMessages } from "gt-react-native";

import { environmentThreadDetails } from "../../../../../state/threads";

const NO_THREAD_ATOM = Atom.make(null);

/**
 * What a chat's agent does now, in the words the Mac's chat and Timeline use; null while it says
 * nothing yet. It holds the thread open, so only for a chat on screen that is at work.
 */
export function useLivePhrase(ref: ScopedThreadRef | null, title: string): string | null {
  const messages = useMessages();
  return useAtomValue(
    ref === null ? NO_THREAD_ATOM : environmentThreadDetails.threadAtom(ref),
    (thread) =>
      thread === null ? null : deriveLiveActivityPhrase(thread.projection, title, messages),
  );
}
