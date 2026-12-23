import type {
  ClaudeCloudOffloadPolicy,
  ClaudeCloudPermissionLevel,
  ClaudeCloudPromptAnswering,
  ClaudeCloudSessionState,
} from "@t3tools/contracts";
import { msg, type Msg } from "gt-react";

export const CLAUDE_CLOUD_STATE_LABELS: Readonly<Record<ClaudeCloudSessionState, string>> = {
  running: msg("Working"),
  needs_input: msg("Needs you"),
  idle: msg("Idle"),
  failed: msg("Failed"),
  archived: msg("Archived"),
};

export const CLAUDE_CLOUD_OFFLOAD_POLICY_ORDER: ReadonlyArray<ClaudeCloudOffloadPolicy> = [
  "balanced",
  "battery_saver",
  "cloud_first",
  "ask",
  "off",
];

export const CLAUDE_CLOUD_OFFLOAD_POLICY_LABELS: Readonly<
  Record<ClaudeCloudOffloadPolicy, string | Msg>
> = {
  balanced: msg({ context: "Claude Cloud offload policy" })`Balanced`,
  battery_saver: msg({ context: "Claude Cloud offload policy" })`Battery saver`,
  cloud_first: msg({ context: "Claude Cloud offload policy" })`Cloud first`,
  ask: msg({ context: "agents ask before offloading to Claude Cloud" })`Ask first`,
  off: msg({ context: "only the user launches Claude Cloud sessions" })`Manual only`,
};

export const CLAUDE_CLOUD_OFFLOAD_POLICY_HINTS: Readonly<Record<ClaudeCloudOffloadPolicy, string>> =
  {
    balanced: msg("Long jobs, plus the rest on battery"),
    battery_saver: msg("Only on battery or when hot"),
    cloud_first: msg("All heavy work, whenever it can"),
    ask: msg("Agents ask you each time"),
    off: msg("Only when you send it"),
  };

export const CLAUDE_CLOUD_OFFLOAD_POLICY_DESCRIPTIONS: Readonly<
  Record<ClaudeCloudOffloadPolicy, string>
> = {
  balanced: msg(
    "Long builds and test suites run in the cloud. Other heavy work moves there on battery or when this machine runs hot.",
  ),
  battery_saver: msg(
    "Heavy work runs in the cloud on battery or when this machine runs hot, and stays here while plugged in.",
  ),
  cloud_first: msg("Heavy work runs in the cloud whenever it can."),
  ask: msg("Agents ask you before moving work to the cloud."),
  off: msg("Agents never offload. You can still send work to the cloud yourself."),
};

/**
 * A choice in the permissions menus: a wire level, or Full access, which travels as Auto plus
 * `fullAccess` so older clients never meet a level they can't read.
 */
export type ClaudeCloudPermissionChoice = ClaudeCloudPermissionLevel | "full-access";

export function claudeCloudPermissionChoice(
  level: ClaudeCloudPermissionLevel,
  fullAccess: boolean | undefined,
): ClaudeCloudPermissionChoice {
  return level === "auto" && fullAccess === true ? "full-access" : level;
}

export function claudeCloudPermissionRequest(choice: ClaudeCloudPermissionChoice): {
  readonly permissionLevel: ClaudeCloudPermissionLevel;
  readonly fullAccess: boolean;
} {
  return choice === "full-access"
    ? { permissionLevel: "auto", fullAccess: true }
    : { permissionLevel: choice, fullAccess: false };
}

/** Upstream's runtime-mode order. */
export const CLAUDE_CLOUD_PERMISSION_OPTIONS: ReadonlyArray<ClaudeCloudPermissionChoice> = [
  "approval-required",
  "auto-accept-edits",
  "auto",
  "full-access",
];

export const CLAUDE_CLOUD_PERMISSION_HINTS: Readonly<Record<ClaudeCloudPermissionChoice, string>> =
  {
    "approval-required": msg("Asks before commands and file changes"),
    "auto-accept-edits": msg("Edits run on their own; other actions ask"),
    auto: msg("Routine actions run on their own; risky ones ask"),
    "full-access": msg("Runs in Auto and Matter allows its in-sandbox prompts"),
  };

export const CLAUDE_CLOUD_PROMPT_ANSWERING_ORDER: ReadonlyArray<ClaudeCloudPromptAnswering> = [
  "allow",
  "ask",
];

export const CLAUDE_CLOUD_PROMPT_ANSWERING_LABELS: Readonly<
  Record<ClaudeCloudPromptAnswering, string>
> = {
  allow: msg("Allow automatically"),
  ask: msg("Ask me"),
};

export const CLAUDE_CLOUD_PROMPT_ANSWERING_HINTS: Readonly<
  Record<ClaudeCloudPromptAnswering, string>
> = {
  allow: msg(
    "Matter allows edits, reads and local commands itself. Each answer shows in the session.",
  ),
  ask: msg("Sessions wait until you or the chat's agent answer."),
};
