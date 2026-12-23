import { createFileRoute } from "@tanstack/react-router";
import { useGT } from "gt-react";

import { MatterBotInbox } from "../components/bots/matter/inbox/MatterBotInbox";
import { MatterBotHostUnavailable } from "../components/bots/matter/MatterBotHostUnavailable";
import { useMatterBotHostsState } from "../components/bots/matter/matterBotHosts";
import { MatterInsetPage } from "../components/MatterInsetPage";

function InboxPage() {
  const gt = useGT();
  const { item } = Route.useSearch();
  const hosts = useMatterBotHostsState();
  if (hosts.status !== "enabled") return <MatterBotHostUnavailable host={hosts} />;
  return (
    <MatterInsetPage label={gt`Bot inbox`} breadcrumb={gt`Bot inbox`}>
      <MatterBotInbox focusKey={item} />
    </MatterInsetPage>
  );
}

export const Route = createFileRoute("/_chat/bots/inbox")({
  component: InboxPage,
  validateSearch: (search: Record<string, unknown>): { item?: string } =>
    typeof search.item === "string" && search.item ? { item: search.item } : {},
});
