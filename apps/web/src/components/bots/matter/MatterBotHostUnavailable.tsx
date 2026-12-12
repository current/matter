import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { Button } from "../../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../../ui/empty";
import { SidebarInset } from "../../ui/sidebar";

import type { useMatterBotHost } from "./matterBotHosts";

export function MatterBotHostUnavailable({ host }: { host: ReturnType<typeof useMatterBotHost> }) {
  const gt = useGT();
  if (host.status === "disabled" && host.label === null) return <MatterBotsDisabled />;
  return (
    <SidebarInset className="h-dvh min-h-0">
      <Empty className="flex-1">
        <EmptyHeader>
          <EmptyTitle>
            {host.status === "checking"
              ? gt`Connecting…`
              : host.status === "disabled"
                ? gt`Matter Bots is turned off`
                : host.status === "disconnected"
                  ? gt`Disconnected`
                  : gt`This computer is unavailable.`}
          </EmptyTitle>
          {host.label ? <EmptyDescription>{host.label}</EmptyDescription> : null}
        </EmptyHeader>
        {host.status !== "checking" ? (
          <Button size="sm" variant="outline" render={<Link to="/settings/connections" />}>
            <T>Open Environments</T>
          </Button>
        ) : null}
      </Empty>
    </SidebarInset>
  );
}

export function MatterBotsDisabled() {
  const gt = useGT();
  return (
    <SidebarInset className="h-dvh min-h-0">
      <Empty className="flex-1">
        <EmptyHeader>
          <EmptyTitle>{gt`Matter Bots is turned off`}</EmptyTitle>
          <EmptyDescription>
            <T>Turn on the Matter Bots add-on in Settings to open your bots here.</T>
          </EmptyDescription>
        </EmptyHeader>
        <Button size="sm" variant="outline" render={<Link to="/settings/addons" />}>
          <T>Add-on settings</T>
        </Button>
      </Empty>
    </SidebarInset>
  );
}
