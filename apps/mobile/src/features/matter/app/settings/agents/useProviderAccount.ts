import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { isManagedDriverAllowed } from "@t3tools/contracts/managedPolicy";
import type { ProviderAuthResponse } from "@t3tools/contracts/providerSetup";
import type { ServerProvider } from "@t3tools/contracts/server";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";

import { mSource as m } from "gt-react-native";
import { tryOpenExternalUrl } from "../../../../../lib/openExternalUrl";
import { environmentPresentations } from "../../../../../state/presentation";
import { useEnvironmentQuery } from "../../../../../state/query";
import { serverEnvironment } from "../../../../../state/server";
import { useAtomCommand } from "../../../../../state/use-atom-command";
import { CLAUDE_DRIVER } from "../../../../settings/claude-accounts";
import type { SettingsTarget } from "../../../../settings/settings-environment-filter";

/** Whether the app can sign a provider in or out itself. */
export function canManageProvider(provider: ServerProvider) {
  return Boolean(
    provider.setup?.canAuthenticate || (provider.driver === "acpRegistry" && provider.installed),
  );
}

/** Claude has no in-app sign-in; each account is its own instance on a signed-in config folder. */
export function isClaudeConfigAccount(provider: ServerProvider) {
  return provider.driver === CLAUDE_DRIVER && !canManageProvider(provider);
}

/** A machine's providers its managed policy allows; the rest can't run or sign in. */
export function useMachineProviders(environment: SettingsTarget | undefined) {
  const providersByEnvironment = useAtomValue(environmentPresentations.providersByEnvironmentAtom);
  if (environment === undefined) return [];
  return (providersByEnvironment.get(environment.environmentId) ?? []).filter((provider) =>
    isManagedDriverAllowed(environment.serverConfig.managedPolicy, provider.driver),
  );
}

/**
 * One provider account's sign-in state and actions on a machine, as the classic Providers page
 * runs them: one command at a time, failures kept as a message.
 */
