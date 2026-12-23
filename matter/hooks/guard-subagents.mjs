#!/usr/bin/env node
// PreToolUse guard for Matter's subagent & delegation rules (matter/CONTEXT.md).
// Deterministic, 0 context tokens: optionally blocks specific provider instance IDs via
// MATTER_GUARD_DISALLOWED_PROVIDERS / MATTER_GUARD_ALLOWED_CODEX_PROVIDERS and blocks
// Sonnet/Haiku coding subagents.

import { runGuard } from "./run-guard.mjs";

const READ_ONLY_AGENT_TYPES = new Set(["Explore", "Plan", "statusline-setup"]);
const CHEAP_CLAUDE_RE = /\b(sonnet|haiku)\b/i;

function parseEnvList(name) {
  const raw = process.env[name]?.trim();
  if (!raw) return new Set();
  return new Set(
    raw
      .split(",")
      .map((entry) => entry.trim().toLowerCase())
      .filter((entry) => entry.length > 0),
  );
}

export function evaluateGuard(payload) {
  const toolName = String(payload?.tool_name ?? "");
  const input = payload?.tool_input ?? {};

  if (toolName === "delegate_task" || toolName.endsWith("__delegate_task")) {
    const provider = String(input?.target?.providerInstanceId ?? "").trim();
    const model = String(input?.target?.model ?? "").trim();
    const role = String(input?.role ?? "")
      .trim()
      .toLowerCase();

    const disallowedProviders = parseEnvList("MATTER_GUARD_DISALLOWED_PROVIDERS");
    const allowedCodexProviders = parseEnvList("MATTER_GUARD_ALLOWED_CODEX_PROVIDERS");
    const normalizedProvider = provider.toLowerCase();
    if (
      provider &&
      (disallowedProviders.has(normalizedProvider) ||
        (allowedCodexProviders.size > 0 &&
          /^codex\b/i.test(provider) &&
          !allowedCodexProviders.has(normalizedProvider)))
    ) {
      return {
        allow: false,
        reason: `Matter workflow guard: "${provider}" is disallowed for delegation in Matter (matter/CONTEXT.md).`,
      };
    }

    if (model && CHEAP_CLAUDE_RE.test(model) && role !== "research") {
      return {
        allow: false,
        reason: `Matter workflow guard: Claude coding subagents must use claude-opus-5-6, never "${model}" (matter/CONTEXT.md).`,
      };
    }
    return { allow: true };
  }

  if (toolName === "Agent") {
    const model = String(input?.model ?? "").trim();
    const subagentType = String(input?.subagent_type ?? "").trim();
    if (model && CHEAP_CLAUDE_RE.test(model) && !READ_ONLY_AGENT_TYPES.has(subagentType)) {
      return {
        allow: false,
        reason: `Matter workflow guard: Claude coding subagents must run claude-opus-5-6, never "${model}" (matter/CONTEXT.md). Omit model so the subagent inherits yours, or use delegate_task. Use subagent_type="Explore" for read-only lookups.`,
      };
    }
    return { allow: true };
  }

  return { allow: true };
}

runGuard(import.meta.filename, evaluateGuard);
