import {
  AuthRelayReadScope,
  AuthRelayWriteScope,
  AuthAdministrativeClientScopes,
  AuthRelayConfigureScope,
} from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { EnvironmentCloudLinkStateResult } from "@t3tools/contracts/environmentHttp";
import { ManagedRelay } from "@t3tools/client-runtime/relay";
import {
  RelayEnvironmentLinkLimitExceededError,
  type RelayManagedEndpointProviderKind,
} from "@t3tools/contracts/relay";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useLayoutEffect } from "react";
import { describe, expect, it, vi } from "vite-plus/test";

import { act, render } from "../../test/render";

const testState = vi.hoisted(() => ({
  scopes: new Set<string>(),
  userId: "account-1",
  snapshot: null as EnvironmentCloudLinkStateResult | null,
  renderedSnapshot: null as EnvironmentCloudLinkStateResult | null,
  relayProviderKind: null as RelayManagedEndpointProviderKind | null,
  configuredRelayUrl: null as string | null,
  getToken: vi.fn<() => Promise<string | null>>(),
  link: vi.fn(),
  unlink: vi.fn(),
  preferences: vi.fn(),
  refreshDiscovery: vi.fn(),
  refreshLink: vi.fn(),
  toast: vi.fn(),
}));

vi.mock(import("@effect/atom-react"), async (original) => ({
  ...(await original()),
  useAtomValue: (() => ({
    environments: new Map(
      testState.relayProviderKind === null
        ? []
        : [
            [
              "service",
              { environment: { endpoint: { providerKind: testState.relayProviderKind } } },
            ],
          ],
    ),
  })) as never,
}));
vi.mock(import("@clerk/react"), async (original) => ({
  ...(await original()),
  useAuth: (() => ({
    getToken: testState.getToken,
    isSignedIn: true,
    userId: testState.userId,
  })) as never,
  useClerk: (() => ({})) as never,
}));
vi.mock(import("../components/ui/toast"), async (original) => {
  const actual = await original();
  return { ...actual, toastManager: { ...actual.toastManager, add: testState.toast } as never };
});
vi.mock(import("../state/relay"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    relayEnvironmentDiscovery: {
      ...actual.relayEnvironmentDiscovery,
      refresh: testState.refreshDiscovery,
    } as never,
  };
});
vi.mock(import("../state/session"), async (original) => ({
  ...(await original()),
  readEnvironmentScope: (_environmentId, scope) => testState.scopes.has(scope),
  readEnvironmentCanConfigureRelay: () => testState.scopes.has(AuthRelayConfigureScope),
}));
vi.mock(import("../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((command: unknown) => command) as never,
}));
vi.mock(import("./linkEnvironmentAtoms"), async (original) => ({
  ...(await original()),
  linkEnvironment: testState.link as never,
  unlinkEnvironment: testState.unlink as never,
  updateEnvironmentPreferences: testState.preferences as never,
}));
vi.mock(import("./cloudLinkState"), async (original) => ({
  ...(await original()),
  readCachedCloudLinkState: () => testState.snapshot,
  useCloudLinkState: ((environmentId: EnvironmentId | null) => ({
    target: environmentId === null ? null : { environmentId },
    data: testState.renderedSnapshot,
    error: null,
    isPending: false,
    refresh: testState.refreshLink,
  })) as never,
}));
vi.mock(import("./publicConfig"), async (original) => ({
  ...(await original()),
  resolveCloudPublicConfig: () => ({
    clerkPublishableKey: "pk_test_example",
    clerkJwtTemplate: "t3-relay",
    relayUrl: testState.configuredRelayUrl,
    relayTracing: { tracesUrl: null, tracesDataset: null, tracesToken: null },
  }),
  resolveRelayClerkTokenOptions: () => ({}) as never,
}));

import {
  CloudEnvironmentLinkError,
  type CloudLinkDesiredState,
} from "@t3tools/client-runtime/cloud-link";
import { useCloudLinkController } from "./useCloudLinkController";

