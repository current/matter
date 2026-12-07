import { createFileRoute } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useIsAddonEnabled } from "../addons/useAddonRegistry";
import { MatterInsetPage } from "../components/MatterInsetPage";
import { MatterBotFleetHealth } from "../components/bots/matter/MatterBotFleetHealth";
import { MatterBotsDisabled } from "./_chat.bots.matter.$botId";

function FleetPage() {
  const gt = useGT();
  const enabled = useIsAddonEnabled("matter-bots");
  if (!enabled) return <MatterBotsDisabled />;
  return (
    <MatterInsetPage label={gt`Fleet health`} breadcrumb={gt`Crew`}>
      <MatterBotFleetHealth />
    </MatterInsetPage>
  );
}
export const Route = createFileRoute("/_chat/bots/matter/health")({ component: FleetPage });
