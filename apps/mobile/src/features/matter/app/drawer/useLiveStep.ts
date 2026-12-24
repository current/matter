import { deriveLiveActivityPhrase } from "@t3tools/client-runtime/matter/live-activity-summary";
import type { MatterThreadItem } from "@t3tools/client-runtime/matter/timeline-feed";
import { useMessages } from "gt-react-native";
import { useMemo, useSyncExternalStore } from "react";

import { appAtomRegistry } from "../../../../state/atom-registry";
import { environmentThreadDetails } from "../../../../state/threads";

/**
 * How often a streaming chat's step is read again. A phrase stays up for seconds, so this is never
 * seen, and a long list never pays for every streamed token.
 */
const READ_EVERY_MS = 400;
const KEPT = 100;

/** The last step of each run, so a row scrolled back in, or a page shown again, starts from it. */
const steps = new Map<string, string>();

function keep(key: string, phrase: string) {
  steps.delete(key);
  steps.set(key, phrase);
  if (steps.size > KEPT) steps.delete(steps.keys().next().value!);
}

/**
 * What a working chat does now, from its own thread, as the Mac Timeline says it; null until the
 * run has said something. The thread is held only while the row shows.
 */
export function useLiveStep(
  item: Pick<MatterThreadItem, "key" | "ref" | "title" | "runningSince">,
  shows: boolean,
): string | null {
  const messages = useMessages();
  const { title } = item;
  const { environmentId, threadId } = item.ref;
  const key = `${item.key}\0${item.runningSince ?? ""}`;
  const step = useMemo(() => {
    const read = () => steps.get(key) ?? null;
    const subscribe = (changed: () => void) => {
      if (!shows) return () => {};
      const thread = environmentThreadDetails.threadAtom({ environmentId, threadId });
      let timer: ReturnType<typeof setTimeout> | null = null;
      const take = () => {
        timer = null;
        const loaded = appAtomRegistry.get(thread);
        const phrase =
          loaded === null ? null : deriveLiveActivityPhrase(loaded.projection, title, messages);
        if (phrase === null || phrase === read()) return;
        keep(key, phrase);
        changed();
      };
      const release = appAtomRegistry.subscribe(thread, () => {
        if (timer === null) timer = setTimeout(take, READ_EVERY_MS);
      });
      timer = setTimeout(take, 0);
      return () => {
        release();
        if (timer !== null) clearTimeout(timer);
      };
    };
    return { read, subscribe };
  }, [environmentId, threadId, title, key, shows, messages]);
  return useSyncExternalStore(step.subscribe, step.read);
}
