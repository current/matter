import { CLAUDE_CLOUD_DRIVER_KIND } from "@t3tools/contracts/matterClaudeCloudInstances";
import { ClaudeSettings } from "@t3tools/contracts/settings";
import type { ProviderClientDefinition } from "@t3tools/provider-core/client";

/** Claude Cloud sessions. The host adds its accounts from the signed-in Claude ones. */
export const claudeCloudClient = {
  driverKind: CLAUDE_CLOUD_DRIVER_KIND,
  // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
  label: "Claude Cloud",
  modelFamilies: ["Claude "],
  settingsSchema: ClaudeSettings,
  hasDefaultInstance: false,
} satisfies ProviderClientDefinition;
