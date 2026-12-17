import { ProjectId, ProviderInstanceId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  interruptClaudeCloudSession,
  openClaudeCloudDialog,
  renameClaudeCloudSession,
  setClaudeCloudArchived,
} from "../../addons/claudeCloudApi";
import type { MatterApiConfig } from "../../addons/matterApi";
import { toastManager } from "../ui/toast";
import {
  cloudErrorText,
  pollClaudeCloudTranscriptSoon,
  refreshClaudeCloudSessions,
} from "./claudeCloudStore";

const decodeInstanceId = Schema.decodeUnknownOption(ProviderInstanceId);
const decodeProjectId = Schema.decodeUnknownOption(ProjectId);

export interface CloudSessionTarget {
  readonly sessionId: string;
  readonly instanceId: string | null;
}

/** The copy the commands toast with, so every caller passes its own translated words. */
export interface CloudSessionCommandCopy {
  readonly stopFailed: string;
  readonly archived: string;
  readonly unarchived: string;
  readonly archiveFailed: string;
  readonly unarchiveFailed: string;
}

function ownerOf(target: CloudSessionTarget) {
  const owner = Option.getOrUndefined(decodeInstanceId(target.instanceId));
  return owner ? { instanceId: owner } : {};
}

async function attempt(request: Promise<void>): Promise<string | null> {
  try {
    await request;
    return null;
  } catch (cause) {
    return cloudErrorText(cause);
  }
}

/** Stops the session's turn. Resolves to the error text, or null once Claude took it. */
export async function stopCloudSession(
  config: MatterApiConfig,
  target: CloudSessionTarget,
  copy: Pick<CloudSessionCommandCopy, "stopFailed">,
): Promise<string | null> {
  const error = await attempt(
    interruptClaudeCloudSession(config, { sessionId: target.sessionId, ...ownerOf(target) }),
  );
  pollClaudeCloudTranscriptSoon(target.sessionId);
  refreshClaudeCloudSessions();
  if (error !== null) {
    toastManager.add({ type: "error", title: copy.stopFailed, description: error });
  }
  return error;
}

/** Archives the session, or brings it back with `archived: false`, and says how it went. */
export async function archiveCloudSession(
  config: MatterApiConfig,
  target: CloudSessionTarget,
  archived: boolean,
  copy: Omit<CloudSessionCommandCopy, "stopFailed">,
): Promise<string | null> {
  const error = await attempt(
    setClaudeCloudArchived(config, {
      sessionId: target.sessionId,
      archived,
      ...ownerOf(target),
    }),
  );
  pollClaudeCloudTranscriptSoon(target.sessionId);
  refreshClaudeCloudSessions();
  toastManager.add(
    error === null
      ? { type: "success", title: archived ? copy.archived : copy.unarchived }
      : {
          type: "error",
          title: archived ? copy.archiveFailed : copy.unarchiveFailed,
          description: error,
        },
  );
  return error;
}

/** Retitles the session on claude.ai, where every client reads its title. */
export async function renameCloudSession(
  config: MatterApiConfig,
  target: CloudSessionTarget,
  title: string,
  copy: { readonly renameFailed: string },
): Promise<string | null> {
  const error = await attempt(
    renameClaudeCloudSession(config, { sessionId: target.sessionId, title, ...ownerOf(target) }),
  );
  refreshClaudeCloudSessions();
  if (error !== null) {
    toastManager.add({ type: "error", title: copy.renameFailed, description: error });
  }
  return error;
}

/** Opens the Bring it back sheet, which pulls the session's branch into a local worktree. */
export function bringBackCloudSession(
  target: CloudSessionTarget & { readonly projectId: string | null },
): void {
  openClaudeCloudDialog({
    mode: "teleport",
    sessionId: target.sessionId,
    projectId: Option.getOrNull(decodeProjectId(target.projectId)),
    instanceId: Option.getOrNull(decodeInstanceId(target.instanceId)),
  });
}
