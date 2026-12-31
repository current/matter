import { useAtomValue } from "@effect/atom-react";
import { useAuth, useClerk } from "@clerk/react";
import { findErrorTraceId, thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  endDeadConnectSession,
  isEndedSession,
} from "@t3tools/client-runtime/matter/connect-session";
import { isRelayUrlMismatch, relayUrlHost } from "@t3tools/shared/relayUrl";
import {
  CloudEnvironmentLinkError,
  type CloudLinkDesiredState,
  reconcileCloudLink,
} from "@t3tools/client-runtime/cloud-link";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { useMessages, msg } from "gt-react";

import { toastManager } from "../components/ui/toast";

import { stackedThreadToast } from "../components/ui/toastHelpers";
import { relayFailureReason } from "@t3tools/client-runtime/relay";
import { relayEnvironmentDiscovery } from "../state/relay";
import {
  readEnvironmentCanConfigureRelay,
  readEnvironmentScope,
  useEnvironmentCanConfigureRelay,
} from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import { refreshManagedTunnelUsage } from "./managedRelayState";
import {
  linkEnvironment as linkEnvironmentAtom,
  unlinkEnvironment as unlinkEnvironmentAtom,
  updateEnvironmentPreferences as updateEnvironmentPreferencesAtom,
} from "./linkEnvironmentAtoms";
import { readCachedCloudLinkState, useCloudLinkState } from "./cloudLinkState";
import {
  cloudChangeReplacesLink,
  isManagedTunnelActive,
  linkedToOtherAccount,
} from "@t3tools/client-runtime/t3-connect-state";
import { resolveCloudPublicConfig, resolveRelayClerkTokenOptions } from "./publicConfig";

const isCloudEnvironmentLinkError = Schema.is(CloudEnvironmentLinkError);

export function useCloudLinkController(environmentId: EnvironmentId | null) {
  const m = useMessages();
  const { getToken, isSignedIn, userId } = useAuth();
  const clerk = useClerk();
  const refreshRelayEnvironments = useAtomCommand(relayEnvironmentDiscovery.refresh, {
    reportFailure: false,
  });
  const linkEnvironment = useAtomCommand(linkEnvironmentAtom, {
    reportFailure: false,
  });
  const unlinkEnvironment = useAtomCommand(unlinkEnvironmentAtom, {
    reportFailure: false,
  });
  const updateEnvironmentPreferences = useAtomCommand(updateEnvironmentPreferencesAtom, {
    reportFailure: false,
  });
  const cloudLinkState = useCloudLinkState(environmentId);
  const relayEnvironments = useAtomValue(relayEnvironmentDiscovery.stateValueAtom).environments;
  const relayProviderKind = environmentId
    ? relayEnvironments.get(environmentId)?.environment.endpoint.providerKind
    : undefined;
  const [operationError, setOperationError] = useState<string | null>(null);
  const [tunnelLimit, setTunnelLimit] = useState<number | null>(null);

  const reportUpdateFailure = (cause: unknown, reason?: string) => {
    const message = thrownErrorMessage(cause, m) ?? m(msg("Could not update T3 Connect access."));
    const traceId = findErrorTraceId(cause);
    console.error("[t3-connect] Could not update T3 Connect", { message, traceId, cause });
    setOperationError(
      relayFailureReason(cause, m) ??
        (traceId ? m(msg`${{ message }} Trace ID: ${{ traceId }}`) : message),
    );
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: m(msg("Could not update T3 Connect")),
        description: reason ?? relayFailureReason(cause, m) ?? message,
        ...(traceId
          ? {
              actionProps: {
                children: m(msg("Copy trace ID")),
                onClick: () => void navigator.clipboard?.writeText(traceId),
              },
              actionVariant: "outline",
            }
          : {}),
        data: { hideCopyButton: true },
      }),
    );
  };

  const configuredRelayUrl = resolveCloudPublicConfig().relayUrl;
  const linkData = cloudLinkState.data;
  const linkRevoked = linkData?.linkRevoked ?? false;
  const managedTunnelActive = linkData ? isManagedTunnelActive(linkData, relayProviderKind) : false;
  const managedTunnelOutOfSync =
    linkData !== null && !managedTunnelActive && isManagedTunnelActive(linkData, undefined);
  const otherAccount = linkedToOtherAccount(linkData, userId);
  const publishAgentActivity = !otherAccount && (linkData?.publishAgentActivity ?? false);
  const holdWebhooksWhileOffline = !otherAccount && (linkData?.holdWebhooksWhileOffline ?? false);
  const linked = !linkRevoked && (cloudLinkState.data?.linked ?? false);
  const relayMismatch =
    linked && isRelayUrlMismatch(linkData?.relayUrl ?? null, configuredRelayUrl);
  const linkedRelayHost = relayMismatch ? relayUrlHost(linkData?.relayUrl) : null;
  const configuredRelayHost = relayMismatch ? relayUrlHost(configuredRelayUrl) : null;
  const canConfigureRelay = useEnvironmentCanConfigureRelay(environmentId);
  const needsRelayConfiguration = (desired: CloudLinkDesiredState) =>
    !canConfigureRelay &&
    linkData !== null &&
    cloudChangeReplacesLink(linkData, relayProviderKind, desired, configuredRelayUrl, userId);

  const reconcileCloudState = async (
    desired: CloudLinkDesiredState,
    /** This client is connected through the tunnel that `desired` removes. */
    throughTunnel = false,
    onTunnelLimit?: (limit: number) => void,
  ): Promise<boolean> => {
    setOperationError(null);
    setTunnelLimit(null);
    const target = cloudLinkState.target;
    if (!target) {
      reportUpdateFailure(new Error(m(msg("Choose an environment first."))));
      return false;
    }
    const change = await reconcileCloudLink(
      {
        environmentId: target.environmentId,
        desired,
        relayProviderKind,
        throughTunnel,
        accountId: userId,
        relayUrl: configuredRelayUrl,
      },
      {
        resolve: m,
        hasScope: (scope) => readEnvironmentScope(target.environmentId, scope),
        canConfigureRelay: () => readEnvironmentCanConfigureRelay(target.environmentId),
        readState: () => readCachedCloudLinkState(target),
        refreshState: cloudLinkState.refresh,
        readClerkToken: () => getToken(resolveRelayClerkTokenOptions()),
        link: linkEnvironment,
        unlink: unlinkEnvironment,
        updatePreferences: updateEnvironmentPreferences,
        refreshRelayEnvironments,
        onTunnelsChanged: refreshManagedTunnelUsage,
      },
    );
    // The caller shows an upgrade prompt instead of an error.
    if (change.kind === "tunnel-limit") {
      setTunnelLimit(change.maxTunnels);
      onTunnelLimit?.(change.maxTunnels);
    } else if (
      change.kind === "failed" &&
      !(isCloudEnvironmentLinkError(change.cause) && change.cause.declined) &&
      // Matter: signing out says why by itself, in place of Clerk's session error.
      !(isEndedSession(change.cause) && (await endDeadConnectSession(clerk)))
    ) {
      reportUpdateFailure(change.cause, change.reason === undefined ? undefined : m(change.reason));
    }
    return change.kind === "saved";
  };

  return {
    isSignedIn,
    linkState: cloudLinkState,
    linked,
    linkRevoked,
    otherAccount,
    relayMismatch,
    linkedRelayHost,
    configuredRelayHost,
    managedTunnelActive,
    managedTunnelOutOfSync,
    publishAgentActivity,
    holdWebhooksWhileOffline,
    operationError,
    tunnelLimit,
    needsRelayConfiguration,
    reconcileCloudState,
  };
}
