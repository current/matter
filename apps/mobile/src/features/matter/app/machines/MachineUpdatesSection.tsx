import { useAtom, useAtomValue } from "@effect/atom-react";
import { managedUpdatesDenial } from "@t3tools/client-runtime/contract-labels";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { serverUpdateFailureText } from "@t3tools/client-runtime/state/server";
import {
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  type EnvironmentId,
  type ServerProvider,
} from "@t3tools/contracts";
import { sessionPermissionsUnavailableMessage } from "@t3tools/shared/authScopeOptions";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { ProviderIcon } from "../../../../components/ProviderIcon";
import * as Dialog from "../../../../components/ui/Dialog";
import { m } from "../../../../i18n/messages";
import { tryOpenExternalUrl } from "../../../../lib/openExternalUrl";
import { appAtomRegistry } from "../../../../state/atom-registry";
import {
  describeOutdatedServer,
  serverEnvironment,
  updateOutdatedServer,
} from "../../../../state/server";
import {
  environmentSession,
  readEnvironmentScope,
  useEnvironmentScope,
} from "../../../../state/session";
import { useAtomCommand } from "../../../../state/use-atom-command";
import {
  canMaintainEnvironment,
  canUpdateEnvironmentProvider,
  supportsEnvironmentUpdate,
} from "../../../settings/environment-maintenance";
import {
  environmentReleaseCheckAtom,
  releaseCheckError,
  releaseCheckValue,
} from "../../../settings/environmentUpdateCheck";
import { errorHaptic, successHaptic } from "../ui/haptics";
import { MButton } from "../ui/MButton";
import { MRow, MSection } from "../ui/MList";
import { MText } from "../ui/MText";

/** The section footer under an update: what's happening, or what went wrong, in red. */
function StatusFooter(props: { readonly text: string | null; readonly error?: boolean }) {
  if (props.text === null) return null;
  return (
    <MText
      variant="footnote"
      color={props.error ? "red" : "secondaryLabel"}
      selectable
      accessibilityLiveRegion="polite"
      style={styles.footer}
    >
      {props.text}
    </MText>
  );
}

/**
 * Matter on that machine: its version, checking for and installing an update, and the providers'
 * CLIs with their own updates. A machine too old for this app gets the update-required flow.
 */
export function MachineUpdatesSections(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly connected: boolean;
  readonly outdated: boolean;
}) {
  return props.outdated ? (
    <OutdatedServerSection environmentId={props.environmentId} label={props.label} />
  ) : (
    <ServerSections {...props} />
  );
}

