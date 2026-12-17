import { useEffect } from "react";

import { useMatterApiConfig } from "../../../addons/matterApi";
import {
  retainClaudeCloudSessions,
  useClaudeCloudSessionsState,
} from "../../cloud/claudeCloudStore";

/**
 * Every cloud session on the user's claude.ai accounts, while the add-on is on. The rail reads at
 * the background pace; the list page (`background` false) at a page's.
 */
export function useClaudeCloudCrewSessions(enabled: boolean, background = true) {
  const config = useMatterApiConfig();
  const state = useClaudeCloudSessionsState();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the server's cloud session list fresh while the rail shows it
  useEffect(() => {
    if (!enabled || config === null) return;
    return retainClaudeCloudSessions(config, { background });
  }, [enabled, config, background]);
  return enabled ? state : null;
}
