import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { GuestShareCreateInput, GuestShareCreateResult } from "@t3tools/contracts/guestShare";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Effect from "effect/Effect";

import { messageFromError, translatableMessage } from "../errors/translatable.ts";
import { currentSession, EnvironmentRpcUnavailableError, requestInSession } from "../rpc/client.ts";
import { guestLinkHideEarlierRefusal } from "./guestLinkEnd.ts";

/**
 * Makes a guest link. A host that doesn't know `hideEarlier` would drop it and make a link that
 * shows everything, so that one is refused here. One session answers for both, so the host that
 * was asked is the one that makes the link.
 */
export const requestGuestShare = Effect.fn("requestGuestShare")(function* (
  input: GuestShareCreateInput,
  environmentId: EnvironmentId,
) {
  const session = yield* currentSession();
  if (input.hideEarlier === true) {
    const { environment } = yield* session.initialConfig.pipe(
      Effect.mapError(
        (error) =>
          new EnvironmentRpcUnavailableError({ environmentId, ...messageFromError(error) }),
      ),
    );
    if (environment.capabilities.guestShareHideEarlier !== true) {
      return yield* new EnvironmentRpcUnavailableError({
        environmentId,
        ...translatableMessage(guestLinkHideEarlierRefusal(environment.label)),
      });
    }
  }
  const made: GuestShareCreateResult = yield* requestInSession(
    session,
    WS_METHODS.guestShareCreate,
    input,
  );
  return made;
});
