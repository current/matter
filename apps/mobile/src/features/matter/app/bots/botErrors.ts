import { formatMatterError } from "@t3tools/client-runtime/matter/plain-error";
import type { useGT } from "gt-react-native";

import { isMatterBotsRequestError, isMatterBotsUnreachable } from "../api/matterBots";

/** What went wrong with a bot request, in words. */
export function describeBotError(error: unknown, gt: ReturnType<typeof useGT>): string {
  if (isMatterBotsRequestError(error)) {
    if (error.status === 404)
      return gt`The machine doesn’t know this bot. It may have been archived.`;
    if (error.status === 403) return gt`This device isn’t allowed to change bots on that machine.`;
    if (error.status === 409) return gt`It changed somewhere else. Reload it and try again.`;
  }
  if (isMatterBotsUnreachable(error)) return gt`The machine couldn’t be reached.`;
  return formatMatterError(error, gt`Something went wrong. Try again.`);
}

export function describeArtifactError(error: unknown, gt: ReturnType<typeof useGT>): string {
  if (isMatterBotsRequestError(error)) {
    if (error.status === 404) return gt`This artifact is no longer available.`;
    if (error.status === 403)
      return gt`Check the connection and your permissions on this computer.`;
  }
  return describeBotError(error, gt);
}
