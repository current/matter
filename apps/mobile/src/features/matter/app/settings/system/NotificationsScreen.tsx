import { useAuth } from "@clerk/expo";
import { formatMatterError } from "@t3tools/client-runtime/matter/plain-error";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { managedCapabilityDenial } from "@t3tools/client-runtime/contract-labels";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  createEnvironmentCommand,
  isAtomCommandInterrupted,
  reportAtomCommandResult,
  settleAsyncResult,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthRelayConfigureScope,
  AuthRelayWriteScope,
  type EnvironmentId,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { AsyncResult } from "effect/reactivity";
import * as Notifications from "expo-notifications";
import { mSource as resolveMessage, msg, useGT } from "gt-react-native";
import { useRef, useState, useSyncExternalStore } from "react";
import { Linking } from "react-native";

import * as Dialog from "../../../../../components/ui/Dialog";
import { connectionAtomRuntime } from "../../../../../connection/runtime";
import { makePermissionStatusAtom } from "../../../../../lib/permissionStatusAtom";
import { runtime } from "../../../../../lib/runtime";
import { appAtomRegistry } from "../../../../../state/atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../../../../state/preferences";
import { serverEnvironment } from "../../../../../state/server";
import { readEnvironmentScope } from "../../../../../state/session";
import { useSavedRemoteConnections } from "../../../../../state/use-remote-environment-registry";
import { useAtomCommand } from "../../../../../state/use-atom-command";
import { supportsAgentAwarenessPush } from "../../../../agent-awareness/capabilities";
import {
  LiveActivityEnvironmentUpdateError,
  setLiveActivityUpdatesEnabled,
} from "../../../../agent-awareness/liveActivityPreferences";
import { requestAgentNotificationPermission } from "../../../../agent-awareness/notificationPermissions";
import {
  agentAwarenessNotificationsReady,
  getAgentAwarenessRegistrationStatus,
  refreshAgentAwarenessRegistration,
  subscribeAgentAwarenessRegistrationStatus,
  updateAgentAwarenessRegistrationPreferences,
} from "../../../../agent-awareness/remoteRegistration";
import {
  CloudEnvironmentLinkError,
  linkEnvironmentToCloudWithPreference,
  updateLinkedEnvironmentLiveActivityPreference,
} from "../../../../cloud/linkEnvironment";
import { refreshManagedRelayEnvironments } from "../../../../cloud/managedRelayState";
import {
  hasCloudPublicConfig,
  resolveRelayClerkTokenOptions,
} from "../../../../cloud/publicConfig";
import { useMatterRootNavigation } from "../../navigation/matterRoutes";
import { MEmptyState } from "../../ui/MEmptyState";
import { MRow, MSection, MSwitchRow } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { MatterColors } from "../../ui/tokens";
import { supportsLocalRunActivity } from "../../widgets/widgetNative";
import { MatterCompletionSoundsSection } from "./MatterCompletionSoundsSection";

const updateLiveActivityPreference = createEnvironmentCommand(connectionAtomRuntime, {
  label: "updateLiveActivityPreference",
  execute: updateLinkedEnvironmentLiveActivityPreference,
});

const linkLiveActivityEnvironment = createEnvironmentCommand(connectionAtomRuntime, {
  label: "linkLiveActivityEnvironment",
  execute: linkEnvironmentToCloudWithPreference,
});

const isLiveActivityEnvironmentUpdateError = Schema.is(LiveActivityEnvironmentUpdateError);
const isCloudEnvironmentLinkError = Schema.is(CloudEnvironmentLinkError);

function toCloudEnvironmentLinkError(cause: unknown, message: string) {
  return isCloudEnvironmentLinkError(cause)
    ? cause
    : new CloudEnvironmentLinkError({ message, cause });
}

const updateEnvironmentPreference = Effect.fn("updateEnvironmentPreference")(function* (
  environmentId: EnvironmentId,
  enabled: boolean,
) {
  const exit = yield* Effect.exit(
    updateLiveActivityPreference.run(appAtomRegistry, { environmentId, input: enabled }),
  );
  if (Exit.isSuccess(exit)) return exit.value;
  return yield* toCloudEnvironmentLinkError(
    Cause.squash(exit.cause),
    resolveMessage(msg("Could not update the environment's Live Activity preference.")),
  );
});

const saveLocalPreference = (liveActivitiesEnabled: boolean) =>
  saveMobilePreferences.run(appAtomRegistry, { liveActivitiesEnabled });

