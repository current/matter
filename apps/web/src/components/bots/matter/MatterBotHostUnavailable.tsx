import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";

import { useEnvironment } from "../../../state/environments";
import { MatterInsetPage } from "../../MatterInsetPage";
import { ComputerUnavailable } from "../../matter/ComputerUnavailable";
import { Button } from "../../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../../ui/empty";
import { SidebarInset } from "../../ui/sidebar";

export interface UnavailableBotHost {
  readonly status: "checking" | "enabled" | "disabled" | "disconnected" | "unavailable";
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly label: string | null;
}

export function MatterBotHostUnavailable({ host }: { host: UnavailableBotHost }) {
  const gt = useGT();
  const environment = useEnvironment(host.environmentId ?? null);
  if (host.status === "disabled" && host.label === null) return <MatterBotsDisabled />;
  if (host.status === "disconnected") {
    return (
      <MatterInsetPage label={gt`Bots`} breadcrumb={gt`Bots`}>
        <ComputerUnavailable
          environment={environment}
          offline={gt`It may be asleep. Your bots and their chats are safe there.`}
          none={gt`Connect the machine your bots run on.`}
        />
      </MatterInsetPage>
    );
  }
  return (
    <SidebarInset className="h-dvh min-h-0">
      <Empty className="flex-1">
        <EmptyHeader>
          <EmptyTitle>
            {host.status === "checking"
              ? gt`Connecting…`
              : host.status === "disabled"
                ? gt`Matter Bots is turned off`
                : gt`This machine is unavailable.`}
          </EmptyTitle>
          {host.label ? <EmptyDescription>{host.label}</EmptyDescription> : null}
        </EmptyHeader>
        {host.status === "disabled" ? (
          <Button size="sm" variant="outline" render={<Link to="/settings/addons" />}>
            <T>Add-on settings</T>
          </Button>
        ) : host.status !== "checking" ? (
          <Button size="sm" variant="outline" render={<Link to="/settings/connections" />}>
            <T>Open Machines</T>
          </Button>
        ) : null}
      </Empty>
    </SidebarInset>
  );
}

function MatterBotsDisabled() {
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
