import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { CLAUDE_CLOUD_ADDON_ID } from "@t3tools/contracts/matterClaudeCloud";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useEffect, useEffectEvent, useState } from "react";

import { openClaudeCloudSession, settle } from "../addons/claudeCloudApi";
import { useMatterApiConfig } from "../addons/matterApi";
import { useIsAddonEnabled } from "../addons/useAddonRegistry";
import { CloudDisabled } from "../components/cloud/CloudDisabled";
import { refreshClaudeCloudSessions } from "../components/cloud/claudeCloudStore";
import { Button } from "../components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { SidebarInset } from "../components/ui/sidebar";
import { Spinner } from "../components/ui/spinner";
import { usePrimaryEnvironmentId } from "../state/environments";
import { buildThreadRouteParams } from "../threadRoutes";

interface CloudSessionSearch {
  readonly instanceId?: string;
}

function cloudSessionSearch(search: Record<string, unknown>): CloudSessionSearch {
  const instanceId = search.instanceId;
  return typeof instanceId === "string" && instanceId.trim() !== "" ? { instanceId } : {};
}

/** A cloud session's link: opens the session as a thread and goes there. */
function CloudSessionOpener({
  sessionId,
  instanceId,
}: {
  readonly sessionId: string;
  readonly instanceId: string | undefined;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const config = useMatterApiConfig();
  const environmentId = usePrimaryEnvironmentId();
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const goTo = useEffectEvent((threadId: ThreadId) => {
    if (environmentId === null) return;
    refreshClaudeCloudSessions();
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(environmentId, threadId)),
      replace: true,
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the server for the session's thread when its link opens
  useEffect(() => {
    if (config === null || environmentId === null) return;
    let left = false;
    void settle(
      openClaudeCloudSession(
        config,
        sessionId,
        instanceId === undefined ? {} : { instanceId: ProviderInstanceId.make(instanceId) },
      ),
    ).then((opened) => {
      if (left) return;
      if (opened.ok) goTo(opened.value.threadId);
      else setError(opened.error);
    });
    return () => {
      left = true;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Try again bumps attempt to ask once more.
  }, [config, environmentId, sessionId, instanceId, attempt]);
  return (
    <SidebarInset className="h-dvh min-h-0">
      <Empty className="flex-1">
        {error === null ? (
          <Spinner aria-label={gt`Opening the cloud session`} />
        ) : (
          <>
            <EmptyHeader>
              <EmptyTitle>{gt`Couldn't open the cloud session`}</EmptyTitle>
              <EmptyDescription>{error}</EmptyDescription>
            </EmptyHeader>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setError(null);
                setAttempt((current) => current + 1);
              }}
            >
              <T>Try again</T>
            </Button>
          </>
        )}
      </Empty>
    </SidebarInset>
  );
}

function CloudSessionRoute() {
  const { sessionId } = Route.useParams();
  const { instanceId } = Route.useSearch();
  // A disabled add-on's route renders a pointer to Settings and loads nothing.
  if (!useIsAddonEnabled(CLAUDE_CLOUD_ADDON_ID)) return <CloudDisabled />;
  return <CloudSessionOpener key={sessionId} sessionId={sessionId} instanceId={instanceId} />;
}

export const Route = createFileRoute("/_chat/cloud/$sessionId")({
  validateSearch: cloudSessionSearch,
  component: CloudSessionRoute,
});
