import type { ProviderAdapterV2TurnInput } from "@t3tools/provider-core/server/ProviderAdapter";

type Entries = ProviderAdapterV2TurnInput["appContext"];

export function nativeBotNotes(entries: Entries) {
  return (entries ?? [])
    .filter((entry) => entry.key.startsWith("matter_bot_"))
    .map((entry) => entry.text);
}

export function botCompactCommand(entries: Entries) {
  return ["/compact", ...nativeBotNotes(entries)].join(" ");
}
