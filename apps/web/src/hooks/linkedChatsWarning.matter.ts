import { linkedChatsWarning } from "@t3tools/client-runtime/matter/linked-chats";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Option from "effect/Option";

import { matterApiConfigFor, matterApiRequest } from "../addons/matterApi";
import type { MessageResolver } from "../i18n/messages";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentSession } from "../state/session";

/** The lines a delete confirmation adds for links shared from the chat. */
export async function deletedLinksLines(target: ScopedThreadRef, m: MessageResolver) {
  const warning = await linkedChatsWarning(
    [{ environmentId: target.environmentId, id: target.threadId }],
    async (environmentId, path) => {
      const prepared = Option.getOrThrow(
        appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId)),
      );
      return matterApiRequest<unknown>(matterApiConfigFor(prepared), path);
    },
    m,
  );
  return warning === null ? [] : [warning];
}
