import { useAtomValue } from "@effect/atom-react";
import { useAuth, useClerk } from "@clerk/react";
import { findErrorTraceId, thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  endDeadConnectSession,
  isEndedSession,
} from "@t3tools/client-runtime/matter/connect-session";
import { isRelayUrlMismatch, relayUrlHost } from "@t3tools/shared/relayUrl";
import { type CloudLinkDesiredState, reconcileCloudLink } from "@t3tools/client-runtime/cloud-link";
import { useState } from "react";
import { useMessages, msg } from "gt-react";

import { toastManager } from "../components/ui/toast";

import { stackedThreadToast } from "../components/ui/toastHelpers";
import { withinConnectStep } from "./connectDeadline.matter";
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
<<<<<<< refs/up/ours
import { resolveCloudPublicConfig, resolveRelayClerkTokenOptions } from "./publicConfig";
import { cloudChangeReplacesLink, isManagedTunnelActive } from "./t3ConnectState";

export interface CloudLinkDesiredState {
  readonly managedTunnel: boolean;
  readonly publish: boolean;
  readonly holdWebhooksWhileOffline?: boolean;
}

const isManagedRelayRequestFailedError = Schema.is(ManagedRelay.ManagedRelayRequestFailedError);
const isManagedRelayClientError = Schema.is(ManagedRelay.ManagedRelayClientError);

/** The account's tunnel cap when the relay refused a new tunnel for being at it. */
function tunnelLimitFromLinkFailure(cause: unknown): number | null {
  if (!isCloudEnvironmentLinkError(cause)) return null;
  const relayCause = cause.cause;
  if (!isManagedRelayRequestFailedError(relayCause)) return null;
  return relayCause.relayError?._tag === "RelayEnvironmentLinkLimitExceededError"
    ? relayCause.relayError.maxTunnels
    : null;
}
||||||| refs/up/base
import { resolveRelayClerkTokenOptions } from "./publicConfig";
import { cloudChangeReplacesLink, isManagedTunnelActive } from "./t3ConnectState";

export interface CloudLinkDesiredState {
  readonly managedTunnel: boolean;
  readonly publish: boolean;
  readonly holdWebhooksWhileOffline?: boolean;
}

const isManagedRelayRequestFailedError = Schema.is(ManagedRelay.ManagedRelayRequestFailedError);
const isManagedRelayClientError = Schema.is(ManagedRelay.ManagedRelayClientError);

