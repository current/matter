import type { EnvironmentId } from "@t3tools/contracts";
import { createFileRoute, Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";

import { MatterBotPage, type MatterBotTab } from "../components/bots/matter/MatterBotPage";
import { useMatterBotHost } from "../components/bots/matter/matterBotHosts";
import { Button } from "../components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { SidebarInset } from "../components/ui/sidebar";

interface MatterBotSearch {
  /** Only an omitted host means the primary environment. */
  readonly environmentId?: EnvironmentId | undefined;
  readonly invalidHost?: true;
  readonly file?: string;
  readonly tab?: Exclude<MatterBotTab, "chat"> | undefined;
}

const TABS = new Set([
  "overview",
  "computer",
  "files",
  "memory",
  "email",
  "routines",
  "calls",
  "settings",
  "health",
]);

function matterBotSearch(search: Record<string, unknown>): MatterBotSearch {
  const { environmentId, tab, file } = search;
  return {
    ...(typeof environmentId === "string" && environmentId.trim() !== ""
      ? { environmentId: environmentId as EnvironmentId }
      : environmentId === undefined
        ? {}
        : { invalidHost: true }),
    ...(tab === "memory" && typeof file === "string" ? { file } : {}),
    ...(typeof tab === "string" && TABS.has(tab) ? { tab: tab as MatterBotSearch["tab"] } : {}),
  };
}

function MatterBotRoute() {
  const gt = useGT();
  const { botId } = Route.useParams();
  const { environmentId, invalidHost, tab, file } = Route.useSearch();
  const host = useMatterBotHost(invalidHost ? null : environmentId);
  if (host.status === "disabled" && host.label === null) return <MatterBotsDisabled />;
  const canRecover = host.status === "disconnected" && (tab === "health" || tab === "overview");
  if (host.status !== "enabled" && !canRecover) {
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
  return (
    <MatterBotPage
      key={JSON.stringify([host.environmentId, botId])}
      botId={botId}
      environmentId={environmentId ?? null}
      memoryFile={file}
      tab={tab ?? "chat"}
    />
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

export const Route = createFileRoute("/_chat/bots/matter/$botId")({
  validateSearch: matterBotSearch,
  component: MatterBotRoute,
});
