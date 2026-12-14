import type {
  ClaudeCloudOffloadPolicy,
  ClaudeCloudPermissionLevel,
  ClaudeCloudPermissionMode,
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

export const CLAUDE_CLOUD_STATE_BADGE: Readonly<
  Record<ClaudeCloudSessionState, "info" | "warning" | "outline" | "error" | "secondary">
> = {
  running: "info",
  needs_input: "warning",
  idle: "outline",
  failed: "error",
  archived: "secondary",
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

/** Upstream's runtime-mode order; Full access is listed but off, as the CLI strips it from cloud launches. */
export const CLAUDE_CLOUD_PERMISSION_OPTIONS: ReadonlyArray<
  ClaudeCloudPermissionLevel | "full-access"
> = ["approval-required", "auto-accept-edits", "auto", "full-access"];

export const CLAUDE_CLOUD_PERMISSION_HINTS: Readonly<
  Record<ClaudeCloudPermissionLevel | "full-access", string>
> = {
  "approval-required": msg("Asks before commands and file changes"),
  "auto-accept-edits": msg("Edits run on their own; other actions ask"),
  auto: msg("Routine actions run on their own; risky ones ask"),
  "full-access": msg("Not available when starting a cloud session"),
};

/** A session's reported mode in the composer's words; claude.ai can also set Plan and Don't ask. */
export const CLAUDE_CLOUD_PERMISSION_MODE_LABELS: Readonly<
  Record<ClaudeCloudPermissionMode, string | Msg>
> = {
  default: msg({ context: "permission mode, agent asks before acting" })`Supervised`,
  acceptEdits: msg("Auto-accept edits"),
  auto: msg({ context: "permission mode, provider approves routine actions" })`Auto`,
  bypassPermissions: msg("Full access"),
  plan: msg({ context: "Claude Cloud permission mode, read-only planning" })`Plan`,
  dontAsk: msg({ context: "Claude Cloud permission mode, refuses whatever would ask" })`Don't ask`,
};