function ServerSections(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly connected: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { environmentId, connected } = props;
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const session = useAtomValue(environmentSession.sessionStateValueAtom(environmentId));
  const sessionResult = useAtomValue(environmentSession.sessionStateAtom(environmentId));
  const updateState = useAtomValue(serverEnvironment.updateStateAtom(environmentId));
  const updateServer = useAtomCommand(serverEnvironment.updateServer);
  const updateProvider = useAtomCommand(serverEnvironment.updateProvider);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders);
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const [pending, setPending] = useState<string | null>(null);
  const pendingRef = useRef(false);
  const [error, setError] = useState<{ readonly scope: string; readonly text: string } | null>(
    null,
  );
  const [notice, setNotice] = useState<{ readonly scope: string; readonly text: string } | null>(
    null,
  );
  const [releaseCheck, checkRelease] = useAtom(environmentReleaseCheckAtom(environmentId), {
    mode: "promiseExit",
  });
  const release = releaseCheckValue(releaseCheck);

  const allowed =
    !AsyncResult.isFailure(sessionResult) && canMaintainEnvironment(session, connected);
  const running = updateState.status === "running";
  const providerBusy =
    config?.providers.some(
      (provider) =>
        provider.updateState?.status === "running" || provider.updateState?.status === "queued",
    ) ?? false;
  const busy = !connected || pending !== null || running || providerBusy;
  const disabled = !allowed || busy;
  const version = config?.environment.serverVersion;
  const checkedRelease = release?.fromVersion === version ? release : null;
  const capabilities = config?.environment.capabilities;
  const managedPolicy = config?.managedPolicy;
  const updatesDenial = managedUpdatesDenial(managedPolicy, messages);

  async function run(scope: "server" | "providers", label: string, action: () => Promise<void>) {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(label);
    setError(null);
    setNotice(null);
    const result = await settlePromise(action);
    pendingRef.current = false;
    setPending(null);
    if (AsyncResult.isFailure(result)) {
      const cause = squashAtomCommandFailure(result);
      errorHaptic();
      setError({
        scope,
        text:
          cause instanceof Error
            ? (errorDisplayMessage(cause, m) ?? cause.message)
            : gt("The action could not be completed. Try again."),
      });
    }
  }

  const requestServerUpdate = () => {
    const targetVersion = checkedRelease?.targetVersion;
    if (disabled || !targetVersion || !capabilities || !supportsEnvironmentUpdate(capabilities))
      return;
    Dialog.alert(
      gt("Update {environment}?", { environment: props.label }),
      capabilities.serverSelfUpdate === "desktop-managed"
        ? gt(
            "Install {product} {version}. The desktop app will close and relaunch. Running threads may be interrupted.",
            { product: "T3 Code", version: targetVersion },
          )
        : gt(
            "Install {product} {version}. The server will restart and reconnect. Running threads may be interrupted.",
            { product: "T3 Code", version: targetVersion },
          ),
      [
        { text: gt("Cancel"), style: "cancel" },
        {
          text: gt("Update", { $context: "verb, install an update" }),
          onPress: () =>
            void run("server", "server", async () => {
              if (
                AsyncResult.isFailure(
                  appAtomRegistry.get(environmentSession.sessionStateAtom(environmentId)),
                ) ||
                !canMaintainEnvironment(
                  appAtomRegistry.get(environmentSession.sessionStateValueAtom(environmentId)),
                  connected,
                )
              )
                return;
              const result = await updateServer({ environmentId, input: { targetVersion } });
              if (AsyncResult.isFailure(result)) throw squashAtomCommandFailure(result);
              successHaptic();
              setNotice({
                scope: "server",
                text: gt("Updated to {version}.", { version: result.value.targetVersion }),
              });
            }),
        },
      ],
    );
  };

  const requestProviderUpdate = (provider: ServerProvider) => {
    if (
      busy ||
      !readEnvironmentScope(environmentId, AuthProvidersManageScope) ||
      !canUpdateEnvironmentProvider(provider)
    )
      return;
    void run("providers", provider.instanceId, async () => {
      const result = await updateProvider({
        environmentId,
        input: { provider: provider.driver, instanceId: provider.instanceId },
      });
      if (AsyncResult.isFailure(result)) throw squashAtomCommandFailure(result);
    });
  };

  if (!config) return null;

  const permissionNote = !connected
    ? gt("Connect this machine to manage it.")
    : !allowed
      ? AsyncResult.isFailure(sessionResult) || session === null || !session.authenticated
        ? sessionPermissionsUnavailableMessage(
            {
              connected,
              failed: AsyncResult.isFailure(sessionResult),
              rejected: !AsyncResult.isFailure(sessionResult) && session?.authenticated === false,
            },
            messages,
          )
        : gt("This connection does not have permission to manage the machine.")
      : null;
  const serverStatus = running
    ? updateState.stage === "resuming"
      ? gt("Restarting and reconnecting…")
      : gt("Downloading update…")
    : updateState.status === "failed"
      ? serverUpdateFailureText(updateState, messages)
      : null;
  const releaseText =
    checkedRelease && !updatesDenial
      ? checkedRelease.targetVersion
        ? supportsEnvironmentUpdate(config.environment.capabilities)
          ? gt("Version {version} is available.", { version: checkedRelease.targetVersion })
          : capabilities?.serverSelfUpdate === "desktop-managed"
            ? gt("Version {version} is available. Update the desktop app on this machine.", {
                version: checkedRelease.targetVersion,
              })
            : gt("Version {version} is available. Update and restart {product} on that machine.", {
                version: checkedRelease.targetVersion,
                product: "T3 Code",
              })
        : gt("{product} is up to date.", { product: "T3 Code" })
      : null;
  const serverFooter =
    (error?.scope === "server" ? error.text : null) ??
    (notice?.scope === "server" ? notice.text : null) ??
    serverStatus ??
    updatesDenial ??
    permissionNote ??
    releaseText;
  const serverFooterIsError =
    error?.scope === "server" || (serverStatus !== null && updateState.status === "failed");
  const providers = config.providers.filter((provider) => provider.enabled);
  const providersFooter =
    (error?.scope === "providers" ? error.text : null) ??
    (notice?.scope === "providers" ? notice.text : null);

  return (
    <>
      <MSection
        header={gt("Software", { $context: "section about the version of the app on a machine" })}
        footer={<StatusFooter text={serverFooter} error={serverFooterIsError} />}
      >
        <MRow title="T3 Code" value={version ?? null} />
        {managedPolicy ? (
          <MRow title={gt("Managed By")} value={managedPolicy.organization} />
        ) : null}
        {updatesDenial ? null : checkedRelease?.targetVersion &&
          supportsEnvironmentUpdate(config.environment.capabilities) ? (
          <MRow
            action
            title={gt("Update to {version}…", { version: checkedRelease.targetVersion })}
            accessory={pending === "server" || running ? "spinner" : "none"}
            disabled={disabled}
            onPress={requestServerUpdate}
          />
        ) : (
          <MRow
            action
            title={gt("Check for Updates")}
            accessory={pending === "check" ? "spinner" : "none"}
            disabled={disabled}
            onPress={() => {
              if (disabled) return;
              const fromVersion = config.environment.serverVersion;
              void run("server", "check", async () => {
                const exit = await checkRelease(async () => fromVersion);
                if (Exit.isFailure(exit)) throw Cause.squash(exit.cause);
              });
            }}
          />
        )}
        {managedPolicy?.supportUrl ? (
          <MRow
            action
            title={gt("Get Help from {organization}", {
              organization: managedPolicy.organization,
            })}
            accessory="none"
            onPress={() => void tryOpenExternalUrl(managedPolicy.supportUrl!)}
          />
        ) : null}
      </MSection>
      <MSection
        header={gt("Providers")}
        footer={<StatusFooter text={providersFooter} error={error?.scope === "providers"} />}
        iconInset
      >
        {providers.map((provider) => (
          <ProviderVersionRow
            key={provider.instanceId}
            provider={provider}
            updating={pending === provider.instanceId}
            updateDisabled={busy || !canManageProviders}
            onUpdate={() => requestProviderUpdate(provider)}
          />
        ))}
      </MSection>
      <MSection>
        <MRow
          action
          title={gt("Refresh Providers")}
          accessory={pending === "refresh" ? "spinner" : "none"}
          disabled={busy || !canRead}
          onPress={() => {
            if (busy || !canRead) return;
            void run("providers", "refresh", async () => {
              if (!readEnvironmentScope(environmentId, AuthOrchestrationReadScope)) return;
              const result = await refreshProviders({
                environmentId,
                input: { refreshModels: true, reloadSecrets: true },
              });
              if (AsyncResult.isFailure(result)) throw squashAtomCommandFailure(result);
              setNotice({ scope: "providers", text: gt("Provider status refreshed.") });
            });
          }}
        />
      </MSection>
    </>
  );
}

