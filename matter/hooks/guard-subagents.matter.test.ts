import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { evaluateGuard } from "./guard-subagents.mjs";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("matter/hooks/guard-subagents", () => {
  it("blocks configured disallowed and non-allowlisted Codex provider IDs in delegate_task", () => {
    vi.stubEnv("MATTER_GUARD_DISALLOWED_PROVIDERS", "codex,codex-secondary,claude-secondary");
    vi.stubEnv("MATTER_GUARD_ALLOWED_CODEX_PROVIDERS", "codex-primary");
    for (const providerInstanceId of ["codex", "codex-secondary", "claude-secondary"]) {
      const res = evaluateGuard({
        tool_name: "mcp__t3-code__delegate_task",
        tool_input: { target: { providerInstanceId }, role: "implementation" },
      });
      expect(res.allow).toBe(false);
    }
  });

  it("allows an allowlisted Codex instance and defaults open when no env override is set", () => {
    vi.stubEnv("MATTER_GUARD_ALLOWED_CODEX_PROVIDERS", "codex-primary");
    const allowed = evaluateGuard({
      tool_name: "mcp__t3-code__delegate_task",
      tool_input: { target: { providerInstanceId: "codex-primary" }, role: "research" },
    });
    expect(allowed.allow).toBe(true);

    vi.unstubAllEnvs();
    const unconfigured = evaluateGuard({
      tool_name: "mcp__t3-code__delegate_task",
      tool_input: { target: { providerInstanceId: "codex" }, role: "research" },
    });
    expect(unconfigured.allow).toBe(true);
  });

  it("allows Antigravity, by instance or driver", () => {
    for (const target of [
      { providerInstanceId: "antigravity", model: "gemini-4-neon" },
      { providerInstanceId: "agy-work", driverKind: "antigravity" },
    ]) {
      const res = evaluateGuard({
        tool_name: "mcp__t3-code__delegate_task",
        tool_input: { target, role: "implementation" },
      });
      expect(res.allow).toBe(true);
    }
  });

  it("blocks Sonnet and Haiku coding subagents in delegate_task and Agent", () => {
    expect(
      evaluateGuard({
        tool_name: "mcp__t3-code__delegate_task",
        tool_input: {
          target: { providerInstanceId: "claudeAgent", model: "claude-sonnet-5-5" },
          role: "implementation",
        },
      }).allow,
    ).toBe(false);

    expect(
      evaluateGuard({
        tool_name: "Agent",
        tool_input: { model: "sonnet", prompt: "edit files" },
      }).allow,
    ).toBe(false);

    expect(
      evaluateGuard({
        tool_name: "Agent",
        tool_input: { model: "haiku", subagent_type: "general-purpose", prompt: "edit files" },
      }).allow,
    ).toBe(false);
  });

  it("allows Opus and read-only research/Explore subagents", () => {
    expect(
      evaluateGuard({
        tool_name: "mcp__t3-code__delegate_task",
        tool_input: {
          target: { providerInstanceId: "claude-secondary", model: "claude-opus-5-6" },
          role: "implementation",
        },
      }).allow,
    ).toBe(true);

    expect(
      evaluateGuard({
        tool_name: "mcp__t3-code__delegate_task",
        tool_input: {
          target: { providerInstanceId: "claudeAgent", model: "claude-sonnet-5-5" },
          role: "research",
        },
      }).allow,
    ).toBe(true);

    expect(
      evaluateGuard({
        tool_name: "Agent",
        tool_input: { model: "sonnet", subagent_type: "Explore", prompt: "search files" },
      }).allow,
    ).toBe(true);
  });
});
