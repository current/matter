import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import * as Atom from "effect/reactivity/Atom";

import { environmentCatalog } from "../connection/catalog";
import { hasCloudPublicConfig } from "../features/cloud/publicConfig";
import { environmentServerConfigsAtom, serverEnvironment } from "./server";
import { environmentSession } from "./session";
import { createThreadRowPermissionsAtom } from "./thread-row-permissions";
import { threadHandoffEnvironment } from "./threadHandoff";

const enabledEnvironmentIdsAtom = Atom.make((get) =>
  Array.from(enabledEnvironmentIds(get(environmentCatalog.catalogValueAtom))),
).pipe(Atom.withLabel("thread-row-permissions:environment-ids"));

// Guests arrive through Connect.
const guestShareUnavailableAtom = Atom.make(false);

export const threadRowPermissionsAtom = createThreadRowPermissionsAtom({
  environmentIdsAtom: enabledEnvironmentIdsAtom,
  configsAtom: environmentServerConfigsAtom,
  sessionStateAtom: environmentSession.sessionStateAtom,
  guestSharePermissionAtom: hasCloudPublicConfig()
    ? serverEnvironment.createGuestShare.permissionAtom
    : () => guestShareUnavailableAtom,
  moveThreadPermissionAtom: threadHandoffEnvironment.start.permissionAtom,
});
