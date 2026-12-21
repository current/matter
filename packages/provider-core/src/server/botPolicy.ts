import type { BotNativeToolIsolation, ProviderAdapterRuntimePolicy } from "./ProviderAdapter.ts";

export type BotToolPolicy = NonNullable<ProviderAdapterRuntimePolicy["botToolPolicy"]>;

type BotProfile = Pick<
  ProviderAdapterRuntimePolicy,
  "sessionProfile" | "botSystemPrompt" | "botToolPolicy"
> & {
  readonly botScoped?: boolean | undefined;
};

export function isBotSession(profile: BotProfile | undefined) {
  return profile?.sessionProfile === "bot" || profile?.botScoped === true;
}

export function restrictNativeTools(profile: BotProfile | undefined) {
  return isBotSession(profile) && profile?.botToolPolicy?.nativeCodingTools !== true;
}

export function supportsBotNativeToolIsolation(
  isolation: BotNativeToolIsolation | undefined,
): boolean {
  return isolation === "disabled" || isolation === "permission-requests";
}

export function botPrompt(policy: BotProfile, session?: BotProfile): string | undefined {
  if (!isBotSession(policy) && !isBotSession(session)) return undefined;
  return policy.botSystemPrompt || session?.botSystemPrompt || "You run on Matter.";
}

// Only apply this to the authenticated host server. Pi embeds the same expression in its extension.
export const HOST_MANAGED_BOT_TOOL =
  /^(?:preview_\w+|schedule_task|tool_(?:search|call)|matter_(?:room_\w+|bot_(?:desktop|web_(?:search|fetch)|message_user|(?:email|slack|telegram|discord|card)_\w+|imessage_send|routine_create|list|attach_file|remember|memory_(?:search|read)|scratchpad_(?:list|add|update|remove)|ask|show|render_plot|(?:search|read)_history|update(?:_self)?|secret_request|gmail_(?:accounts|search|read|draft|draft_email|send)|calendar_(?:list|find_free|propose)|mac_(?:mail_(?:search|read|draft)|calendar_(?:list|events|create)|reminders_(?:list|create|complete)|contacts_search|notes_(?:search|read|create))|connector_[\w-]+|artifact_\w+)|artifact_\w+))$/;

export function hostManagedBotTool(name: string): boolean {
  return HOST_MANAGED_BOT_TOOL.test(name);
}

export const botStateTools = [
  "matter_bot_remember",
  "matter_bot_memory_search",
  "matter_bot_memory_read",
  "matter_bot_scratchpad_list",
  "matter_bot_scratchpad_add",
  "matter_bot_scratchpad_update",
  "matter_bot_scratchpad_remove",
  "matter_bot_ask",
  "matter_bot_show",
  "matter_bot_update",
  "matter_bot_artifact_create",
  "matter_bot_artifact_list",
  "matter_bot_artifact_read",
  "matter_bot_artifact_update",
];

export function hostManagedBotTools(policy?: BotToolPolicy) {
  return (policy?.matterTools ?? botStateTools).filter(hostManagedBotTool);
}

/** Only explicit server-qualified names can bypass the provider's own approval. */
export function matterToolName(name: string | undefined): string | undefined {
  return /^(?:mcp__t3-code__|t3-code[.:])([\w-]+)$/.exec(name ?? "")?.[1];
}

export function botToolDisposition(policy: BotProfile, tool: string | undefined) {
  if (!isBotSession(policy)) return undefined;
  if (!tool) return restrictNativeTools(policy) ? "deny" : undefined;
  if (policy.botToolPolicy && !policy.botToolPolicy.matterTools.includes(tool)) return "deny";
  return hostManagedBotTool(tool) ? "allow" : undefined;
}
