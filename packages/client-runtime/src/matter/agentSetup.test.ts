import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { expect, it } from "vite-plus/test";

import { agentSetupNeed, type SetupAgent } from "./agentSetup.ts";

const agent = (driver: string, state: "ready" | "signedOut" | "missing" | "checking") =>
  ({
    instanceId: ProviderInstanceId.make(driver),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: state === "ready" || state === "signedOut",
    status: state === "ready" ? "ready" : state === "checking" ? "warning" : "error",
    auth: {
      status:
        state === "ready" ? "authenticated" : state === "signedOut" ? "unauthenticated" : "unknown",
    },
  }) satisfies SetupAgent;

it("holds a message back only when its agent cannot take it", () => {
  const need = (state: Parameters<typeof agent>[1]) =>
    agentSetupNeed({ selected: agent("codex", state), agents: [] })?.kind ?? null;
  expect(need("ready")).toBeNull();
  expect(need("checking")).toBeNull();
  expect(need("signedOut")).toBe("signIn");
  expect(need("missing")).toBe("install");
});

it("offers the agents already on the computer, Claude and Codex first", () => {
  const agents = [
    agent("cursor", "signedOut"),
    agent("codex", "signedOut"),
    agent("claudeAgent", "signedOut"),
    agent("antigravity", "missing"),
    { ...agent("grok", "signedOut"), enabled: false },
  ];
  expect(agentSetupNeed({ selected: null, agents })).toMatchObject({
    kind: "none",
    agents: [{ driver: "claudeAgent" }, { driver: "codex" }, { driver: "cursor" }],
  });
});
