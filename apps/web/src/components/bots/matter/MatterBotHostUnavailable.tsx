import type { EnvironmentId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";

import { environmentCatalog } from "../../../connection/catalog";
import { useAtomCommand } from "../../../state/use-atom-command";
import { Button } from "../../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../../ui/empty";
import { SidebarInset } from "../../ui/sidebar";

export interface UnavailableBotHost {
  readonly status: "checking" | "enabled" | "disabled" | "disconnected" | "unavailable";
  readonly environmentId?: EnvironmentId | null;
  readonly label: string | null;
}

export function MatterBotHostUnavailable({ host }: { host: UnavailableBotHost }) {
  const gt = useGT();
  const retryNow = useAtomCommand(environmentCatalog.retryNow);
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
                  ? host.label
                    ? gt`${{ label: host.label }} is offline`
                    : gt`This computer is offline`
                  : gt`This computer is unavailable.`}
          </EmptyTitle>
          {host.status === "disconnected" ? (
            <EmptyDescription>
              {gt`It may be asleep or off the network. Reconnect to check your bots.`}
            </EmptyDescription>
          ) : host.label ? (
            <EmptyDescription>{host.label}</EmptyDescription>
          ) : null}
        </EmptyHeader>
        {host.status === "disabled" ? (
          <Button size="sm" variant="outline" render={<Link to="/settings/addons" />}>
            <T>Add-on settings</T>
          </Button>
        ) : host.status === "disconnected" ? (
          <div className="flex flex-wrap items-center justify-center gap-2">
            {host.environmentId ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => void retryNow(host.environmentId!)}
              >
                {gt`Try again`}
              </Button>
            ) : null}
            <Button
              size="sm"
              variant={host.environmentId ? "ghost" : "outline"}
              render={<Link to="/settings/connections" />}
            >
              {gt`Open Machines`}
            </Button>
          </div>
        ) : host.status !== "checking" ? (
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
