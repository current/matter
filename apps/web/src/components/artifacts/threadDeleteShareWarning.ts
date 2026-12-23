import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import {
  EMPTY_THREAD_SHARE_SUMMARY,
  parseThreadShareSummary,
  threadShareSummaryPath,
  type ThreadShareSummary,
} from "@t3tools/shared/matterArtifactLinks";
import * as Option from "effect/Option";
import { msg } from "gt-react";

import { matterApiConfigFor, matterApiRequest } from "../../addons/matterApi";
import type { MessageResolver } from "../../i18n/messages";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { environmentSession } from "../../state/session";

export async function fetchThreadShareSummary(
  environmentId: EnvironmentId,
  threadId: ThreadId,
): Promise<ThreadShareSummary> {
  const prepared = Option.getOrNull(
    appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId)),
  );
  if (!prepared) return EMPTY_THREAD_SHARE_SUMMARY;
  try {
    const response = await matterApiRequest<unknown>(
      matterApiConfigFor(prepared),
      threadShareSummaryPath(threadId),
      { signal: AbortSignal.timeout(1500) },
    );
    return parseThreadShareSummary(response);
  } catch {
    return EMPTY_THREAD_SHARE_SUMMARY;
  }
}

export function threadDeleteLinksWarning(
  summary: ThreadShareSummary,
  m: MessageResolver,
): string | null {
  if (summary.guestLink && summary.artifactLinks > 0) {
    return summary.artifactLinks === 1
      ? m(msg("This also revokes its guest link and shared artifact link."))
      : m(msg("This also revokes its guest link and shared artifact links."));
  }
  if (summary.guestLink) {
    return m(msg("This also revokes its guest link."));
  }
  if (summary.artifactLinks > 0) {
    return summary.artifactLinks === 1
      ? m(msg("This also revokes its shared artifact link."))
      : m(msg("This also revokes its shared artifact links."));
  }
  return null;
}