const target = { environmentId: EnvironmentId.make("service") };
const linkedState: EnvironmentCloudLinkStateResult = {
  linked: true,
  cloudUserId: "account-1",
  relayUrl: "https://relay.example.com",
  relayIssuer: "https://relay.example.com",
  managedTunnelActive: true,
  publishAgentActivity: false,
};

type Controller = ReturnType<typeof useCloudLinkController>;

function ControllerProbe({ onRender }: { onRender: (controller: Controller) => void }) {
  const value = useCloudLinkController(target.environmentId);
  useLayoutEffect(() => {
    onRender(value);
  });
  return null;
}

async function mountController() {
  let controller: Controller | null = null;
  const screen = await render(
    <ControllerProbe
      onRender={(value) => {
        controller = value;
      }}
    />,
  );
  return Object.assign(screen, {
    // Object.assign would copy a getter's value once, so read the latest render through a function.
    controller: () => controller,
    async reconcile(desired: CloudLinkDesiredState) {
      let succeeded = false;
      await act(async () => {
        if (controller === null) throw new Error("Controller is not mounted.");
        succeeded = await controller.reconcileCloudState(desired);
      });
      return succeeded;
    },
  });
}

function expectNoMutations() {
  expect(testState.link).not.toHaveBeenCalled();
  expect(testState.unlink).not.toHaveBeenCalled();
  expect(testState.preferences).not.toHaveBeenCalled();
}

function setup() {
  testState.scopes = new Set(AuthAdministrativeClientScopes);
  testState.snapshot = linkedState;
  testState.renderedSnapshot = linkedState;
  testState.relayProviderKind = null;
  testState.configuredRelayUrl = "https://relay.example.com";
  testState.getToken.mockReset().mockResolvedValue("clerk-token");
  for (const command of [
    testState.link,
    testState.unlink,
    testState.preferences,
    testState.refreshDiscovery,
  ]) {
    command.mockReset().mockResolvedValue(AsyncResult.success({}));
  }
  testState.refreshLink.mockReset();
  testState.toast.mockReset();
  return vi.spyOn(console, "error").mockImplementation(() => undefined);
}

