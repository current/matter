import { createFileRoute } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useMatterBotHostsState } from "../components/bots/matter/matterBotHosts";
import { MatterInsetPage } from "../components/MatterInsetPage";
import { MatterBotFleetHealth } from "../components/bots/matter/MatterBotFleetHealth";
import { MatterBotHostUnavailable } from "../components/bots/matter/MatterBotHostUnavailable";

function FleetPage() {
  const gt = useGT();
  const hosts = useMatterBotHostsState();
  if (hosts.status !== "enabled") return <MatterBotHostUnavailable host={hosts} />;
  return (
    <MatterInsetPage label={gt`Fleet health`} breadcrumb={gt`Crew`}>
      <MatterBotFleetHealth />
    </MatterInsetPage>
  );
}
export const Route = createFileRoute("/_chat/bots/matter/health")({ component: FleetPage });
