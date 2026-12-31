import { managedCapabilityDenial } from "@t3tools/client-runtime/contract-labels";
import { AuthOrchestrationOperateScope, AuthRelayReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { GuestShareAccess } from "@t3tools/contracts/guestShare";
import * as Atom from "effect/reactivity/Atom";

import { hasCloudPublicConfig } from "~/cloud/publicConfig";
import { environmentIdsKey } from "~/state/environmentAtomList";
import { environmentPresentations } from "~/state/presentation";
import { serverEnvironment } from "~/state/server";
import { environmentSession, sessionHasScope } from "~/state/session";

/**
 * Whether this environment offers "Share with guest": the user may create links there, and its
 * Guest links beta is on (Settings > Labs). The server refuses links while the beta is off.
 * Guests arrive through T3 Connect, so a build or a policy without it hides sharing too.
 */
export const canShareWithGuestAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    const serverConfig = get(environmentPresentations.serverConfigsAtom).get(environmentId);
    return (
      hasCloudPublicConfig() &&
      get(serverEnvironment.createGuestShare.permissionAtom(environmentId)) &&
      serverConfig?.settings.guestSharingEnabled === true &&
      managedCapabilityDenial(serverConfig.managedPolicy, "connect") === undefined
    );
  }).pipe(Atom.withLabel(`guest-share:available:${environmentId}`)),
);

/**
 * Whether this client can make a link with this access there right now: connected, sharing
 * offered, and a full-access link also needs operate, as the server asks. Unknown counts as no.
 */
const canIssueGuestLinkAtom = Atom.family((key: string) => {
  const [access, environmentId] = key.split("\n") as [GuestShareAccess, EnvironmentId];
  return Atom.make(
    (get) =>
      get(environmentPresentations.connectionPhaseAtom(environmentId)) === "connected" &&
      get(canShareWithGuestAtom(environmentId)) &&
      sessionHasScope(
        get(environmentSession.sessionStateAtom(environmentId)),
        AuthRelayReadScope,
      ) &&
      (access !== "full" ||
        sessionHasScope(
          get(environmentSession.sessionStateAtom(environmentId)),
          AuthOrchestrationOperateScope,
        )),
  ).pipe(Atom.withLabel(`guest-share:issue:${access}:${environmentId}`));
});

export const canIssueGuestLink = (environmentId: EnvironmentId, access: GuestShareAccess) =>
  canIssueGuestLinkAtom(`${access}\n${environmentId}`);

/**
 * The machines "Run on" may move a shared thread to: those where the link can then be made. The
 * move comes first, so a machine that would refuse the link is never offered.
 */
const guestLinkDestinationsAtom = Atom.family((key: string) => {
  const [access, idsKey = ""] = key.split(/\n(.*)/s) as [GuestShareAccess, string?];
  const ids = idsKey === "" ? [] : (idsKey.split("\n") as EnvironmentId[]);
  return Atom.make(
    (get): ReadonlySet<EnvironmentId> =>
      new Set(ids.filter((id) => get(canIssueGuestLink(id, access)))),
  ).pipe(Atom.withLabel(`guest-share:destinations:${access}:${idsKey}`));
});

export const guestLinkDestinations = (
  environmentIds: ReadonlyArray<EnvironmentId>,
  access: GuestShareAccess,
) => guestLinkDestinationsAtom(`${access}\n${environmentIdsKey(environmentIds)}`);

/** Whether the Matter there can hide what came before a link. Asked before a thread moves to it. */
export const canHideEarlierAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(
    (get) =>
      get(environmentPresentations.serverConfigsAtom).get(environmentId)?.environment.capabilities
        .guestShareHideEarlier === true,
  ).pipe(Atom.withLabel(`guest-share:hide-earlier:${environmentId}`)),
);