function ProviderVersionRow(props: {
  readonly provider: ServerProvider;
  readonly updating: boolean;
  readonly updateDisabled: boolean;
  readonly onUpdate: () => void;
}) {
  const gt = useGT();
  const { provider } = props;
  const installed = provider.installed
    ? provider.version
      ? gt("Version {version}", { version: provider.version })
      : gt("Version unknown")
    : gt("Not installed");
  const updateState =
    provider.updateState && provider.updateState.status !== "idle"
      ? (provider.updateState.message ??
        {
          queued: gt("Update queued"),
          running: gt("Updating…"),
          succeeded: gt("Updated"),
          failed: gt("Update failed"),
          unchanged: gt("Already up to date"),
        }[provider.updateState.status])
      : null;
  const lines = [
    provider.versionAdvisory?.latestVersion
      ? gt("{version} · Latest {latest}", {
          version: installed,
          latest: provider.versionAdvisory.latestVersion,
        })
      : installed,
    updateState,
    provider.compatibilityAdvisory?.message ?? null,
    provider.unavailableReason ?? provider.message ?? null,
    provider.versionAdvisory?.status === "behind_latest" && !provider.versionAdvisory.canUpdate
      ? gt("Update it on that machine.")
      : null,
  ].filter((line): line is string => line !== null && line.length > 0);
  const running =
    provider.updateState?.status === "running" || provider.updateState?.status === "queued";
  return (
    <MRow
      leading={
        <View style={styles.providerIcon}>
          <ProviderIcon provider={provider.driver} iconUrl={provider.iconUrl} size={22} />
        </View>
      }
      title={provider.displayName ?? provider.driver}
      subtitle={lines.join("\n")}
      accessory={
        canUpdateEnvironmentProvider(provider) ? (
          <MButton
            title={gt("Update", { $context: "verb, install an update" })}
            variant="tinted"
            size="small"
            loading={props.updating || running}
            disabled={props.updateDisabled}
            onPress={props.onUpdate}
          />
        ) : (
          "none"
        )
      }
    />
  );
}

