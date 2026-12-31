import type { DesktopUpdateState } from "@t3tools/contracts/ipc";
import type { AdvertisedEndpoint } from "@t3tools/contracts/remoteAccess";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  endpointShareHint,
  isServerNetworkAccessible,
  missingTailscaleEndpointDescription,
  resolveAdvertisedEndpointPairingUrl,
  resolveLocalVersionStatusLabel,
} from "./ConnectionsSettings.logic";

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
