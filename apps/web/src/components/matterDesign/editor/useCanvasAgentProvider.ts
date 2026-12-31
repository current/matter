import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { useThreadShell } from "~/state/entities";
import { useEnvironmentProviders } from "~/state/environments";
import { useCanvasCache } from "../canvasWorkCache";

/** The provider driving an agent's chat on this canvas's environment, once its thread is known. */
export function useCanvasAgentProvider(
  threadId: ThreadId | null | undefined,
): { driver: ProviderDriverKind; name: string } | null {
  const { environmentId } = useCanvasCache();
  const shell = useThreadShell(threadId && environmentId ? { environmentId, threadId } : null);
  const providers = useEnvironmentProviders();
  if (!shell || !environmentId) return null;
  const instanceId = shell.runtime?.providerInstanceId ?? shell.modelSelection.instanceId;
  const provider = providers.get(environmentId)?.find((item) => item.instanceId === instanceId);
  if (!provider) return null;
  return {
    driver: provider.driver,
    name: provider.displayName ?? PROVIDER_DISPLAY_NAMES[provider.driver] ?? provider.driver,
  };
}
