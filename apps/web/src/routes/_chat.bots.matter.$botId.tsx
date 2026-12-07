import type { EnvironmentId } from "@t3tools/contracts";
import { createFileRoute, Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";

import { useIsAddonEnabled } from "../addons/useAddonRegistry";
import { MatterBotPage, type MatterBotTab } from "../components/bots/matter/MatterBotPage";
import { Button } from "../components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { SidebarInset } from "../components/ui/sidebar";

interface MatterBotSearch {
  /** The bot's host, when it is not the primary environment. */
  readonly environmentId?: EnvironmentId | undefined;
  readonly file?: string;
  readonly tab?: Exclude<MatterBotTab, "chat"> | undefined;
}

const TABS = new Set(["computer", "memory", "email", "routines", "calls", "settings", "health"]);

function matterBotSearch(search: Record<string, unknown>): MatterBotSearch {
  const { environmentId, tab, file } = search;
  return {
    ...(typeof environmentId === "string" && environmentId.trim() !== ""
      ? { environmentId: environmentId as EnvironmentId }
      : {}),
    ...(tab === "memory" && typeof file === "string" ? { file } : {}),
    ...(typeof tab === "string" && TABS.has(tab) ? { tab: tab as MatterBotSearch["tab"] } : {}),
  };
}

function MatterBotRoute() {
  const { botId } = Route.useParams();
  const { environmentId, tab, file } = Route.useSearch();
  // A disabled add-on's route renders a pointer to Settings and loads nothing.
  if (!useIsAddonEnabled("matter-bots")) return <MatterBotsDisabled />;
  return (
    <MatterBotPage
      key={`${environmentId ?? ""}:${botId}`}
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
