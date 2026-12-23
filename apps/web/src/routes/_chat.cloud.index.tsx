import { matterCloudRunWaitsOn } from "@t3tools/client-runtime/matter/cloud-runs";
import { CLAUDE_CLOUD_ADDON_ID, type ClaudeCloudSessionState } from "@t3tools/contracts";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";

import { openClaudeCloudDialog } from "../addons/claudeCloudApi";
import { useIsAddonEnabled } from "../addons/useAddonRegistry";
import { CloudDisabled } from "../components/cloud/CloudDisabled";
import { CLAUDE_CLOUD_STATE_LABELS } from "../components/cloud/claudeCloudCopy";
import { refreshClaudeCloudSessions } from "../components/cloud/claudeCloudStore";
import { rankCloudSessions } from "../components/cloud/claudeCloudTranscript.logic";
import { useCloudRunChats } from "../components/cloud/useMatterCloudRuns.matter";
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
  const chatFor = useCloudRunChats();
  const items =
    state?.sessions == null
      ? null
      : rankCloudSessions(state.sessions).map((session) => {
          // A run a live chat launched waits on that chat's agent, as Crew says: it is at work.
          const onChat = matterCloudRunWaitsOn(session, chatFor) === "agent";
          return {
            key: session.id,
            title: session.title,
            state: onChat ? ("running" as const) : STATE[session.state],
            stateLabel: onChat
              ? gt`Waiting on its chat`
              : m(CLAUDE_CLOUD_STATE_LABELS[session.state]),
            meta: [session.repository, session.branch].filter(Boolean).join(" · ") || null,
            updatedAt: session.updatedAt,
            unread: session.unread,
            open: () =>
              void navigate({
                to: "/cloud/$sessionId",
                params: { sessionId: session.id },
                search: { instanceId: session.instanceId },
              }),
          };
        });
  const problemDetail =
    state?.problems && state.problems.length > 0
      ? state.problems
          .map((problem) => problem.detail.trim())
          .filter(Boolean)
          .join(" · ") || gt`Sign in to Claude in Settings to load cloud sessions.`
      : null;
  return (
    <MatterSessionListPage
      label={gt`Claude Cloud`}
      newLabel={gt`New session`}
      onNew={() => openClaudeCloudDialog({ mode: "launch" })}
      items={items}
      error={state?.error ?? problemDetail}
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
