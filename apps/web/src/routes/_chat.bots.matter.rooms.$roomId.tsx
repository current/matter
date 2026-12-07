import { createFileRoute } from "@tanstack/react-router";
import { T, useGT } from "gt-react";

import { useIsAddonEnabled } from "../addons/useAddonRegistry";
import { MatterBotRoomPage } from "../components/bots/matter/MatterBotRoomPage";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { SidebarInset } from "../components/ui/sidebar";

function MatterBotRoomRoute() {
  const { roomId } = Route.useParams();
  const gt = useGT();
  if (!useIsAddonEnabled("matter-bots"))
    return (
      <SidebarInset className="h-dvh min-h-0">
        <Empty className="flex-1">
          <EmptyHeader>
            <EmptyTitle>{gt`Matter Bots is turned off`}</EmptyTitle>
            <EmptyDescription>
              <T>Turn on the Matter Bots add-on in Settings to open this room.</T>
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </SidebarInset>
    );
  return <MatterBotRoomPage key={roomId} roomId={roomId} />;
}

export const Route = createFileRoute("/_chat/bots/matter/rooms/$roomId")({
  component: MatterBotRoomRoute,
});
