import {
  BearerConnectionProfile,
  BearerConnectionTarget,
} from "@t3tools/client-runtime/connection";
import { EnvironmentId, type EnvironmentCloudLinkStateResult } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { useCloudLinkState } from "~/cloud/cloudLinkState";
import { AppAtomRegistryProvider } from "~/rpc/atomRegistry";
import type { EnvironmentPresentation } from "~/state/environments";
import { render } from "../../../test/render";
import { CloudLinkRow, SavedBackendListRow } from "./SavedEnvironmentRows";

const server = vi.hoisted(() => ({
  managedTunnelActive: false,
  started: 0,
  interrupted: 0,
  answer: Promise.resolve(),
}));

function setup() {
  server.managedTunnelActive = false;
  server.started = 0;
  server.interrupted = 0;
  server.answer = Promise.resolve();
}

vi.mock(import("~/connection/runtime"), async (original) => {
  const { Atom } = await import("effect/reactivity");
  const Layer = await import("effect/Layer");
  return { ...(await original()), connectionAtomRuntime: Atom.runtime(Layer.empty) as never };
});
vi.mock(import("~/cloud/linkEnvironment"), async (original) => {
  const Effect = await import("effect/Effect");
  return {
    ...(await original()),
    readCloudLinkState: () =>
      Effect.gen(function* () {
        server.started += 1;
        yield* Effect.promise(() => server.answer);
        return {
          linked: true,
          cloudUserId: "account-1",
          relayUrl: "https://relay.example.com",
          relayIssuer: "https://relay.example.com",
          managedTunnelActive: server.managedTunnelActive,
          publishAgentActivity: false,
        } satisfies EnvironmentCloudLinkStateResult;
      }).pipe(
        Effect.onInterrupt(() =>
          Effect.sync(() => {
            server.interrupted += 1;
          }),
        ),
      ),
  };
});
vi.mock(import("~/cloud/publicConfig"), async (original) => ({
  ...(await original()),
  hasCloudPublicConfig: () => true,
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  readEnvironmentScope: () => true,
  useEnvironmentScope: () => true,
  useEnvironmentCanConfigureRelay: () => true,
  usePreparedConnection: (() => Option.none()) as never,
}));
vi.mock(import("@clerk/react"), async (original) => ({
  ...(await original()),
  useAuth: (() => ({ getToken: async () => null, isSignedIn: true })) as never,
  useClerk: (() => ({})) as never,
}));
vi.mock(import("../clerk/useT3ConnectAuthPrompt"), async (original) => ({
  ...(await original()),
  useT3ConnectAuthPrompt: (() => ({ openAuthPrompt: () => {} })) as never,
}));

/** Stands in for the onboarding dialog, which reads the same link state from app start. */
function OnboardingReader({ environmentId }: { readonly environmentId: EnvironmentId }) {
  return useCloudLinkState(environmentId).data === null ? null : <p>Startup read done</p>;
}

function AccessRow({ environmentId }: { readonly environmentId: EnvironmentId }) {
  return (
    <AppAtomRegistryProvider>
      <CloudLinkRow
        environmentId={environmentId}
        canReadRelay
        canManageRelay
        connectDeviceApproval={null}
      />
    </AppAtomRegistryProvider>
  );
}

describe("CloudLinkRow", () => {
  it("shows a tunnel that started after the app's first read", async () => {
    setup();
    const environmentId = EnvironmentId.make("tunnel-after-startup");
    await using onboarding = await render(
      <AppAtomRegistryProvider>
        <OnboardingReader environmentId={environmentId} />
      </AppAtomRegistryProvider>,
    );
    await expect.element(onboarding.getByText("Startup read done")).toBeVisible();

    server.managedTunnelActive = true;
    await using screen = await render(<AccessRow environmentId={environmentId} />);

    await expect.element(screen.getByRole("switch", { name: "Enable T3 Connect" })).toBeChecked();
    expect(server.started).toBe(2);
  });

  it("leaves a first read that is still running to answer", async () => {
    setup();
    let answer = () => {};
    server.answer = new Promise((resolve) => {
      answer = resolve;
    });
    server.managedTunnelActive = true;
    await using screen = await render(
      <AccessRow environmentId={EnvironmentId.make("still-reading")} />,
    );
    const toggle = screen.getByRole("switch", { name: "Enable T3 Connect" });
    await expect.element(toggle).toBeDisabled();

    answer();
    await expect.element(toggle).toBeChecked();
    expect(server).toMatchObject({ started: 1, interrupted: 0 });
  });
});

const LONG_ADDRESS = `https://${"very-long-machine-name.".repeat(6)}tail1234.ts.net/`;

function connectedEnvironment(): EnvironmentPresentation {
  const environmentId = EnvironmentId.make("long-address");
  return {
    environmentId,
    label: "Desk",
    displayUrl: LONG_ADDRESS,
    relayManaged: false,
    entry: {
      target: new BearerConnectionTarget({ environmentId, label: "Desk", connectionId: "direct" }),
      profile: Option.some(
        new BearerConnectionProfile({
          connectionId: "direct",
          environmentId,
          label: "Desk",
          httpBaseUrl: LONG_ADDRESS,
          wsBaseUrl: LONG_ADDRESS.replace(/^http/, "ws"),
        }),
      ),
      alternateRoutes: [],
      enabled: true,
    },
    connection: { phase: "connected", error: null, traceId: null },
    serverConfig: null,
    refusedRouteIds: [],
  };
}

function textRect(root: Element, text: string): DOMRect {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const start = node.textContent?.indexOf(text) ?? -1;
    if (start === -1) continue;
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, start + text.length);
    return range.getBoundingClientRect();
  }
  throw new Error(`No text node contains "${text}"`);
}

describe("SavedBackendListRow", () => {
  it("keeps the status readable when a long address truncates in a narrow row", async () => {
    await using screen = await render(
      <AppAtomRegistryProvider>
        <div style={{ width: 400 }}>
          <SavedBackendListRow
            environment={connectedEnvironment()}
            removingEnvironmentId={null}
            onSetEnabled={() => {}}
            onRemove={() => {}}
            onAddRoute={() => {}}
          />
        </div>
      </AppAtomRegistryProvider>,
    );
    const trigger = screen.container.querySelector('[data-environment-status="connected"]');
    if (!trigger) throw new Error("No connection status in the row");
    expect(trigger.textContent).toContain(" · Connected");

    const box = trigger.getBoundingClientRect();
    const status = textRect(trigger, "Connected");
    expect(status.width).toBeGreaterThan(0);
    expect(status.left).toBeGreaterThanOrEqual(box.left);
    expect(status.right).toBeLessThanOrEqual(box.right);
    const clipped = [trigger, ...trigger.querySelectorAll("*")].some(
      (element) => element.scrollWidth > element.clientWidth,
    );
    expect(clipped, "the address truncates").toBe(true);
  });
});
