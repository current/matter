import { ASIDE_ADDON_ID } from "@t3tools/contracts/matterAside";
import { createFileRoute } from "@tanstack/react-router";

import { useIsAddonEnabled } from "../addons/useAddonRegistry";
import { AsideChatView } from "../components/aside/AsideChatView";
import { AsideDisabled } from "../components/aside/AsideDisabled";

function AsideChatRoute() {
  const { sessionId } = Route.useParams();
  // A disabled add-on's route renders a pointer to Settings and loads nothing.
  if (!useIsAddonEnabled(ASIDE_ADDON_ID)) return <AsideDisabled />;
  return <AsideChatView key={sessionId} sessionId={sessionId} />;
}

export const Route = createFileRoute("/_chat/aside/$sessionId")({
  component: AsideChatRoute,
});