describe("useCloudLinkController", () => {
  it.each([AuthRelayReadScope, AuthRelayWriteScope])(
    "does not mutate without %s, even with a cached link snapshot",
    async (scope) => {
      using _setup = setup();
      await using screen = await mountController();
      testState.scopes.delete(scope);

      expect(await screen.reconcile({ managedTunnel: true, publish: true })).toBe(false);
      expect(testState.getToken).not.toHaveBeenCalled();
      expectNoMutations();
    },
  );

  it("does not interpret unavailable link state as an unlinked environment", async () => {
    using _setup = setup();
    testState.snapshot = null;
    await using screen = await mountController();

    expect(await screen.reconcile({ managedTunnel: false, publish: true })).toBe(false);
    expect(testState.getToken).not.toHaveBeenCalled();
    expectNoMutations();
  });

  it("still lets an authorized user unlink when the cloud token is unavailable", async () => {
    using _setup = setup();
    await using screen = await mountController();
    testState.getToken.mockRejectedValueOnce(new Error("Cloud sign-in unavailable"));

    expect(await screen.reconcile({ managedTunnel: false, publish: false })).toBe(true);
    expect(testState.unlink).toHaveBeenCalledExactlyOnceWith({ target, clerkToken: null });
    expect(testState.link).not.toHaveBeenCalled();
    expect(testState.preferences).not.toHaveBeenCalled();
  });

  it("reports a relay tunnel cap refusal as tunnelLimit instead of an error", async () => {
    using _setup = setup();
    testState.snapshot = { ...linkedState, linked: false, managedTunnelActive: false };
    testState.link.mockResolvedValueOnce(
      AsyncResult.failure(
        Cause.fail(
          new CloudEnvironmentLinkError({
            message: "environment-links failed",
            cause: new ManagedRelay.ManagedRelayRequestFailedError({
              action: "link relay environment",
              cause: null,
              relayError: new RelayEnvironmentLinkLimitExceededError({
                code: "environment_link_limit_exceeded",
                maxTunnels: 3,
                traceId: "trace-1",
              }),
            }),
          }),
        ),
      ),
    );
    await using screen = await mountController();

    expect(await screen.reconcile({ managedTunnel: true, publish: false })).toBe(false);
    expect(screen.controller()?.tunnelLimit).toBe(3);
    expect(screen.controller()?.operationError).toBeNull();
    expect(testState.toast).not.toHaveBeenCalled();
  });

  it("detects relay mismatch and unlinks locally before relinking onto the configured relay", async () => {
    using _setup = setup();
    testState.configuredRelayUrl = "https://connect.example.com";
    testState.snapshot = { ...linkedState, relayUrl: "https://relay.t3.codes" };
    testState.renderedSnapshot = testState.snapshot;
    const callOrder: string[] = [];
    testState.unlink.mockImplementation(async () => {
      callOrder.push("unlink");
      return AsyncResult.success({});
    });
    testState.link.mockImplementation(async () => {
      callOrder.push("link");
      return AsyncResult.success({});
    });
    testState.preferences.mockImplementation(async () => {
      callOrder.push("preferences");
      return AsyncResult.success({});
    });
    await using screen = await mountController();

    expect(screen.controller()?.relayMismatch).toBe(true);
    expect(screen.controller()?.linkedRelayHost).toBe("relay.t3.codes");
    expect(screen.controller()?.configuredRelayHost).toBe("connect.example.com");

    expect(await screen.reconcile({ managedTunnel: true, publish: true })).toBe(true);
    expect(callOrder).toEqual(["unlink", "link", "preferences"]);
    expect(testState.unlink).toHaveBeenCalledExactlyOnceWith({
      target,
      clerkToken: null,
      linkedRelayUrl: "https://relay.t3.codes",
    });
    expect(testState.link).toHaveBeenCalledExactlyOnceWith({
      target,
      clerkToken: "clerk-token",
      mode: "managed",
    });
    expect(testState.preferences).toHaveBeenCalledExactlyOnceWith({
      target,
      publishAgentActivity: true,
    });
  });

  it("takes the computer off another account before linking it, and stops if that fails", async () => {
    using _setup = setup();
    using _account = { [Symbol.dispose]: () => void (testState.userId = "account-1") };
    testState.userId = "account-2";
    testState.snapshot = { ...linkedState, publishAgentActivity: true };
    testState.renderedSnapshot = testState.snapshot;
    testState.unlink.mockResolvedValueOnce(AsyncResult.failure(Cause.fail(new Error("offline"))));
    await using screen = await mountController();

    expect(screen.controller()?.otherAccount).toBe(true);
    expect(screen.controller()?.publishAgentActivity).toBe(false);
    expect(await screen.reconcile({ managedTunnel: true, publish: false })).toBe(false);
    expect(testState.link).not.toHaveBeenCalled();

    expect(await screen.reconcile({ managedTunnel: true, publish: false })).toBe(true);
    expect(testState.unlink).toHaveBeenLastCalledWith({
      target,
      clerkToken: null,
      linkedRelayUrl: linkedState.relayUrl,
    });
    expect(testState.link).toHaveBeenCalledOnce();
  });

  it("passes linkedRelayUrl when unlinking a mismatched relay", async () => {
    using _setup = setup();
    testState.configuredRelayUrl = "https://connect.example.com";
    testState.snapshot = { ...linkedState, relayUrl: "https://relay.t3.codes" };
    testState.renderedSnapshot = testState.snapshot;
    await using screen = await mountController();

    expect(await screen.reconcile({ managedTunnel: false, publish: false })).toBe(true);
    expect(testState.unlink).toHaveBeenCalledExactlyOnceWith({
      target,
      clerkToken: "clerk-token",
      linkedRelayUrl: "https://relay.t3.codes",
    });
    expect(testState.link).not.toHaveBeenCalled();
  });
});
