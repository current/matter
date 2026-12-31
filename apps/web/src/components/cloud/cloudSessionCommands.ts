import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { setClaudeCloudArchived } from "../../addons/claudeCloudApi";
import type { MatterApiConfig } from "../../addons/matterApi";
import { toastManager } from "../ui/toast";
import { cloudErrorText, refreshClaudeCloudSessions } from "./claudeCloudStore";

const decodeInstanceId = Schema.decodeUnknownOption(ProviderInstanceId);

export interface CloudSessionTarget {
  readonly sessionId: string;
  readonly instanceId: string | null;
}

/** The copy the toast uses, so every caller passes its own translated words. */
export interface CloudSessionCommandCopy {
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

/** Archives the session, or brings it back with `archived: false`, and says how it went. */
export async function archiveCloudSession(
  config: MatterApiConfig,
  target: CloudSessionTarget,
  archived: boolean,
  copy: CloudSessionCommandCopy,
): Promise<string | null> {
  const error = await attempt(
    setClaudeCloudArchived(config, {
      sessionId: target.sessionId,
      archived,
      ...ownerOf(target),
    }),
  );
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
