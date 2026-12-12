import { createFileRoute } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useMatterBotHostIds } from "../components/bots/matter/matterBotHosts";
import { MatterInsetPage } from "../components/MatterInsetPage";
import { MatterBotFleetHealth } from "../components/bots/matter/MatterBotFleetHealth";
import { MatterBotsDisabled } from "../components/bots/matter/MatterBotHostUnavailable";

function FleetPage() {
  const gt = useGT();
  const enabled = useMatterBotHostIds().length > 0;
  if (!enabled) return <MatterBotsDisabled />;
  return (
    <MatterInsetPage label={gt`Fleet health`} breadcrumb={gt`Crew`}>
      <MatterBotFleetHealth />
    </MatterInsetPage>
  );
}
export const Route = createFileRoute("/_chat/bots/matter/health")({ component: FleetPage });
