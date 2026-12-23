import type { EnvironmentId } from "@t3tools/contracts";

import { useMatterApiConfig } from "../../../addons/matterApi";
import { matterBotRoomsApi, useMatterBotRoomsRevision, usePolled } from "./matterBotRoomsApi";

/** Archived rooms, read while Crew is shown so its row can count them. */
export function useMatterArchivedRooms(environmentId: EnvironmentId, open: boolean) {
  const config = useMatterApiConfig(environmentId);
  const revision = useMatterBotRoomsRevision();
  // A room write reads again at once and keeps the list shown meanwhile.
  return usePolled(
    config ? `archived-rooms:${environmentId}` : null,
    () => matterBotRoomsApi.archived(config!),
    () => (open ? 12_000 : 60_000),
    `${revision}:${open}`,
  );
}
