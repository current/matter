import {
  agentSetupNeedForSelection,
  agentSetupNotice,
} from "@t3tools/client-runtime/matter/agent-setup";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ServerConfig } from "@t3tools/contracts/server";
import { type useMessages, msg } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { rootNavigationRef } from "../../lib/rootNavigation";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentPresentations } from "../../state/presentation";
import { matterNavigationRef } from "./app/navigation/matterLinking";

function openProviders() {
  if (matterNavigationRef.isReady()) {
    matterNavigationRef.navigate("Main", {
      screen: "SettingsTab",
      params: { screen: "Providers", initial: false },
    });
    return;
  }
  rootNavigationRef.navigate("SettingsProviderAccounts");
}

/** Whether a send has no agent to go to, in which case it has already said what to set up. */
export function refusedForAgentSetup(input: {
  readonly config: ServerConfig | null | undefined;
  readonly selection: ModelSelection | null;
  readonly projectId: ProjectId | null;
  readonly environmentId: EnvironmentId;
  readonly resolve: ReturnType<typeof useMessages>;
}): boolean {
  const need = agentSetupNeedForSelection(input.config, input.selection, input.projectId);
  if (need === null) return false;
  const computer = appAtomRegistry.get(
    environmentPresentations.presentationAtom(input.environmentId),
  )?.entry.target.label;
  const { title, message, canSignIn } = agentSetupNotice(need, computer, input.resolve);
  Dialog.alert(
    title,
    message,
    canSignIn
      ? [
          { text: input.resolve(msg("Not now")), style: "cancel" },
          { text: input.resolve(msg("Open Providers")), onPress: openProviders },
        ]
      : undefined,
  );
  return true;
}
