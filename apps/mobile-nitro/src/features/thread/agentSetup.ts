import {
  agentSetupNeedForSelection,
  agentSetupNotice,
} from "@t3tools/client-runtime/matter/agent-setup";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ServerConfig } from "@t3tools/contracts/server";
import { type M, msg } from "gt-i18n";

import { openAppLink } from "../../navigation/rootNavigation.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { environmentPresentations } from "../../state/environments.ts";
import { showAlert } from "../../ui/uikit.ts";

/** apps/mobile's refusedForAgentSetup: true once the alert has said which agent to set up. */
export function refusedForAgentSetup(input: {
  readonly environmentId: EnvironmentId;
  readonly config: ServerConfig | null;
  readonly selection: ModelSelection | null;
  readonly projectId: ProjectId | null;
  readonly resolve: M;
}): boolean {
  const { resolve } = input;
  const need = agentSetupNeedForSelection(input.config, input.selection, input.projectId);
  if (need === null) return false;
  const computer = appAtomRegistry.get(
    environmentPresentations.presentationAtom(input.environmentId),
  )?.entry.target.label;
  const { title, message, canSignIn } = agentSetupNotice(need, computer, resolve);
  void showAlert(
    title,
    message,
    canSignIn
      ? [
          { title: resolve(msg("Not now")), style: "cancel" },
          { title: resolve(msg("Open Providers")) },
        ]
      : [],
  ).then((choice) => {
    if (canSignIn && choice === 1) {
      openAppLink({ kind: "settings", screen: { name: "Providers" } });
    }
  });
  return true;
}