const linkEnvironmentWithPreference = Effect.fn("linkEnvironmentWithPreference")(function* (
  environmentId: EnvironmentId,
  input: { readonly clerkToken: string; readonly liveActivitiesEnabled: boolean },
) {
  const exit = yield* Effect.exit(
    linkLiveActivityEnvironment.run(appAtomRegistry, { environmentId, input }),
  );
  if (Exit.isSuccess(exit)) return;
  return yield* toCloudEnvironmentLinkError(
    Cause.squash(exit.cause),
    resolveMessage(msg("Could not configure environment relay access.")),
  );
});

/** A policy that turns Connect off refuses relay writes, so those machines are skipped. */
function canManageConnect(
  environmentId: EnvironmentId,
  scope: typeof AuthRelayConfigureScope | typeof AuthRelayWriteScope,
) {
  const policy = appAtomRegistry.get(
    serverEnvironment.configValueAtom(environmentId),
  )?.managedPolicy;
  return (
    readEnvironmentScope(environmentId, scope) &&
    managedCapabilityDenial(policy, "connect") === undefined
  );
}

type NotificationStatus = "checking" | "enabled" | "disabled" | "unsupported";
type LiveActivityStatus = "checking" | "enabled" | "disabled" | "signed-out" | "linking";

const notificationStatusAtom = makePermissionStatusAtom<NotificationStatus>({
  label: "matter:notification-permission",
  initial: "checking",
  read: async () => {
    const result = await settlePromise(() => Notifications.getPermissionsAsync());
    if (result._tag === "Failure") {
      reportAtomCommandResult(result, { label: "notification permission refresh" });
      return "disabled";
    }
    return result.value.granted ? "enabled" : "disabled";
  },
});

type LiveActivityBasis = {
  readonly isLoaded: boolean;
  readonly isSignedIn: boolean | undefined;
  readonly preferencesResult: unknown;
};

function liveActivityStatusFrom(
  isLoaded: boolean,
  isSignedIn: boolean | undefined,
  preferencesResult: AsyncResult.AsyncResult<{ readonly liveActivitiesEnabled?: boolean }, unknown>,
): LiveActivityStatus {
  if (!isLoaded) return "checking";
  if (!isSignedIn) return "signed-out";
  if (AsyncResult.isFailure(preferencesResult)) return "enabled";
  if (!AsyncResult.isSuccess(preferencesResult)) return "checking";
  return preferencesResult.value.liveActivitiesEnabled === false ? "disabled" : "enabled";
}

const unknownRegistration = () => "unknown" as const;
const notReady = () => false;

function LocalActivitySettings() {
  const gt = useGT();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  return (
    <MGroupedScreen>
      <MSection
        header={gt`Agent Activity`}
        footer={gt`This build can show Live Activities without push notifications. Updates may pause while Matter is in the background.`}
      >
        <MSwitchRow
          title={gt`Live Activity Updates`}
          disabled={!AsyncResult.isSuccess(preferences) || preferences.waiting}
          value={
            AsyncResult.isSuccess(preferences) && preferences.value.liveActivitiesEnabled !== false
          }
          onValueChange={(liveActivitiesEnabled) => void savePreferences({ liveActivitiesEnabled })}
        />
        <MRow
          title={gt`Open Settings`}
          action
          accessory="none"
          onPress={() => void Linking.openSettings()}
        />
      </MSection>
      <MatterCompletionSoundsSection />
    </MGroupedScreen>
  );
}

export function NotificationsScreen() {
  const gt = useGT();
  if (supportsLocalRunActivity && (!hasCloudPublicConfig() || !supportsAgentAwarenessPush())) {
    return <LocalActivitySettings />;
  }
  if (!hasCloudPublicConfig()) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="bell.slash"
          title={gt`Notifications Unavailable`}
          description={gt`Notifications require ${{ product: "T3 Connect" }} in this app build.`}
        />
        <MatterCompletionSoundsSection />
      </MGroupedScreen>
    );
  }
  return <ConfiguredNotificationsScreen />;
}

