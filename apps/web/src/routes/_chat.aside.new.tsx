import { ASIDE_ADDON_ID } from "@t3tools/contracts/matterAside";
import { createFileRoute } from "@tanstack/react-router";

import { useIsAddonEnabled } from "../addons/useAddonRegistry";
import { AsideDisabled } from "../components/aside/AsideDisabled";
import { AsideNewChatView } from "../components/aside/AsideNewChatView";

function AsideNewChatRoute() {
  if (!useIsAddonEnabled(ASIDE_ADDON_ID)) return <AsideDisabled />;
  return <AsideNewChatView />;
}

export const Route = createFileRoute("/_chat/aside/new")({
  component: AsideNewChatRoute,
});
