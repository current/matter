import { useAtomValue } from "@effect/atom-react";
import {
  deriveLiveActivitySummary,
  resolveLiveActivityPhrase,
  type LiveActivityQuality,
  type LiveActivitySummary,
} from "@t3tools/client-runtime/matter/live-activity-summary";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import { useMessages } from "gt-react";

import { matterApiConfigFor } from "../addons/matterApi";
import { useMatterLiveStatusEntry } from "../state/matterLiveStatusStore";
import { serverEnvironment } from "../state/server";
import { usePreparedConnection } from "../state/session";
import { environmentThreadDetails } from "../state/threads";

const inactiveThread = Atom.make(null);
const inactiveSettings = Atom.make(null);
const FIELD_SEPARATOR = "\u0000";

function packTier1(
  runId: string | undefined,
  quality: LiveActivityQuality | null,
  phrase: string | null,
) {
  return `${runId ?? ""}${FIELD_SEPARATOR}${quality ?? ""}${FIELD_SEPARATOR}${phrase ?? ""}`;
}

/**
 * Quiet projections omit live reasoning. Select a primitive key so streamed tokens don't redraw
 * the row unless the derived Tier 1 summary or run changes. Tier 1 intent always beats Tier 2.
 */
export function useMatterLiveActivity(ref: ScopedThreadRef | null, title?: string) {
  const m = useMessages();
  const packed = useAtomValue(
    ref ? environmentThreadDetails.threadAtom(ref) : inactiveThread,
    (thread) => {
      if (!thread) return "";
      const latestRun = thread.projection.runs.at(-1);
      const activeRunId =
        latestRun &&
        (!latestRun.status || latestRun.status === "running" || latestRun.status === "waiting")
          ? latestRun.id
          : undefined;
      const summary = deriveLiveActivitySummary(
        thread.projection,
        title ?? thread.projection.thread.title,
        m,
      );
      return packTier1(activeRunId, summary?.quality ?? null, summary?.phrase ?? null);
    },
  );

  const narrationEnabled = useAtomValue(
    ref ? serverEnvironment.settingsValueAtom(ref.environmentId) : inactiveSettings,
    (settings) => settings?.matterLiveStatusNarrationEnabled === true,
  );

  const [runId = "", rawQuality = "", rawPhrase = ""] = packed ? packed.split(FIELD_SEPARATOR) : [];
  const tier1: LiveActivitySummary | null =
    rawPhrase && (rawQuality === "intent" || rawQuality === "tool" || rawQuality === "generic")
      ? { phrase: rawPhrase, quality: rawQuality }
      : null;

  // Only retain the host's live-status SSE stream when narration is enabled and this thread is active.
  const wantTier2 = ref !== null && narrationEnabled && runId.length > 0;
  const prepared = Option.getOrNull(usePreparedConnection(wantTier2 ? ref.environmentId : null));
  const apiConfig = prepared ? matterApiConfigFor(prepared) : null;
  const narrated = useMatterLiveStatusEntry(wantTier2 ? ref : null, wantTier2, apiConfig);
  const matchingNarratedPhrase =
    narrated !== null && narrated.runId === runId ? narrated.phrase : null;

  return resolveLiveActivityPhrase(tier1, matchingNarratedPhrase, title);
}
