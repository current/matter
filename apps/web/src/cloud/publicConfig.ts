import {
  clerkFrontendApiHostnameFromPublishableKey,
  relayClerkTokenOptions,
} from "@t3tools/shared/relayAuth";
import type { TelemetryTier } from "@t3tools/contracts/settings";
import { makeConsent } from "@t3tools/shared/relayTracing";
import { normalizeSecureRelayUrl } from "@t3tools/shared/relayUrl";
import * as Schema from "effect/Schema";

export class CloudPublicConfigMissingError extends Schema.TaggedError<CloudPublicConfigMissingError>()(
  "CloudPublicConfigMissingError",
  {
    key: Schema.Literal("T3CODE_CLERK_JWT_TEMPLATE"),
  },
) {
  override get message(): string {
    return `${this.key} is not configured.`;
  }
}

export interface CloudPublicConfig {
  readonly clerkPublishableKey: string | null;
  readonly clerkJwtTemplate: string | null;
  readonly relayUrl: string | null;
  readonly relayTracing: {
    readonly tracesUrl: string | null;
    readonly tracesDataset: string | null;
    readonly tracesToken: string | null;
  };
}

export function trimNonEmpty(value: string | undefined): string | null {
  return value?.trim() || null;
}

function normalizeSecureUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function resolveConnectConfig() {
  const clerkPublishableKey = trimNonEmpty(import.meta.env.VITE_CLERK_PUBLISHABLE_KEY);
  const clerkJwtTemplate = trimNonEmpty(import.meta.env.VITE_CLERK_JWT_TEMPLATE);
  const relayUrl = trimNonEmpty(import.meta.env.VITE_T3CODE_RELAY_URL);

  // Keep each deployment's Clerk identity and relay together, even with a partial override.
  if (!clerkPublishableKey && !clerkJwtTemplate && !relayUrl && typeof window !== "undefined") {
    const bundled = window.desktopBridge?.connectConfig;
    if (bundled) return bundled;
  }
  return { clerkPublishableKey, clerkJwtTemplate, relayUrl };
}

export function resolveCloudPublicConfig(): CloudPublicConfig {
  const { clerkPublishableKey, clerkJwtTemplate, relayUrl } = resolveConnectConfig();
  return {
    clerkPublishableKey,
    clerkJwtTemplate,
    relayUrl: normalizeSecureRelayUrl(relayUrl ?? ""),
    relayTracing: {
      tracesUrl: normalizeSecureUrl(
        (import.meta.env.VITE_RELAY_OTLP_TRACES_URL as string | undefined) ?? "",
      ),
      tracesDataset: trimNonEmpty(
        import.meta.env.VITE_RELAY_OTLP_TRACES_DATASET as string | undefined,
      ),
      tracesToken: trimNonEmpty(import.meta.env.VITE_RELAY_OTLP_TRACES_TOKEN as string | undefined),
    },
  };
}

// Matter sends no T3 telemetry, so consent is never given and no tier is ever above `off`.
export const relayTracingConsent = makeConsent(() => false);
export const getClientTelemetryTier = (): TelemetryTier => "off";
export const getClientLabs = (): ReadonlyArray<string> => [];
export function setServerRelayTelemetry(_allowed: boolean | null): void {}

export function relayTelemetryEnabled(): boolean | null {
  return false;
}

export function resolveRelayTracingConfig(): {
  readonly tracesUrl: string;
  readonly tracesDataset: string;
  readonly tracesToken: string;
} | null {
  return null;
}

/** The build carries Connect, even on a page that can't sign in to it. */
export function hasConnectDeployment(config = resolveCloudPublicConfig()): boolean {
  return Boolean(config.clerkPublishableKey && config.clerkJwtTemplate && config.relayUrl);
}

// The address the relay gives a linked computer. It is under the production domain, but Clerk
// refuses it there: a stranger's computer serves that page.
const COMPUTER_ADDRESS = /^matter-[0-9a-f]{16}\./u;

export function hasCloudPublicConfig(config = resolveCloudPublicConfig()): boolean {
  if (!config.clerkPublishableKey || !hasConnectDeployment(config)) return false;

  // Electron has its own auth runtime; development keys also support private browser origins.
  if (
    typeof window === "undefined" ||
    window.desktopBridge !== undefined ||
    !config.clerkPublishableKey.startsWith("pk_live_")
  ) {
    return true;
  }

  try {
    // Custom Frontend API hosts use clerk.<production domain>.
    const domain = clerkFrontendApiHostnameFromPublishableKey(config.clerkPublishableKey).replace(
      /^clerk\./u,
      "",
    );
    const { hostname, protocol, port } = window.location;
    return (
      protocol === "https:" &&
      port === "" &&
      !COMPUTER_ADDRESS.test(hostname) &&
      (hostname === domain || hostname.endsWith(`.${domain}`))
    );
  } catch {
    return false;
  }
}

export function resolveRelayClerkTokenOptions() {
  const { clerkJwtTemplate } = resolveCloudPublicConfig();
  if (!clerkJwtTemplate) {
    throw new CloudPublicConfigMissingError({ key: "T3CODE_CLERK_JWT_TEMPLATE" });
  }
  return relayClerkTokenOptions(clerkJwtTemplate);
}
