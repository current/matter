import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";

import type { MatterStatusTone } from "../ui/MStatusDot";

/**
 * Decides whether Welcome should automatically advance to Pair after a user signs in to Matter
 * Connect. Only a signed-out → signed-in transition advances, and only after the account sheet has
 * dismissed, so returning from Pair while already signed in never loops.
 */
export function evaluateWelcomeSignInAdvance(input: {
  readonly isLoaded: boolean;
  readonly isSignedIn: boolean;
  readonly wasSignedOut: boolean;
  readonly focused: boolean;
  readonly accountPresented: boolean;
}): { readonly nextWasSignedOut: boolean; readonly advanceToPair: boolean } {
  if (input.isLoaded && !input.isSignedIn) {
    return { nextWasSignedOut: true, advanceToPair: false };
  }
  if (input.isSignedIn && input.wasSignedOut && input.focused && !input.accountPresented) {
    return { nextWasSignedOut: false, advanceToPair: true };
  }
  return { nextWasSignedOut: input.wasSignedOut, advanceToPair: false };
}

/**
 * When signed in to Matter Connect without an explicit pairing target (`routeFor` or a prefilled
 * link), Matter Connect machines appear above the QR scanner and the camera waits for a tap.
 */
export function shouldPrioritizeConnectSection(input: {
  readonly signedInToConnect: boolean;
  readonly routeFor: string | undefined;
  readonly routePairingUrl: string;
}): boolean {
  return (
    input.signedInToConnect &&
    input.routeFor === undefined &&
    input.routePairingUrl.trim().length === 0
  );
}

export function matterConnectMachineTone(input: {
  readonly availability: "checking" | "online" | "offline" | "error";
  readonly connectionState: EnvironmentConnectionPhase;
}): MatterStatusTone {
  const unsupported = input.connectionState === "unsupported";
  if (input.availability === "online" && !unsupported) return "running";
  if (unsupported || input.connectionState === "error") return "failed";
  return "offline";
}

export type MatterConnectDiscoveryView =
  | { readonly kind: "signed-out" }
  | { readonly kind: "list"; readonly showDiscoveryError: boolean }
  | { readonly kind: "loading" }
  | { readonly kind: "error" }
  | { readonly kind: "empty" };

export function resolveMatterConnectDiscoveryView(input: {
  readonly isSignedIn: boolean;
  readonly availableCount: number;
  readonly isRefreshing: boolean;
  readonly hasError: boolean;
}): MatterConnectDiscoveryView {
  if (!input.isSignedIn) return { kind: "signed-out" };
  if (input.availableCount > 0) {
    return { kind: "list", showDiscoveryError: input.hasError && !input.isRefreshing };
  }
  if (input.isRefreshing) return { kind: "loading" };
  if (input.hasError) return { kind: "error" };
  return { kind: "empty" };
}
