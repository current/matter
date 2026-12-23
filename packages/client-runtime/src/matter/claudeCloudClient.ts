import { ClaudeSettings, ProviderDriverKind } from "@t3tools/contracts";
import type { ProviderClientDefinition } from "@t3tools/provider-core/client";

/** Claude Cloud sessions. The host adds its accounts from the signed-in Claude ones. */
export const CLAUDE_CLOUD_DRIVER_KIND = ProviderDriverKind.make("claudeCloud");

export const claudeCloudClient = {
  driverKind: CLAUDE_CLOUD_DRIVER_KIND,
  // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
  label: "Claude Cloud",
  modelFamilies: ["Claude "],
  settingsSchema: ClaudeSettings,
  hasDefaultInstance: false,
} satisfies ProviderClientDefinition;
