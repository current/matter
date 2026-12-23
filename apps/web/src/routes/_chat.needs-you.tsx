import { useDecisionInboxEnabled } from "../components/decisions/decisionHosts";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription } from "../components/ui/empty";
import { Button } from "../components/ui/button";
import { useGT } from "gt-react";
import { MatterInsetPage } from "../components/MatterInsetPage";
import { MatterDecisionInbox } from "../components/decisions/MatterDecisionInbox";

import { AuthSettingsWriteScope, type EnvironmentId } from "@t3tools/contracts";
import { useConnectedEnvironmentIds, useEnvironments } from "../state/environments";
import { useEnvironmentScope } from "../state/session";
import { useUpdateEnvironmentSettings } from "../hooks/useSettings";

function EnableInbox({ id, label }: { id: EnvironmentId; label: string | null }) {
  const gt = useGT();
  const writable = useEnvironmentScope(id, AuthSettingsWriteScope);
  const update = useUpdateEnvironmentSettings(id);
  const [saving, setSaving] = useState(false);
  return (
    <Button
      size="sm"
      disabled={!writable || saving}
      onClick={() => {
        setSaving(true);
        update(
          { decisionInboxEnabled: true },
          { onFailed: () => setSaving(false), onSaved: () => setSaving(false) },
        );
      }}
    >
      {gt`Enable`}
      {label ? " · " + label : null}
    </Button>
  );
}

function DisabledInbox() {
  const gt = useGT();
  const ids = useConnectedEnvironmentIds();
  const { environments } = useEnvironments();
  if (ids.length === 0) {
    return (
      <Empty className="h-full">
        <EmptyHeader>
          <EmptyTitle>{gt`No computer connected`}</EmptyTitle>
          <EmptyDescription>
            {gt`Reconnect a computer to see questions, approvals, and drafts waiting on you.`}
          </EmptyDescription>
        </EmptyHeader>
        <Button size="sm" variant="outline" render={<Link to="/settings/connections" />}>
          {gt`Open Machines`}
        </Button>
      </Empty>
    );
  }
  return (
    <Empty className="h-full">
      <EmptyHeader>
        <EmptyTitle>{gt`Decision inbox is off`}</EmptyTitle>
        <EmptyDescription>{gt`Open questions and reviews in Needs you instead of filtering waiting threads.`}</EmptyDescription>
      </EmptyHeader>
      {ids.map((id) => (
        <EnableInbox
          key={id}
          id={id}
          label={
            ids.length > 1 ? (environments.find((e) => e.environmentId === id)?.label ?? id) : null
          }
        />
      ))}
    </Empty>
  );
}

function NeedsYou() {
  const gt = useGT();
  const enabled = useDecisionInboxEnabled();
  const [later, setLater] = useState(false);
  return (
    <MatterInsetPage
      label={gt`Needs you`}
      breadcrumb={gt`Needs you`}
      actions={
        enabled && (
          <Button
            size="sm"
            variant="ghost-muted"
            aria-pressed={later}
            onClick={() => setLater(!later)}
          >
            {later ? gt`Back to waiting` : gt`Snoozed and dismissed`}
          </Button>
        )
      }
    >
      {enabled ? <MatterDecisionInbox later={later} /> : <DisabledInbox />}
    </MatterInsetPage>
  );
}
export const Route = createFileRoute("/_chat/needs-you")({ component: NeedsYou });
