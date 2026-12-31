import type { MatterBotConnectionsState } from "@t3tools/contracts/matterBotConnections";
import { describe, expect, it } from "vite-plus/test";

import { botMcpProviderInfo, botModelChangePreview } from "./matterBotGrantsCopy.ts";

const connections: MatterBotConnectionsState = {
  perTool: true,
  unlistedToolsAsk: true,
  servers: ["docs", "tasks", "disabled", "news"].map((name) => ({
    name,
    enabled: name !== "disabled",
    summary: "",
  })),
  connections: ["docs", "tasks", "disabled", "removed", "news"].map((server) => ({
    server,
    updatedAt: "",
    tools: [
      {
        name: "edit",
        mode: server === "docs" || server === "news" ? "ask" : "off",
        readOnly: false,
      },
    ],
    listError: server === "docs" ? "auth" : null,
    ...(server === "docs" ? { listErrorKind: "sign_in" as const } : {}),
  })),
};

describe("bot model switch preview", () => {
  it("reflects active host-managed connector execution for Pi and Muse and preserves saved-only copy on legacy hosts", () => {
    for (const driver of ["pi", "muse"]) {
      const input = {
        driver,
        hasMainChat: true,
        gmail: [{ mode: "read" as const, sessionOnly: true }],
      };
      expect(botMcpProviderInfo(driver).savedOnly).toBe(false);
      expect(
        botMcpProviderInfo(driver, undefined, { ...connections, hostManagedConnectors: true })
          .savedOnly,
      ).toBe(false);
      const activePreview = botModelChangePreview({
        ...input,
        connections: { ...connections, hostManagedConnectors: true },
      }).lines.join(" ");
      expect(activePreview).toContain("host connector runtime");
      expect(activePreview).toContain("per-tool");
      expect(activePreview).not.toContain("doesn’t receive host MCP servers");
      expect(activePreview).toContain("original account");

      const legacyConnections: MatterBotConnectionsState = {
        ...connections,
        perTool: false,
        hostManagedConnectors: false,
      };
      expect(botMcpProviderInfo(driver, undefined, legacyConnections).savedOnly).toBe(true);
      const legacyPreview = botModelChangePreview({
        ...input,
        connections: legacyConnections,
      }).lines.join(" ");
      expect(legacyPreview).toContain("doesn’t receive host MCP servers");
      expect(legacyPreview).not.toMatch(/whole MCP servers|docs, tasks|Unlisted tools/);
      const unknown = botModelChangePreview({ ...input, connections: null }).lines.join(" ");
      expect(unknown).toContain("per-tool rules");
      expect(unknown).toContain("host connector runtime");
    }
    expect(botMcpProviderInfo("grok").savedOnly).toBe(true);
  });

  it("preserves whole-server exclusions alongside transport and version limits", () => {
    const preview = (driver: string) =>
      botModelChangePreview({ driver, hasMainChat: false, connections, gmail: [] }).lines.join(" ");
    for (const driver of ["kiro", "fx", "acpRegistry"]) {
      const acp = preview(driver);
      expect(acp).toContain("docs, tasks");
      expect(acp).toMatch(/HTTP.*command servers.*gateway.*URL servers/);
    }
    expect(preview("opencode")).toMatch(/docs, tasks.*1\.x.*2\.x.*external/);
    expect(preview("cursor")).not.toMatch(/ACP|external|unknown/);
  });

  it("warns about independent Antigravity servers even without a host grant", () => {
    const input = { driver: "antigravity", hasMainChat: false, gmail: [] };
    const empty = botModelChangePreview({
      ...input,
      connections: { ...connections, connections: [] },
    }).lines.join(" ");
    expect(empty).toContain("no host MCP grants");
    expect(empty).toContain("own profile and plugins");
    const attached = botModelChangePreview({ ...input, connections }).lines.join(" ");
    expect(attached).toContain("docs, tasks");
    expect(attached).toContain("own profile and plugins");
    expect(attached).not.toContain("without HTTP support");
  });

  it("only excludes enabled grants with Off rules or a pending sign-in on whole-server drivers", () => {
    const input = { connections, hasMainChat: true, gmail: null };
    const whole = botModelChangePreview({ ...input, driver: "cursor" }).lines.join(" ");
    expect(whole).toContain("docs, tasks");
    expect(whole).not.toMatch(/news|disabled|removed/);
    expect(whole).toContain("Unlisted tools follow");
    const individual = botModelChangePreview({ ...input, driver: "claudeAgent" }).lines.join(" ");
    expect(individual).toContain("per-tool");
    expect(individual).not.toContain("docs, tasks");
    expect(individual).toContain("Unlisted tools follow");
    const restored = botModelChangePreview({
      ...input,
      driver: "codex",
      connections: { ...connections, perTool: false, unlistedToolsAsk: false },
    }).lines.join(" ");
    expect(restored).toContain("Off hides only that tool");
    expect(restored).toContain("Unlisted tools ask first");
  });

  it("waits for a main chat turn that still owns the provider, including a pending approval", () => {
    const input = { connections, driver: "codex", hasMainChat: true, gmail: null };
    expect(botModelChangePreview({ ...input, switchingRunStatus: "waiting" }).waiting).toBe(true);
    expect(botModelChangePreview({ ...input, switchingRunStatus: "queued" }).waiting).toBe(false);
  });

  it("distinguishes hidden access from empty grants and separates session and host Gmail even on another instance of the same driver", () => {
    const input = { driver: "codex", hasMainChat: true };
    const unknown = botModelChangePreview({ ...input, connections: null, gmail: null }).lines.join(
      " ",
    );
    expect(unknown).toContain("Connected servers are unknown");
    expect(unknown).toContain("Gmail access is unknown");
    const granted = botModelChangePreview({
      ...input,
      connections,
      gmail: [
        { mode: "read", sessionOnly: true },
        { mode: "send", sessionOnly: false },
      ],
    }).lines.join(" ");
    expect(granted).toContain("original account");
    expect(granted).toContain("on the host");
    const none = botModelChangePreview({
      ...input,
      connections,
      gmail: [{ mode: "off", sessionOnly: true }],
    }).lines.join(" ");
    expect(none).toContain("no Gmail grants");
    expect(none).not.toContain("original account");
  });
});
