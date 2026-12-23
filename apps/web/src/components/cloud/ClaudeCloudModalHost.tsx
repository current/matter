import { CLAUDE_CLOUD_ADDON_ID } from "@t3tools/contracts";
import { lazy, Suspense } from "react";

import { useClaudeCloudDialog } from "../../addons/claudeCloudApi";
import { useIsAddonEnabled } from "../../addons/useAddonRegistry";

const LazyClaudeCloudModalHost = lazy(() =>
  import("./ClaudeCloudModal").then((module) => ({ default: module.ClaudeCloudModalHost })),
);

/** Mounted once in the chat layout; loads the modal chunk only when the add-on is on and opened. */
export function ClaudeCloudModalHost() {
  const enabled = useIsAddonEnabled(CLAUDE_CLOUD_ADDON_ID);
  const dialog = useClaudeCloudDialog();
  if (!enabled || dialog === null) return null;
  return (
    <Suspense fallback={null}>
      <LazyClaudeCloudModalHost />
    </Suspense>
  );
}