export function useProviderAccount(environment: SettingsTarget, provider: ServerProvider) {
  const gt = useGT();
  const environmentId = environment.environmentId;
  const instanceId = provider.instanceId;
  const target = { environmentId, input: { instanceId } };
  const auth = useEnvironmentQuery(serverEnvironment.providerAuthState(target));
  const options = { reportFailure: false, reportDefect: false };
  const start = useAtomCommand(serverEnvironment.startProviderAuth, options);
  const respond = useAtomCommand(serverEnvironment.respondProviderAuth, options);
  const complete = useAtomCommand(serverEnvironment.completeProviderAuth, options);
  const cancel = useAtomCommand(serverEnvironment.cancelProviderAuth, options);
  const logout = useAtomCommand(serverEnvironment.logoutProviderAuth, options);
  const removeMethodCommand = useAtomCommand(serverEnvironment.removeProviderAuthMethod, options);
  const canRemoveMethod = useAtomValue(
    serverEnvironment.removeProviderAuthMethod.permissionAtom(environmentId),
  );
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const state = auth.data;
  const interaction = state?.interaction ?? null;
  /** Changes with each prompt, so text typed for an older one is dropped. */
  const interactionKey = `${state?.flowId ?? ""}:${interaction?.id ?? ""}`;
  const active =
    state?.phase === "starting" || state?.phase === "waiting" || state?.phase === "verifying";
  const signedIn =
    provider.auth.status === "authenticated" ||
    (provider.auth.status === "unknown" && state?.phase === "succeeded");
  const isDiscovering =
    provider.driver === "acpRegistry" &&
    !active &&
    !signedIn &&
    !auth.error &&
    state?.methods === undefined;
  const needsExternalSetup =
    !active &&
    !signedIn &&
    (provider.setup?.canAuthenticate === false ||
      (provider.driver === "acpRegistry" && state?.methods?.length === 0));
  const url =
    interaction?.type === "browser" || interaction?.type === "deviceCode"
      ? interaction.url
      : (state?.authorizationUrl ?? null);
  const disabled = pending || auth.error !== null || isDiscovering;
  const name = provider.displayName ?? provider.driver;
  const email = signedIn && !active && provider.enabled ? provider.auth.email?.trim() : undefined;
  const methods = state?.methods ?? [];
  const canSignIn =
    !active &&
    !needsExternalSetup &&
    provider.setup?.canAuthenticate !== false &&
    provider.enabled &&
    provider.installed;
  const signInDisabled = disabled || state === null;
  const canSignOut = Boolean(
    !active && signedIn && (provider.auth.canLogout ?? provider.setup?.canAuthenticate),
  );
  const showCallback =
    url !== null && (interaction?.type === "browser" ? interaction.acceptsCallback : !interaction);
  const usesCredentials =
    provider.driver === "antigravity" &&
    (provider.auth.type === "gemini-api-key" || provider.auth.type === "agent-platform");
  const status =
    active || state?.phase === "failed" || state?.phase === "cancelled"
      ? state.message
      : !provider.enabled
        ? gt`Turned off`
        : signedIn
          ? gt`Signed in`
          : isDiscovering
            ? gt`Discovering sign-in methods…`
            : needsExternalSetup
              ? gt`No in-app sign-in advertised. Follow the provider's docs to finish setup.`
              : !provider.installed
                ? gt`Not installed`
                : usesCredentials
                  ? gt`Connect to load models`
                  : gt`Not signed in`;
  const removableMethods = methods.filter((method) => method.canRemove);

  async function run(command: () => Promise<AtomCommandResult<unknown, unknown>>) {
    if (pendingRef.current) return false;
    pendingRef.current = true;
    setPending(true);
    setError(null);
    const result = await command();
    pendingRef.current = false;
    setPending(false);
    if (result._tag === "Success") return true;
    if (!isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(
        failure instanceof Error
          ? (errorDisplayMessage(failure, m) ?? failure.message)
          : gt`Could not update provider sign-in.`,
      );
    }
    return false;
  }
  function send(response: ProviderAuthResponse) {
    const flowId = state?.flowId;
    if (!flowId || !interaction) return Promise.resolve(false);
    return run(() =>
      respond({
        environmentId,
        input: { instanceId, flowId, interactionId: interaction.id, response },
      }),
    );
  }

  return {
    name,
    status,
    email,
    pending,
    error: error ?? auth.error,
    state,
    interaction,
    interactionKey,
    active,
    signedIn,
    needsExternalSetup,
    url,
    disabled,
    methods,
    removableMethods,
    canRemoveMethod,
    canSignIn,
    signInDisabled,
    canSignOut,
    showCallback,
    usesCredentials,
    documentationUrl: needsExternalSetup ? provider.setup?.documentationUrl : undefined,
    startSignIn: (methodId?: string) => {
      if (signInDisabled) return;
      void run(() => start(methodId ? { environmentId, input: { instanceId, methodId } } : target));
    },
    cancelSignIn: () => {
      const flowId = state?.flowId;
      if (!flowId) return;
      void run(() => cancel({ environmentId, input: { instanceId, flowId } }));
    },
    signOut: () => void run(() => logout(target)),
    removeMethod: (methodId: string) => {
      if (signInDisabled || active || !canRemoveMethod) return;
      if (!removableMethods.some((method) => method.id === methodId)) return;
      void run(() => removeMethodCommand({ environmentId, input: { instanceId, methodId } }));
    },
    sendTerminal: (text: string) => send({ type: "terminal", data: `${text}\r` }),
    sendCredentials: (values: Record<string, string>) => send({ type: "credentials", values }),
    completeCallback: (callbackUrl: string) => {
      const flowId = state?.flowId;
      if (!flowId) return Promise.resolve(false);
      return run(() => complete({ environmentId, input: { instanceId, flowId, callbackUrl } }));
    },
    openSignInPage: async () => {
      if (url === null) return;
      const needsConsent = interaction?.type === "browser" && interaction.requiresConsent;
      if (needsConsent && !(await send({ type: "browser", action: "accept" }))) return;
      const opened = await tryOpenExternalUrl(url, "provider-auth").catch(() => false);
      if (!opened) setError(gt`Could not open the sign-in page.`);
    },
    openDocs: () => {
      const docs = provider.setup?.documentationUrl;
      if (!docs) return;
      void tryOpenExternalUrl(docs).then((opened) => {
        if (!opened) setError(gt`Could not open the provider docs.`);
      });
    },
  };
}