function ConfiguredNotificationsScreen() {
  const gt = useGT();
  const root = useMatterRootNavigation();
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const pushAvailable = supportsAgentAwarenessPush();
  const { getToken, isLoaded, isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  const { savedConnectionsById } = useSavedRemoteConnections();
  const notificationStatus = useAtomValue(notificationStatusAtom);
  const setNotificationStatus = useAtomSet(notificationStatusAtom);
  // A write in progress or a failed one shows its own status until the auth or preference state
  // it was based on changes.
  const [liveActivityOverride, setLiveActivityOverride] = useState<{
    readonly status: LiveActivityStatus;
    readonly basis: LiveActivityBasis;
  } | null>(null);
  const liveActivityBasis: LiveActivityBasis = { isLoaded, isSignedIn, preferencesResult };
  const liveActivityStatus =
    liveActivityOverride !== null &&
    liveActivityOverride.basis.isLoaded === isLoaded &&
    liveActivityOverride.basis.isSignedIn === isSignedIn &&
    liveActivityOverride.basis.preferencesResult === preferencesResult
      ? liveActivityOverride.status
      : liveActivityStatusFrom(isLoaded, isSignedIn, preferencesResult);
  const setLiveActivityStatus = (status: LiveActivityStatus) =>
    setLiveActivityOverride({ status, basis: liveActivityBasis });
  const liveActivityWriteInFlight = useRef(false);
  const deviceRegistered =
    useSyncExternalStore(
      subscribeAgentAwarenessRegistrationStatus,
      getAgentAwarenessRegistrationStatus,
      unknownRegistration,
    ) === "registered";
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const [savingOnlyWhenNeeded, setSavingOnlyWhenNeeded] = useState(false);
  const preferencesReady = AsyncResult.isSuccess(preferencesResult) && !preferencesResult.waiting;
  const notificationsOnlyWhenNeeded =
    AsyncResult.isSuccess(preferencesResult) &&
    preferencesResult.value.notificationsOnlyWhenNeeded === true;
  const notificationsReady = useSyncExternalStore(
    subscribeAgentAwarenessRegistrationStatus,
    agentAwarenessNotificationsReady,
    notReady,
  );
  const liveActivitiesPreferenceEnabled = AsyncResult.isSuccess(preferencesResult)
    ? preferencesResult.value.liveActivitiesEnabled !== false
    : true;
  const canClearLiveActivitiesPreference =
    AsyncResult.isSuccess(preferencesResult) &&
    preferencesResult.value.liveActivitiesEnabled === true;
  const connections = Object.values(savedConnectionsById);
  const signedOut = isLoaded && !isSignedIn;

  const openSettings = () => void Linking.openSettings();

  const promptSignIn = () => {
    Dialog.alert(
      gt`Sign in to ${{ product: "T3 Connect" }}`,
      gt`Live Activity updates require ${{ product: "T3 Connect" }} so relay can deliver updates to this device.`,
      [
        { text: gt`Cancel`, style: "cancel" },
        { text: gt`Continue`, onPress: () => root.navigate("Account") },
      ],
    );
  };

  const failureMessage = (
    failure: Parameters<typeof squashAtomCommandFailure>[0],
    fallback: string,
  ) => {
    const error = squashAtomCommandFailure(failure);
    return error instanceof Error
      ? (errorDisplayMessage(error, resolveMessage) ?? formatMatterError(error, fallback))
      : formatMatterError(error, fallback);
  };

  function reportPartialEnvironmentUpdate(error: unknown): boolean {
    if (!isLiveActivityEnvironmentUpdateError(error)) return false;
    refreshManagedRelayEnvironments();
    Dialog.alert(
      gt`Some environments were updated`,
      gt`The device setting was not saved. The new setting was applied to: ${{ environments: error.updatedEnvironments.join(", ") }}.`,
    );
    return true;
  }

  const writeLiveActivities = (enabled: boolean, clerkToken: string | null) =>
    settleAsyncResult(() =>
      runtime.runPromiseExit(
        setLiveActivityUpdatesEnabled({
          updateEnvironment: updateEnvironmentPreference,
          linkEnvironment: linkEnvironmentWithPreference,
          saveLocalPreference,
          canConfigureEnvironment: (id) =>
            canManageConnect(id, AuthRelayConfigureScope) &&
            canManageConnect(id, AuthRelayWriteScope),
          canUpdateEnvironment: (id) => canManageConnect(id, AuthRelayWriteScope),
          enabled,
          previousEnabled: liveActivitiesPreferenceEnabled,
          clerkToken,
          connections,
        }),
      ),
    );

  const alertOlderServers = () =>
    Dialog.alert(
      gt`Some environments need an update`,
      gt`The device preference was saved. Update older environment servers to apply the setting there.`,
    );

  const requestNotifications = async () => {
    const result = await settleAsyncResult(() =>
      runtime.runPromiseExit(
        requestAgentNotificationPermission.pipe(
          Effect.tap((permission) =>
            permission.type === "granted" ? refreshAgentAwarenessRegistration() : Effect.void,
          ),
        ),
      ),
    );
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        Dialog.alert(
          gt`Notifications unavailable`,
          failureMessage(result, gt`Could not request notification permission.`),
        );
      }
      return;
    }
    if (result.value.type === "granted") {
      setNotificationStatus("enabled");
      if (!agentAwarenessNotificationsReady()) {
        Dialog.alert(
          gt`Couldn't finish enabling notifications`,
          gt`Notification access was granted, but this device could not be registered with ${{ product: "T3 Connect" }}. Notifications will start once registration succeeds.`,
        );
      }
      return;
    }
    if (result.value.type === "unsupported") {
      setNotificationStatus("unsupported");
      Dialog.alert(
        gt`Notifications unavailable`,
        gt`Agent notifications are unavailable on this platform.`,
      );
      return;
    }
    setNotificationStatus("disabled");
    if (result.value.canAskAgain) {
      Dialog.alert(gt`Notifications disabled`, gt`Notifications were not enabled.`);
      return;
    }
    Dialog.alert(
      gt`Notifications disabled`,
      gt`Notifications were denied for this app. Open Settings to enable them.`,
      [
        { text: gt`Cancel`, style: "cancel" },
        { text: gt`Open Settings`, onPress: openSettings },
      ],
    );
  };

  const enableLiveActivities = async () => {
    setLiveActivityStatus("linking");
    const tokenResult = await settlePromise(() => getToken(resolveRelayClerkTokenOptions()));
    if (tokenResult._tag === "Failure") {
      setLiveActivityStatus("disabled");
      Dialog.alert(
        gt`Live Activities unavailable`,
        failureMessage(tokenResult, gt`Could not enable agent activity updates.`),
      );
      return;
    }
    if (!tokenResult.value) {
      promptSignIn();
      setLiveActivityStatus("signed-out");
      return;
    }
    const updateResult = await writeLiveActivities(true, tokenResult.value);
    if (updateResult._tag === "Failure") {
      setLiveActivityStatus("disabled");
      if (isAtomCommandInterrupted(updateResult)) return;
      if (reportPartialEnvironmentUpdate(squashAtomCommandFailure(updateResult))) return;
      Dialog.alert(
        gt`Live Activities unavailable`,
        failureMessage(updateResult, gt`Could not enable agent activity updates.`),
      );
      return;
    }
    refreshManagedRelayEnvironments();
    setLiveActivityStatus("enabled");
    // Linking a machine can precede device registration; only a registered device gets updates.
    if (updateResult.value) {
      alertOlderServers();
    } else if (getAgentAwarenessRegistrationStatus() === "registered") {
      Dialog.alert(
        gt`Live Activities enabled`,
        connections.length > 0
          ? gt`Agent activity updates are enabled for eligible environments.`
          : gt`Agent activity updates are enabled. Add an environment to start receiving updates.`,
      );
    } else {
      Dialog.alert(
        gt`Couldn't finish enabling activity updates`,
        gt`This device could not be registered with ${{ product: "T3 Connect" }}, so activity updates won't appear yet. They'll start once registration succeeds.`,
      );
    }
  };

  const disableLiveActivities = async () => {
    let token: string | null = null;
    if (isSignedIn) {
      const tokenResult = await settlePromise(() => getToken(resolveRelayClerkTokenOptions()));
      if (tokenResult._tag === "Failure") {
        setLiveActivityStatus("enabled");
        reportAtomCommandResult(tokenResult, { label: "live activity disable token lookup" });
        return;
      }
      token = tokenResult.value;
    }
    const updateResult = await writeLiveActivities(false, token);
    if (updateResult._tag === "Failure") {
      setLiveActivityStatus(isSignedIn ? "enabled" : "signed-out");
      if (!reportPartialEnvironmentUpdate(squashAtomCommandFailure(updateResult))) {
        reportAtomCommandResult(updateResult, { label: "live activity disable" });
      }
      return;
    }
    refreshManagedRelayEnvironments();
    setLiveActivityStatus("disabled");
    if (updateResult.value) alertOlderServers();
  };

  const changeLiveActivities = async (enabled: boolean) => {
    if (liveActivityWriteInFlight.current) return;
    if (enabled && !isSignedIn) {
      promptSignIn();
      return;
    }
    liveActivityWriteInFlight.current = true;
    if (enabled) {
      await enableLiveActivities();
    } else {
      setLiveActivityStatus("linking");
      await disableLiveActivities();
    }
    liveActivityWriteInFlight.current = false;
  };

  const handleOnlyWhenNeededChange = async (value: boolean) => {
    setSavingOnlyWhenNeeded(true);
    const saved = await savePreferences({ notificationsOnlyWhenNeeded: value });
    if (saved._tag === "Success") {
      const registered = await runtime.runPromiseExit(
        updateAgentAwarenessRegistrationPreferences({ notificationsOnlyWhenNeeded: value }),
      );
      if (Exit.isFailure(registered) && !Cause.hasInterruptsOnly(registered.cause)) {
        Dialog.alert(
          gt`Couldn't update notifications`,
          gt`Your choice is saved, but this device could not reach ${{ product: "T3 Connect" }}. It will apply the next time you open the app.`,
        );
      }
    }
    setSavingOnlyWhenNeeded(false);
  };

  const changeDeviceNotifications = (enabled: boolean) => {
    if (enabled) {
      if (!isSignedIn) {
        promptSignIn();
        return;
      }
      void requestNotifications();
      return;
    }
    Dialog.alert(
      gt`Disable notifications`,
      gt`Open system Settings to disable notifications for ${{ product: "T3 Code" }}.`,
      [
        { text: gt`Cancel`, style: "cancel" },
        { text: gt`Open Settings`, onPress: openSettings },
      ],
    );
  };

  return (
    <MGroupedScreen>
      {signedOut ? (
        <MSection
          iconInset
          footer={gt`Notifications and Live Activities reach this iPhone through Matter Connect. Sign in to turn them on.`}
        >
          <MRow
            icon={{ name: "person.crop.circle.fill", tile: MatterColors.blue }}
            title={gt`Sign in to ${{ product: "T3 Connect" }}`}
            subtitle={gt`Reach your machines from anywhere.`}
            onPress={() => root.navigate("Account")}
          />
        </MSection>
      ) : null}
      {signedOut ? null : (
        <MSection
          header={gt`Agent Activity`}
          footer={
            pushAvailable
              ? gt`Get a notification when an agent needs you or finishes, and follow running agents on the Lock Screen and in the Dynamic Island.`
              : gt`This build of the app can't receive push notifications, so agent notifications and Live Activities are off.`
          }
        >
          <MSwitchRow
            title={gt`Device Notifications`}
            disabled={
              !pushAvailable ||
              notificationStatus === "checking" ||
              notificationStatus === "unsupported"
            }
            value={pushAvailable && notificationStatus === "enabled" && notificationsReady}
            onValueChange={changeDeviceNotifications}
          />
          <MSwitchRow
            title={gt`Only when a thread needs you`}
            subtitle={gt`Approvals, questions and failures. Finished turns stay quiet.`}
            disabled={!pushAvailable || !preferencesReady || savingOnlyWhenNeeded}
            value={notificationsOnlyWhenNeeded}
            onValueChange={(value) => void handleOnlyWhenNeededChange(value)}
          />
          <MSwitchRow
            title={gt`Live Activity Updates`}
            disabled={
              !pushAvailable ||
              !isLoaded ||
              liveActivityStatus === "checking" ||
              liveActivityStatus === "linking"
            }
            value={
              pushAvailable &&
              (liveActivityStatus === "enabled" || liveActivityStatus === "linking") &&
              deviceRegistered
            }
            onValueChange={(enabled) => void changeLiveActivities(enabled)}
          />
        </MSection>
      )}
      {liveActivityStatus === "signed-out" && canClearLiveActivitiesPreference ? (
        <MSection
          footer={gt`This iPhone still asks for Live Activity updates from before you signed out. They can't arrive until you sign in again, and you can stop asking without signing in.`}
        >
          <MRow
            title={gt`Stop Asking for Live Activities`}
            action
            accessory="none"
            onPress={() => void changeLiveActivities(false)}
          />
        </MSection>
      ) : null}
      <MatterCompletionSoundsSection />
    </MGroupedScreen>
  );
}
