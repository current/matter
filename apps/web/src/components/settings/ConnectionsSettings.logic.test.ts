import type { AdvertisedEndpoint, DesktopUpdateState } from "@t3tools/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { ServerClientSessionRecord } from "~/environments/primary";
import {
  endpointShareHint,
  isServerNetworkAccessible,
  missingTailscaleEndpointDescription,
  resolveAdvertisedEndpointPairingUrl,
  resolveCurrentOriginPairingUrl,
  resolveLocalVersionStatusLabel,
  selectQrEndpointOption,
  sortDesktopClientSessions,
  summarizeAuthorizedClients,
  togglePairingScopeSelection,
} from "./ConnectionsSettings.logic";

describe("togglePairingScopeSelection", () => {
  it.each([
    {
      label: "adds terminal:read when terminal:operate is selected",
      current: ["orchestration:read"],
      scope: "terminal:operate",
      checked: true,
      expected: ["orchestration:read", "terminal:operate", "terminal:read"],
    },
    {
      label: "drops terminal:operate when terminal:read is cleared",
      current: ["terminal:read", "terminal:operate", "relay:read"],
      scope: "terminal:read",
      checked: false,
      expected: ["relay:read"],
    },
    {
      label: "toggles unrelated scopes on their own",
      current: ["terminal:read"],
      scope: "filesystem:read",
      checked: true,
      expected: ["terminal:read", "filesystem:read"],
    },
  ] as const)("$label", ({ current, scope, checked, expected }) => {
    expect(togglePairingScopeSelection(current, scope, checked)).toEqual(expected);
  });
});

describe("resolveCurrentOriginPairingUrl", () => {
  it.each([
    ["t3code://app/settings/connections", null],
    ["http://127.0.0.1:3774/settings", null],
    ["http://127.0.0.2:3773/settings", null],
    ["http://[::ffff:127.0.0.1]:3773/settings", null],
    ["http://0.0.0.0:3773/settings", null],
    ["http://[::]:3773/settings", null],
    ["http://[::ffff:0.0.0.0]:3773/settings", null],
    ["http://t3.localhost:3773/settings/connections", null],
    ["http://t3.localhost.:3773/settings", null],
    ["https://host.example.ts.net/settings", "https://host.example.ts.net/pair#token=abc"],
  ])("from %s", (href, expected) => {
    expect(resolveCurrentOriginPairingUrl("abc", href)).toBe(expected);
  });
});

describe("selectQrEndpointOption", () => {
  const options = [
    {
      id: "desktop-loopback:4780",
      preferenceKey: "desktop-core:loopback:http",
      qrShareable: false,
    },
    {
      id: "tailscale-ip:http://100.84.12.7:4780",
      preferenceKey: "tailscale:ip:http",
      qrShareable: true,
    },
    {
      id: "tailscale-ip:http://100.84.12.8:4780",
      preferenceKey: "tailscale:ip:http",
      qrShareable: true,
    },
    {
      id: "desktop-lan:http://192.168.1.42:4780",
      preferenceKey: "desktop-core:lan:http",
      qrShareable: true,
    },
  ];

  it("skips non-QR-shareable options in the fallback so the panel never opens on loopback", () => {
    expect(selectQrEndpointOption(options, "tailscale-ip:gone", "nope")?.id).toBe(
      "tailscale-ip:http://100.84.12.7:4780",
    );
  });
});

describe("isServerNetworkAccessible", () => {
  const served = [{ kind: "tailnet", httpBaseUrl: "https://host.example.ts.net:8443/" }] as const;
  it.each([
    { authPolicy: "remote-reachable", directEndpoints: undefined, expected: true },
    { authPolicy: "loopback-browser", directEndpoints: undefined, expected: false },
    { authPolicy: "loopback-browser", directEndpoints: served, expected: true },
  ] as const)("$authPolicy with $directEndpoints.length endpoints", (row) => {
    expect(isServerNetworkAccessible(row)).toBe(row.expected);
  });
});

