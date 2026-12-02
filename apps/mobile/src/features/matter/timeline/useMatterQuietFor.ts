import { useAtomValue } from "@effect/atom-react";
import { compactAge } from "@t3tools/client-runtime/matter/timeline-feed";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { quietRunSince } from "@t3tools/client-runtime/state/thread-execution";

import { useNowMinuteMs } from "../../../lib/clock";
import { serverEnvironment } from "../../../state/server";

/**
 * How long a working row's agent has sent nothing, once the server flags the run as quiet; null
 * otherwise. Only a quiet row subscribes to the minute clock.
 */
export function useMatterQuietFor(thread: EnvironmentThreadShell, running: boolean): string | null {
  const since = useAtomValue(serverEnvironment.configValueAtom(thread.environmentId), (config) =>
    running ? quietRunSince(config, thread) : null,
  );
  const nowMs = useNowMinuteMs(since !== null);
  return since === null ? null : compactAge(since, nowMs);
}
