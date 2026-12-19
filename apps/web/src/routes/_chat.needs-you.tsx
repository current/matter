import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "../components/ui/button";
import { useGT } from "gt-react";
import { MatterInsetPage } from "../components/MatterInsetPage";
import { MatterDecisionInbox } from "../components/decisions/MatterDecisionInbox";

function NeedsYou() {
  const gt = useGT();
  const [later, setLater] = useState(false);
  return (
    <MatterInsetPage
      label={gt`Needs you`}
      breadcrumb={gt`Needs you`}
      actions={
        <Button
          size="sm"
          variant="ghost-muted"
          aria-pressed={later}
          onClick={() => setLater(!later)}
        >
          {later ? gt`Back to waiting` : gt`Snoozed and dismissed`}
        </Button>
      }
    >
      <MatterDecisionInbox later={later} />
    </MatterInsetPage>
  );
}
export const Route = createFileRoute("/_chat/needs-you")({ component: NeedsYou });
