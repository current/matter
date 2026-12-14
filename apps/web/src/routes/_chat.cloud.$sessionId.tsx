import { CLAUDE_CLOUD_ADDON_ID } from "@t3tools/contracts";
import { createFileRoute } from "@tanstack/react-router";

import { useIsAddonEnabled } from "../addons/useAddonRegistry";
import { CloudDisabled } from "../components/cloud/CloudDisabled";
import { ClaudeCloudSessionView } from "../components/cloud/ClaudeCloudSessionView";

interface CloudSessionSearch {
  readonly instanceId?: string;
}

function cloudSessionSearch(search: Record<string, unknown>): CloudSessionSearch {
  const instanceId = search.instanceId;
  return typeof instanceId === "string" && instanceId.trim() !== "" ? { instanceId } : {};
}

function CloudSessionRoute() {
  const { sessionId } = Route.useParams();
  const { instanceId } = Route.useSearch();
  // A disabled add-on's route renders a pointer to Settings and loads nothing.
  if (!useIsAddonEnabled(CLAUDE_CLOUD_ADDON_ID)) return <CloudDisabled />;
  return (
    <ClaudeCloudSessionView key={sessionId} sessionId={sessionId} instanceId={instanceId ?? null} />
  );
}

export const Route = createFileRoute("/_chat/cloud/$sessionId")({
  validateSearch: cloudSessionSearch,
  component: CloudSessionRoute,
});