function OutdatedServerSection(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}) {
  const gt = useGT();
  const messages = useMessages();
  const describe = useAtomCommand(describeOutdatedServer, { reportFailure: false });
  const update = useAtomCommand(updateOutdatedServer, { reportFailure: false });
  const state = useAtomValue(serverEnvironment.updateStateAtom(props.environmentId));
  const [checkResult, startCheck] = useAtom(environmentReleaseCheckAtom(props.environmentId));
  const release = releaseCheckValue(checkResult);
  const checking = checkResult.waiting;
  const [checkErrorDismissed, setCheckErrorDismissed] = useState(false);
  const error = checkErrorDismissed ? null : releaseCheckError(checkResult);
  const busy = checking || state.status === "running";

  const check = () => {
    if (busy) return;
    setCheckErrorDismissed(false);
    startCheck(async () => {
      const description = await describe(props.environmentId);
      if (AsyncResult.isFailure(description)) throw squashAtomCommandFailure(description);
      return description.value.serverVersion;
    });
  };
  const requestUpdate = () => {
    const targetVersion = release?.targetVersion;
    if (busy || !release || !targetVersion) return;
    Dialog.alert(
      gt("Update {environment}?", { environment: props.label }),
      gt(
        "Install {product} {version}. {product} restarts on that machine and reconnects. Running threads may be interrupted.",
        { product: "T3 Code", version: targetVersion },
      ),
      [
        { text: gt("Cancel"), style: "cancel" },
        {
          text: gt("Update", { $context: "verb, install an update" }),
          onPress: () => {
            setCheckErrorDismissed(true);
            void update({
              environmentId: props.environmentId,
              input: { targetVersion },
              fromVersion: release.fromVersion,
            });
          },
        },
      ],
    );
  };
  const failed =
    error ?? (state.status === "failed" ? serverUpdateFailureText(state, messages) : null);
  const status =
    state.status === "running"
      ? state.stage === "resuming"
        ? gt("Restarting and reconnecting…")
        : state.stage === "installing"
          ? gt("Installing update…")
          : gt("Downloading update…")
      : release
        ? release.targetVersion
          ? gt("Version {version} is available.", { version: release.targetVersion })
          : gt("No newer version is available yet.")
        : gt("This app needs a newer version of {product} on this machine.", {
            product: "T3 Code",
          });
  return (
    <MSection
      header={gt("Software", { $context: "section about the version of the app on a machine" })}
      footer={<StatusFooter text={failed ?? status} error={failed !== null} />}
    >
      <MRow title="T3 Code" value={release ? release.fromVersion : gt("Update Required")} />
      {release?.targetVersion ? (
        <MRow
          action
          title={
            state.status === "failed"
              ? gt("Retry Update")
              : gt("Update to {version}…", { version: release.targetVersion })
          }
          accessory={state.status === "running" ? "spinner" : "none"}
          disabled={busy}
          onPress={requestUpdate}
        />
      ) : (
        <MRow
          action
          title={gt("Check for Updates")}
          accessory={checking ? "spinner" : "none"}
          disabled={busy}
          onPress={check}
        />
      )}
    </MSection>
  );
}

const styles = StyleSheet.create({
  footer: { paddingHorizontal: 16, paddingTop: 7 },
  providerIcon: { width: 29, alignItems: "center" },
});
