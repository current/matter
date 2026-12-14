import { CLAUDE_CLOUD_ADDON_ID, type ClaudeCloudSessionState } from "@t3tools/contracts";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";

import { openClaudeCloudDialog } from "../addons/claudeCloudApi";
import { useIsAddonEnabled } from "../addons/useAddonRegistry";
import { CloudDisabled } from "../components/cloud/CloudDisabled";
import { CLAUDE_CLOUD_STATE_LABELS } from "../components/cloud/claudeCloudCopy";
import { refreshClaudeCloudSessions } from "../components/cloud/claudeCloudStore";
import { rankCloudSessions } from "../components/cloud/claudeCloudTranscript.logic";
import {
  type MatterSessionListItem,
  MatterSessionListPage,
} from "../components/matter/MatterSessionListPage";
import { useClaudeCloudCrewSessions } from "../components/sidebar/matter/MatterCloudCrew";

const STATE: Readonly<Record<ClaudeCloudSessionState, MatterSessionListItem["state"]>> = {
  needs_input: "needs",
  running: "running",
  failed: "failed",
  idle: "done",
  archived: "done",
};

function CloudSessionsPage() {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const state = useClaudeCloudCrewSessions(true, false);
  const items =
    state?.sessions == null
      ? null
      : rankCloudSessions(state.sessions).map((session) => ({
          key: session.id,
          title: session.title,
          state: STATE[session.state],
          stateLabel: m(CLAUDE_CLOUD_STATE_LABELS[session.state]),
          meta: [session.repository, session.branch].filter(Boolean).join(" · ") || null,
          updatedAt: session.updatedAt,
          unread: session.unread,
          open: () =>
            void navigate({
              to: "/cloud/$sessionId",
              params: { sessionId: session.id },
              search: { instanceId: session.instanceId },
            }),
        }));
  return (
    <MatterSessionListPage
      label={gt`Claude Cloud`}
      newLabel={gt`New session`}
      onNew={() => openClaudeCloudDialog({ mode: "launch" })}
      items={items}
      error={state?.error ?? null}
      onRetry={refreshClaudeCloudSessions}
      searchLabel={gt`Search cloud sessions`}
      emptyTitle={gt`No cloud sessions`}
      emptyDescription={<T>Sessions you start here, on claude.ai or on your phone show up here.</T>}
    />
  );
}

function CloudSessionsRoute() {
  if (!useIsAddonEnabled(CLAUDE_CLOUD_ADDON_ID)) return <CloudDisabled />;
  return <CloudSessionsPage />;
}

export const Route = createFileRoute("/_chat/cloud/")({
  component: CloudSessionsRoute,
});
