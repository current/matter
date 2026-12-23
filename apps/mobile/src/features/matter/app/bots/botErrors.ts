import { plainErrorText } from "@t3tools/client-runtime/matter/plain-error";
import { mSource } from "gt-react-native";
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
  // A machine that took the request and is slow to answer may still be working on it.
  if (isMatterBotsUnreachable(error) && error.message !== "body_stalled")
    return gt`The machine couldn’t be reached.`;
  return plainErrorText(error, mSource);
}

export function describeArtifactError(error: unknown, gt: ReturnType<typeof useGT>): string {
  if (isMatterBotsRequestError(error)) {
    if (error.status === 404) return gt`This artifact is no longer available.`;
    if (error.status === 403)
      return gt`Check the connection and your permissions on this computer.`;
  }
  return describeBotError(error, gt);
}
