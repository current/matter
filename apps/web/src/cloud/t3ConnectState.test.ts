import type { EnvironmentCloudLinkStateResult } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { cloudChangeReplacesLink } from "./t3ConnectState";

function linkState(input: {
  readonly linked: boolean;
  readonly tunnel: boolean;
  readonly revoked?: boolean;
  readonly relayUrl?: string | null;
}): EnvironmentCloudLinkStateResult {
  return {
    linked: input.linked,
    cloudUserId: input.linked ? "user" : null,
    relayUrl:
      input.relayUrl !== undefined
        ? input.relayUrl
        : input.linked
          ? "https://relay.example.test"
          : null,
    relayIssuer: null,
    managedTunnelActive: input.tunnel,
    publishAgentActivity: input.linked,
    linkRevoked: input.revoked ?? false,
  };
}

describe("cloudChangeReplacesLink", () => {
  it.each([
    {
      name: "linking a tunnel",
      state: { linked: false, tunnel: false },
      tunnel: true,
      publish: false,
      expected: true,
    },
    {
      name: "repairing a revoked link",
      state: { linked: true, tunnel: true, revoked: true },
      tunnel: true,
      publish: true,
      expected: true,
    },
    {
      name: "dropping the tunnel but keeping publish",
      state: { linked: true, tunnel: true },
      tunnel: false,
      publish: true,
      expected: true,
    },
    {
      name: "unlinking",
      state: { linked: true, tunnel: true },
      tunnel: false,
      publish: false,
      expected: false,
    },
    {
      name: "toggling publish on a tunnel link",
      state: { linked: true, tunnel: true },
      tunnel: true,
      publish: false,
      expected: false,
    },
    {
      name: "keeping tunnel on a mismatched relay",
      state: { linked: true, tunnel: true, relayUrl: "https://relay.t3.codes" },
      configuredRelayUrl: "https://connect.christopherdahl.dev",
      tunnel: true,
      publish: false,
      expected: true,
    },
    {
      name: "toggling publish on a mismatched relay",
      state: { linked: true, tunnel: true, relayUrl: "https://relay.t3.codes" },
      configuredRelayUrl: "https://connect.christopherdahl.dev",
      tunnel: true,
      publish: true,
      expected: true,
    },
    {
      name: "unlinking from a mismatched relay does not require relinking",
      state: { linked: true, tunnel: true, relayUrl: "https://relay.t3.codes" },
      configuredRelayUrl: "https://connect.christopherdahl.dev",
      tunnel: false,
      publish: false,
      expected: false,
    },
    {
      name: "keeping tunnel when normalized relay origins match",
      state: { linked: true, tunnel: true, relayUrl: "https://connect.christopherdahl.dev/" },
      configuredRelayUrl: "https://CONNECT.CHRISTOPHERDAHL.DEV",
      tunnel: true,
      publish: false,
      expected: false,
    },
  ])("$name → $expected", ({ state, configuredRelayUrl, tunnel, publish, expected }) => {
    expect(
      cloudChangeReplacesLink(
        linkState(state),
        undefined,
        { managedTunnel: tunnel, publish },
        configuredRelayUrl,
      ),
    ).toBe(expected);
  });
});
