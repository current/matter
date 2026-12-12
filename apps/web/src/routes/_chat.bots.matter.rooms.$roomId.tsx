import { createFileRoute } from "@tanstack/react-router";

import { MatterBotHostUnavailable } from "../components/bots/matter/MatterBotHostUnavailable";
import { MatterBotRoomPage } from "../components/bots/matter/MatterBotRoomPage";
import { matterBotHostSearch, useMatterBotHost } from "../components/bots/matter/matterBotHosts";

function MatterBotRoomRoute() {
  const { roomId } = Route.useParams();
  const { environmentId, invalidHost } = Route.useSearch();
  const host = useMatterBotHost(invalidHost ? null : environmentId);
  if (host.status !== "enabled" || !host.environmentId)
    return <MatterBotHostUnavailable host={host} />;
  return (
    <MatterBotRoomPage
      key={JSON.stringify([host.environmentId, roomId])}
      environmentId={host.environmentId}
      roomId={roomId}
    />
  );
}

export const Route = createFileRoute("/_chat/bots/matter/rooms/$roomId")({
  validateSearch: matterBotHostSearch,
  component: MatterBotRoomRoute,
});