describe("resolveAdvertisedEndpointPairingUrl", () => {
  const tailscaleHttpsEndpoint: AdvertisedEndpoint = {
    id: "tailscale-magicdns:https://mac.tailnet.ts.net/",
    label: "Tailscale HTTPS",
    httpBaseUrl: "https://mac.tailnet.ts.net/",
    wsBaseUrl: "wss://mac.tailnet.ts.net/",
    reachability: "private-network",
    status: "available",
    source: "desktop-addon",
    isDefault: false,
    provider: {
      id: "tailscale",
      label: "Tailscale",
      kind: "private-network",
      isAddon: true,
    },
    compatibility: {
      hostedHttpsApp: "compatible",
      desktopApp: "compatible",
    },
  };

  const lanEndpoint: AdvertisedEndpoint = {
    ...tailscaleHttpsEndpoint,
    id: "desktop-lan:http://192.168.1.20:3773",
    label: "Local network",
    httpBaseUrl: "http://192.168.1.20:3773/",
    wsBaseUrl: "ws://192.168.1.20:3773/",
    reachability: "lan",
    source: "desktop-core",
    compatibility: {
      hostedHttpsApp: "mixed-content-blocked",
      desktopApp: "compatible",
    },
  };

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("uses the direct Tailscale HTTPS pairing URL when VITE_HOSTED_APP_URL is unset or blank", () => {
    vi.stubEnv("VITE_HOSTED_APP_URL", "");
    expect(resolveAdvertisedEndpointPairingUrl(tailscaleHttpsEndpoint, "PAIRCODE")).toBe(
      "https://mac.tailnet.ts.net/pair#token=PAIRCODE",
    );

    vi.stubEnv("VITE_HOSTED_APP_URL", "   ");
    expect(resolveAdvertisedEndpointPairingUrl(tailscaleHttpsEndpoint, "PAIRCODE")).toBe(
      "https://mac.tailnet.ts.net/pair#token=PAIRCODE",
    );
  });

  it("wraps into a hosted pairing URL only when VITE_HOSTED_APP_URL is explicitly configured", () => {
    vi.stubEnv("VITE_HOSTED_APP_URL", "https://matter.example.com");
    expect(resolveAdvertisedEndpointPairingUrl(tailscaleHttpsEndpoint, "PAIRCODE")).toBe(
      "https://matter.example.com/pair?host=https%3A%2F%2Fmac.tailnet.ts.net%2F#token=PAIRCODE",
    );
  });

  it("falls back to the direct URL when VITE_HOSTED_APP_URL is invalid", () => {
    vi.stubEnv("VITE_HOSTED_APP_URL", "not-a-valid-url");
    expect(resolveAdvertisedEndpointPairingUrl(tailscaleHttpsEndpoint, "PAIRCODE")).toBe(
      "https://mac.tailnet.ts.net/pair#token=PAIRCODE",
    );
  });

  it("keeps direct pairing URLs for HTTP LAN endpoints even when VITE_HOSTED_APP_URL is set", () => {
    vi.stubEnv("VITE_HOSTED_APP_URL", "https://matter.example.com");
    expect(resolveAdvertisedEndpointPairingUrl(lanEndpoint, "PAIRCODE")).toBe(
      "http://192.168.1.20:3773/pair#token=PAIRCODE",
    );
  });

  it("describes direct Tailscale HTTPS links for Matter and Add to Home Screen", () => {
    expect(
      endpointShareHint(tailscaleHttpsEndpoint, "https://mac.tailnet.ts.net/pair#token=PAIRCODE"),
    ).toBe("Opens Matter directly · Add to Home Screen on phone");
    expect(
      endpointShareHint(
        tailscaleHttpsEndpoint,
        "https://matter.example.com/pair?host=https%3A%2F%2Fmac.tailnet.ts.net%2F#token=PAIRCODE",
      ),
    ).toBe("Opens the hosted app, no install needed");
  });
});

describe("missingTailscaleEndpointDescription", () => {
  it("asks to start Tailscale rather than enabling Network access in local-only mode", () => {
    expect(
      missingTailscaleEndpointDescription({ mode: "local-only", tailscaleServeEnabled: false }),
    ).toBe("Start Tailscale to set up HTTPS access through MagicDNS.");
    expect(missingTailscaleEndpointDescription(null)).toBe(
      "Start Tailscale to set up HTTPS access through MagicDNS.",
    );
  });
});

describe("resolveLocalVersionStatusLabel", () => {
  const baseState: DesktopUpdateState = {
    enabled: true,
    channel: "latest",
    status: "up-to-date",
    currentVersion: "0.1.16",
    hostArch: "arm64",
    appArch: "arm64",
    runningUnderArm64Translation: false,
    availableVersion: null,
    downloadedVersion: null,
    downloadPercent: null,
    checkedAt: "2026-12-17T00:00:00.000Z",
    message: null,
    errorContext: null,
    canRetry: false,
    releaseNotes: [],
    omittedReleaseCount: 0,
  };

  it.each([
    { errorContext: "check", availableVersion: null, expected: "Could not check for updates" },
    { errorContext: "download", availableVersion: null, expected: "Update failed" },
    { errorContext: "download", availableVersion: "0.1.17", expected: "Update 0.1.17 available" },
  ] as const)("labels a failed $errorContext with $availableVersion", (row) => {
    expect(
      resolveLocalVersionStatusLabel({
        ...baseState,
        status: "error",
        errorContext: row.errorContext,
        availableVersion: row.availableVersion,
        canRetry: row.availableVersion !== null,
      }),
    ).toBe(row.expected);
  });
});

describe("sortDesktopClientSessions", () => {
  it("puts the current session first, then connected ones, then newest issued", () => {
    const session = (sessionId: string, issuedAt: string, current = false, connected = false) =>
      ({ sessionId, issuedAt, current, connected }) as unknown as ServerClientSessionRecord;
    const sorted = sortDesktopClientSessions([
      session("old", "2026-01-01T00:00:00.000Z"),
      session("connected", "2026-01-02T00:00:00.000Z", false, true),
      session("new", "2026-01-03T00:00:00.000Z"),
      session("current", "2025-12-01T00:00:00.000Z", true),
    ]);
    expect(sorted.map((entry) => entry.sessionId)).toEqual(["current", "connected", "new", "old"]);
  });
});

describe("summarizeAuthorizedClients", () => {
  it("shows loading, not zero clients, until the access snapshot arrives", () => {
    expect(summarizeAuthorizedClients(null, true)).toBe("Loading…");
    expect(summarizeAuthorizedClients(null, false)).toBeNull();
    expect(summarizeAuthorizedClients({ sessions: [], links: [] }, false)).toBe("0 clients");
  });
});
