import { createFileRoute } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { MatterInsetPage } from "../components/MatterInsetPage";
import { MatterDecisionInbox } from "../components/decisions/MatterDecisionInbox";

function NeedsYou() {
  const gt = useGT();
  return (
    <MatterInsetPage label={gt`Needs you`} breadcrumb={gt`Needs you`}>
      <MatterDecisionInbox />
    </MatterInsetPage>
  );
}
export const Route = createFileRoute("/_chat/needs-you")({ component: NeedsYou });