/** The account's tunnel cap when the relay refused a new tunnel for being at it. */
function tunnelLimitFromLinkFailure(cause: unknown): number | null {
  if (!isCloudEnvironmentLinkError(cause)) return null;
  const relayCause = cause.cause;
  if (!isManagedRelayRequestFailedError(relayCause)) return null;
  return relayCause.relayError?._tag === "RelayEnvironmentLinkLimitExceededError"
    ? relayCause.relayError.maxTunnels
    : null;
}
=======
import {
  cloudChangeReplacesLink,
  isManagedTunnelActive,
} from "@t3tools/client-runtime/t3-connect-state";
import { resolveRelayClerkTokenOptions } from "./publicConfig";
>>>>>>> refs/up/theirs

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
  // Matter: the server refuses to link over another account, whose choices don't carry over either.
  const isOtherAccount = (state: typeof linkData) =>
    Boolean(userId && state?.linked && state.cloudUserId && state.cloudUserId !== userId);
  const otherAccount = isOtherAccount(linkData);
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
    ((otherAccount && (desired.managedTunnel || desired.publish)) ||
      cloudChangeReplacesLink(linkData, relayProviderKind, desired, configuredRelayUrl));

  const reconcileCloudState = async (
    desired: CloudLinkDesiredState,
<<<<<<< refs/up/ours
    onTunnelLimit?: (limit: number) => void,
||||||| refs/up/base
  const reconcileCloudState = async (desired: CloudLinkDesiredState): Promise<boolean> => {
=======
    /** This client is connected through the tunnel that `desired` removes. */
    throughTunnel = false,
>>>>>>> refs/up/theirs
  ): Promise<boolean> => {
    setOperationError(null);
    setTunnelLimit(null);
    const target = cloudLinkState.target;
    if (!target) {
      reportUpdateFailure(new Error(m(msg("Choose an environment first."))));
      return false;
    }
<<<<<<< refs/up/ours
    const environmentId = target.environmentId;
    const canManageLink = () => {
      if (
        !readEnvironmentScope(environmentId, AuthRelayReadScope) ||
        !readEnvironmentScope(environmentId, AuthRelayWriteScope)
      ) {
        reportUpdateFailure(
          new Error(
            m(msg("This connection needs permission to view and manage T3 Connect settings.")),
          ),
        );
        return false;
      }
      return true;
    };
    const readLinkState = () => {
      const state = readCachedCloudLinkState(target);
      if (state === null) {
        reportUpdateFailure(
          new Error(m(msg("Wait until the current T3 Connect settings can be read."))),
        );
      }
      return state;
    };
    if (!canManageLink()) return false;
    const wantsLink = desired.managedTunnel || desired.publish;
    if (wantsLink && readLinkState() === null) return false;
    const tokenResult = await settlePromise(() =>
      withinConnectStep(getToken(resolveRelayClerkTokenOptions()), () => {
        throw new Error(m(msg("T3 Connect timed out. Try again.")));
      }),
    );
    if (!canManageLink()) return false;

    // A failed mutation may have partially applied, so refresh server state on every exit.
    if (!wantsLink) {
      const currentLinkState = readCachedCloudLinkState(target);
      const unlinkMismatch = isRelayUrlMismatch(
        currentLinkState?.relayUrl ?? null,
        configuredRelayUrl,
      );
      // Unlink needs no relay token; failed token reads must still allow it.
      const unlinkResult = await unlinkEnvironment({
        target,
        // Matter: only the account that linked it can take it off the relay.
        clerkToken:
          tokenResult._tag === "Success" && !isOtherAccount(currentLinkState)
            ? (tokenResult.value ?? null)
            : null,
        ...(unlinkMismatch ? { linkedRelayUrl: currentLinkState?.relayUrl ?? null } : {}),
      });
      refreshManagedTunnelUsage();
      if (unlinkResult._tag === "Failure") {
        if (!isAtomCommandInterrupted(unlinkResult)) {
          const cause = squashAtomCommandFailure(unlinkResult);
          // Only the relay delete fails with a relay error, and it runs after the local unlink.
          const relayKeptLink =
            isCloudEnvironmentLinkError(cause) && isManagedRelayClientError(cause.cause);
          reportUpdateFailure(
            cause,
            relayKeptLink
              ? m(msg("Disconnected here, but T3 Connect still lists it. Remove it in Account."))
              : undefined,
          );
        }
        cloudLinkState.refresh();
        await refreshRelayEnvironments();
        return false;
      }
    } else {
      const currentLinkState = readLinkState();
      if (currentLinkState === null) return false;
      if (tokenResult._tag === "Failure") {
        const cause = squashAtomCommandFailure(tokenResult);
        // Matter: signing out says why by itself, in place of Clerk's session error.
        if (!isEndedSession(cause) || !(await endDeadConnectSession(clerk))) {
          reportUpdateFailure(cause);
        }
        return false;
      }
      const clerkToken = tokenResult.value;
      if (!clerkToken) {
        reportUpdateFailure(new Error(m(msg("Sign in to T3 Connect before enabling this."))));
        return false;
      }
      const currentRelayMismatch = isRelayUrlMismatch(
        currentLinkState.relayUrl,
        configuredRelayUrl,
      );
      const linkedToOtherAccount = isOtherAccount(currentLinkState);
      if (
        linkedToOtherAccount ||
        cloudChangeReplacesLink(currentLinkState, relayProviderKind, desired, configuredRelayUrl)
      ) {
        if (!readEnvironmentCanConfigureRelay(environmentId)) {
          reportUpdateFailure(
            new Error(
              m(
                msg(
                  "This connection needs the relay configuration permission to configure T3 Connect.",
                ),
              ),
            ),
          );
          return false;
        }
        // Clear a stale binding to another relay or account locally before linking.
        if (currentLinkState.linked && (currentRelayMismatch || linkedToOtherAccount)) {
          const unlinkResult = await unlinkEnvironment({
            target,
            clerkToken: null,
            linkedRelayUrl: currentLinkState.relayUrl,
          });
          if (unlinkResult._tag === "Failure") {
            if (!isAtomCommandInterrupted(unlinkResult)) {
              reportUpdateFailure(squashAtomCommandFailure(unlinkResult));
            }
            cloudLinkState.refresh();
            return false;
          }
        }
        const linkResult = await linkEnvironment({
          target,
          clerkToken,
          mode: desired.managedTunnel ? "managed" : "publish_only",
        });
        // Any link attempt can change the account's tunnel count.
        refreshManagedTunnelUsage();
        if (linkResult._tag === "Failure") {
          if (!isAtomCommandInterrupted(linkResult)) {
            const cause = squashAtomCommandFailure(linkResult);
            // The caller shows an upgrade prompt instead of an error.
            const limit = tunnelLimitFromLinkFailure(cause);
            if (limit !== null) {
              setTunnelLimit(limit);
              onTunnelLimit?.(limit);
            } else if (!isCloudEnvironmentLinkError(cause) || !cause.declined) {
              reportUpdateFailure(cause);
            }
          }
          cloudLinkState.refresh();
          return false;
        }
      }
      if (!canManageLink() || readLinkState() === null) {
        cloudLinkState.refresh();
        return false;
      }
      const prefResult = await updateEnvironmentPreferences({
        target,
        publishAgentActivity: desired.publish,
        ...(desired.holdWebhooksWhileOffline === undefined
          ? {}
          : { holdWebhooksWhileOffline: desired.holdWebhooksWhileOffline }),
      });
      if (prefResult._tag === "Failure") {
        if (!isAtomCommandInterrupted(prefResult)) {
          reportUpdateFailure(squashAtomCommandFailure(prefResult));
        }
        cloudLinkState.refresh();
        return false;
      }
||||||| refs/up/base
    const environmentId = target.environmentId;
    const canManageLink = () => {
      if (
        !readEnvironmentScope(environmentId, AuthRelayReadScope) ||
        !readEnvironmentScope(environmentId, AuthRelayWriteScope)
      ) {
        reportUpdateFailure(
          new Error(
            m(msg("This connection needs permission to view and manage T3 Connect settings.")),
          ),
        );
        return false;
      }
      return true;
    };
    const readLinkState = () => {
      const state = readCachedCloudLinkState(target);
      if (state === null) {
        reportUpdateFailure(
          new Error(m(msg("Wait until the current T3 Connect settings can be read."))),
        );
      }
      return state;
    };
    if (!canManageLink()) return false;
    const wantsLink = desired.managedTunnel || desired.publish;
    if (wantsLink && readLinkState() === null) return false;
    const tokenResult = await settlePromise(() => getToken(resolveRelayClerkTokenOptions()));
    if (!canManageLink()) return false;

    // A failed mutation may have partially applied, so refresh server state on every exit.
    if (!wantsLink) {
      // Unlink needs no relay token; failed token reads must still allow it.
      const unlinkResult = await unlinkEnvironment({
        target,
        clerkToken: tokenResult._tag === "Success" ? (tokenResult.value ?? null) : null,
      });
      refreshManagedTunnelUsage();
      if (unlinkResult._tag === "Failure") {
        if (!isAtomCommandInterrupted(unlinkResult)) {
          const cause = squashAtomCommandFailure(unlinkResult);
          // Only the relay delete fails with a relay error, and it runs after the local unlink.
          const relayKeptLink =
            isCloudEnvironmentLinkError(cause) && isManagedRelayClientError(cause.cause);
          reportUpdateFailure(
            cause,
            relayKeptLink
              ? m(msg("Disconnected here, but T3 Connect still lists it. Remove it in Account."))
              : undefined,
          );
        }
        cloudLinkState.refresh();
        await refreshRelayEnvironments();
        return false;
      }
    } else {
      const currentLinkState = readLinkState();
      if (currentLinkState === null) return false;
      if (tokenResult._tag === "Failure") {
        reportUpdateFailure(squashAtomCommandFailure(tokenResult));
        return false;
      }
      const clerkToken = tokenResult.value;
      if (!clerkToken) {
        reportUpdateFailure(new Error(m(msg("Sign in to T3 Connect before enabling this."))));
        return false;
      }
      if (cloudChangeReplacesLink(currentLinkState, relayProviderKind, desired)) {
        if (!readEnvironmentCanConfigureRelay(environmentId)) {
          reportUpdateFailure(
            new Error(
              m(
                msg(
                  "This connection needs the relay configuration permission to configure T3 Connect.",
                ),
              ),
            ),
          );
          return false;
        }
        const linkResult = await linkEnvironment({
          target,
          clerkToken,
          mode: desired.managedTunnel ? "managed" : "publish_only",
        });
        // Any link attempt can change the account's tunnel count.
        refreshManagedTunnelUsage();
        if (linkResult._tag === "Failure") {
          if (!isAtomCommandInterrupted(linkResult)) {
            const cause = squashAtomCommandFailure(linkResult);
            // The caller shows an upgrade prompt instead of an error.
            const limit = tunnelLimitFromLinkFailure(cause);
            if (limit === null) reportUpdateFailure(cause);
            else setTunnelLimit(limit);
          }
          cloudLinkState.refresh();
          return false;
        }
      }
      if (!canManageLink() || readLinkState() === null) {
        cloudLinkState.refresh();
        return false;
      }
      const prefResult = await updateEnvironmentPreferences({
        target,
        publishAgentActivity: desired.publish,
        ...(desired.holdWebhooksWhileOffline === undefined
          ? {}
          : { holdWebhooksWhileOffline: desired.holdWebhooksWhileOffline }),
      });
      if (prefResult._tag === "Failure") {
        if (!isAtomCommandInterrupted(prefResult)) {
          reportUpdateFailure(squashAtomCommandFailure(prefResult));
        }
        cloudLinkState.refresh();
        return false;
      }
=======
    const change = await reconcileCloudLink(
      { environmentId: target.environmentId, desired, relayProviderKind, throughTunnel },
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
    if (change.kind === "tunnel-limit") setTunnelLimit(change.maxTunnels);
    else if (change.kind === "failed") {
      reportUpdateFailure(change.cause, change.reason === undefined ? undefined : m(change.reason));
>>>>>>> refs/up/theirs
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
