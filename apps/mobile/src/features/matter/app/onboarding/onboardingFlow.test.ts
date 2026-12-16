import { describe, expect, it } from "vite-plus/test";

import {
  evaluateWelcomeSignInAdvance,
  matterConnectMachineTone,
  resolveMatterConnectDiscoveryView,
  shouldPrioritizeConnectSection,
} from "./onboardingFlow";

describe("evaluateWelcomeSignInAdvance", () => {
  it("waits until sign-in completes and the account sheet dismisses, then advances once", () => {
    const loading = evaluateWelcomeSignInAdvance({
      isLoaded: false,
      isSignedIn: false,
      wasSignedOut: false,
      focused: true,
      accountPresented: false,
    });
    expect(loading).toEqual({ nextWasSignedOut: false, advanceToPair: false });

    const signedOut = evaluateWelcomeSignInAdvance({
      isLoaded: true,
      isSignedIn: false,
      wasSignedOut: loading.nextWasSignedOut,
      focused: true,
      accountPresented: false,
    });
    expect(signedOut).toEqual({ nextWasSignedOut: true, advanceToPair: false });

    const sheetStillOpen = evaluateWelcomeSignInAdvance({
      isLoaded: true,
      isSignedIn: true,
      wasSignedOut: signedOut.nextWasSignedOut,
      focused: true,
      accountPresented: true,
    });
    expect(sheetStillOpen).toEqual({ nextWasSignedOut: true, advanceToPair: false });

    const sheetDismissed = evaluateWelcomeSignInAdvance({
      isLoaded: true,
      isSignedIn: true,
      wasSignedOut: sheetStillOpen.nextWasSignedOut,
      focused: true,
      accountPresented: false,
    });
    expect(sheetDismissed).toEqual({ nextWasSignedOut: false, advanceToPair: true });

    const backOnWelcome = evaluateWelcomeSignInAdvance({
      isLoaded: true,
      isSignedIn: true,
      wasSignedOut: sheetDismissed.nextWasSignedOut,
      focused: true,
      accountPresented: false,
    });
    expect(backOnWelcome).toEqual({ nextWasSignedOut: false, advanceToPair: false });
  });

  it("does not advance when launching already signed in or when Welcome is unfocused", () => {
    expect(
      evaluateWelcomeSignInAdvance({
        isLoaded: true,
        isSignedIn: true,
        wasSignedOut: false,
        focused: true,
        accountPresented: false,
      }),
    ).toEqual({ nextWasSignedOut: false, advanceToPair: false });

    expect(
      evaluateWelcomeSignInAdvance({
        isLoaded: true,
        isSignedIn: true,
        wasSignedOut: true,
        focused: false,
        accountPresented: false,
      }),
    ).toEqual({ nextWasSignedOut: true, advanceToPair: false });
  });
});

describe("shouldPrioritizeConnectSection", () => {
  it("prioritizes Matter Connect only when signed in without a direct route or link target", () => {
    expect(
      shouldPrioritizeConnectSection({
        signedInToConnect: true,
        routeFor: undefined,
        routePairingUrl: "",
      }),
    ).toBe(true);
    expect(
      shouldPrioritizeConnectSection({
        signedInToConnect: false,
        routeFor: undefined,
        routePairingUrl: "",
      }),
    ).toBe(false);
    expect(
      shouldPrioritizeConnectSection({
        signedInToConnect: true,
        routeFor: "env-1",
        routePairingUrl: "",
      }),
    ).toBe(false);
    expect(
      shouldPrioritizeConnectSection({
        signedInToConnect: true,
        routeFor: undefined,
        routePairingUrl: "http://127.0.0.1:3773/pair#token=abc",
      }),
    ).toBe(false);
  });
});

describe("matterConnectMachineTone", () => {
  it("maps online, unsupported, error, and offline relay machines to status tones", () => {
    expect(matterConnectMachineTone({ availability: "online", connectionState: "available" })).toBe(
      "running",
    );
    expect(
      matterConnectMachineTone({ availability: "online", connectionState: "unsupported" }),
    ).toBe("failed");
    expect(matterConnectMachineTone({ availability: "offline", connectionState: "error" })).toBe(
      "failed",
    );
    expect(
      matterConnectMachineTone({ availability: "checking", connectionState: "available" }),
    ).toBe("offline");
  });
});

describe("resolveMatterConnectDiscoveryView", () => {
  it("selects signed-out, loading, error, empty, and list-with-error states", () => {
    expect(
      resolveMatterConnectDiscoveryView({
        isSignedIn: false,
        availableCount: 0,
        isRefreshing: true,
        hasError: true,
      }),
    ).toEqual({ kind: "signed-out" });
    expect(
      resolveMatterConnectDiscoveryView({
        isSignedIn: true,
        availableCount: 0,
        isRefreshing: true,
        hasError: false,
      }),
    ).toEqual({ kind: "loading" });
    expect(
      resolveMatterConnectDiscoveryView({
        isSignedIn: true,
        availableCount: 0,
        isRefreshing: false,
        hasError: true,
      }),
    ).toEqual({ kind: "error" });
    expect(
      resolveMatterConnectDiscoveryView({
        isSignedIn: true,
        availableCount: 0,
        isRefreshing: false,
        hasError: false,
      }),
    ).toEqual({ kind: "empty" });
    expect(
      resolveMatterConnectDiscoveryView({
        isSignedIn: true,
        availableCount: 2,
        isRefreshing: false,
        hasError: true,
      }),
    ).toEqual({ kind: "list", showDiscoveryError: true });
    expect(
      resolveMatterConnectDiscoveryView({
        isSignedIn: true,
        availableCount: 2,
        isRefreshing: true,
        hasError: true,
      }),
    ).toEqual({ kind: "list", showDiscoveryError: false });
  });
});
