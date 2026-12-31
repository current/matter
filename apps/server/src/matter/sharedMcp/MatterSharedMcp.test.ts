import { it } from "@effect/vitest";
import type { ResolvedMcpServer } from "@t3tools/contracts/agentTools";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { suggestedSharedMcpScope } from "@t3tools/shared/matterSharedMcp";
import * as Effect from "effect/Effect";
import { describe, expect } from "vite-plus/test";

import { agentTools } from "../../mcp/resolveAgentTools.ts";
import * as MatterSharedMcp from "./MatterSharedMcp.ts";

const stdio = (name: string, ...args: Array<string>): ResolvedMcpServer => ({
  name,
  transport: { type: "stdio", command: "npx", args: ["-y", ...args], env: [] },
});

const gcloud = {
  ...stdio("gcloud", "@google-cloud/gcloud-mcp"),
  toolModes: { run: "off" as const },
};
const notes = stdio("notes", "notes-mcp");
const browser = stdio("playwright", "@playwright/mcp@latest");
const threadId = ThreadId.make("thread-shared-mcp");

const routeInput = (overrides: Partial<MatterSharedMcp.SharedMcpRouteInput> = {}) => ({
  threadId,
  driver: ProviderDriverKind.make("claudeAgent"),
  credentialId: "credential-1",
  endpoint: "http://127.0.0.1:3773/mcp",
  authorizationHeader: "Bearer secret",
  tools: agentTools([gcloud, notes, browser], []),
  settings: Effect.succeed({ ...DEFAULT_SERVER_SETTINGS, matterSharedMcpEnabled: true }),
  projectRoot: Effect.succeed<string | undefined>(undefined),
  ...overrides,
});

describe("MatterSharedMcp.route", () => {
  it("suggests the machine for stateless servers, the project by default, and no sharing for a browser or a folder reader", () => {
    expect(suggestedSharedMcpScope(gcloud.transport)).toBe("machine");
    expect(suggestedSharedMcpScope(notes.transport)).toBe("project");
    // A chat's working folder may be its own worktree, which a project-wide copy never sees.
    expect(suggestedSharedMcpScope(stdio("x", "files-mcp", ".").transport)).toBe("off");
    expect(suggestedSharedMcpScope(browser.transport)).toBe("off");
  });

  it.effect("routes only what sharing allows, to the session's own credential", () =>
    Effect.gen(function* () {
      const shared = yield* MatterSharedMcp.MatterSharedMcp;
      const routed = yield* shared.route(routeInput());
      const byName = new Map(routed.servers.map((server) => [server.name, server]));
      expect(byName.get("gcloud")?.transport).toEqual({
        type: "http",
        url: "http://127.0.0.1:3773/mcp/shared/gcloud",
        headers: [{ name: "Authorization", value: "Bearer secret", sensitive: true }],
      });
      // Bot rules stay on the entry for Claude, and the shared copy enforces "off" itself.
      expect(byName.get("gcloud")?.toolModes).toEqual({ run: "off" });
      expect(shared.target(threadId, "credential-1", "gcloud")?.hiddenTools).toEqual(
        new Set(["run"]),
      );
      // A per-project server with no project folder, and a browser, keep their own copy.
      expect(byName.get("notes")).toEqual(notes);
      expect(byName.get("playwright")).toEqual(browser);
      // Another credential of the thread reaches nothing.
      expect(shared.target(threadId, "credential-2", "gcloud")).toBeUndefined();

      const withProject = yield* shared.route(
        routeInput({ projectRoot: Effect.succeed("/work/project") }),
      );
      expect(withProject.servers.find((server) => server.name === "notes")?.transport.type).toBe(
        "http",
      );

      for (const changed of [
        routeInput({ driver: ProviderDriverKind.make("opencode") }),
        routeInput({ settings: Effect.succeed(DEFAULT_SERVER_SETTINGS) }),
      ]) {
        const unchanged = yield* shared.route(changed);
        expect(unchanged).toEqual(changed.tools);
        expect(shared.target(threadId, "credential-1", "gcloud")).toBeUndefined();
      }
    }).pipe(Effect.provide(MatterSharedMcp.layer)),
  );
});
