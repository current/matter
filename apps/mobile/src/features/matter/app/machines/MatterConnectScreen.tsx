import { useAuth, useUser } from "@clerk/expo";
import { errorDisplayMessage, findErrorTraceId } from "@t3tools/client-runtime/errors";
import {
  deleteAccountLines,
  signInEndedText,
} from "@t3tools/client-runtime/matter/connect-session";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { RelayClientEnvironmentRecord } from "@t3tools/contracts/relay";
import { useGT, useMessages } from "gt-react-native";
import { useLayoutEffect, useRef, useState } from "react";
import { useColorScheme } from "react-native";

import * as Dialog from "../../../../components/ui/Dialog";
import { RefreshControl } from "../../../../components/ui/RefreshControl";
import { useFormattingLocale } from "../../../../i18n/formattingLocale";
import { copyTextWithHaptic } from "../../../../lib/copyTextWithHaptic";
import { relayEnvironmentDiscovery } from "../../../../state/relay";
import { useAtomCommand } from "../../../../state/use-atom-command";
import {
  deregisterManagedRelayEnvironmentCommand,
  useManagedRelayEnvironments,
} from "../../../cloud/managedRelayState";
import { hasCloudPublicConfig } from "../../../cloud/publicConfig";
import { useConnectionController } from "../../../connection/useConnectionController";
import {
  useMatterNavigation,
  useMatterRootNavigation,
  type SettingsStackParamList,
} from "../navigation/matterRoutes";
import { AccessibleMenuView } from "../ui/AccessibleMenuView";
import { errorHaptic, successHaptic } from "../ui/haptics";
import { clearConnectSignInEnded, useConnectSignInEnded } from "./connectSignInEnded";
import { MButton } from "../ui/MButton";
import { MEmptyState } from "../ui/MEmptyState";
import { MRow, MSection } from "../ui/MList";
import { MLeading } from "../settings/kit/MSettingsRows";
import { MGroupedScreen } from "../ui/MScreen";
import { MStatusDot } from "../ui/MStatusDot";
import { MSymbol } from "../ui/MSymbol";

const isReverificationHint = (error: unknown) =>
  typeof error === "object" &&
  error !== null &&
  "errors" in error &&
  Array.isArray(error.errors) &&
  error.errors.some((entry) => entry?.code === "session_reverification_required");

/** A product name, so it isn't translated. */
const PRODUCT = "Matter Connect";

/**
 * The Matter Connect account: who is signed in, the servers registered to it (deregister one),
 * and machines it can reach that aren't on this device yet.
 */
export function MatterConnectScreen() {
  // Without cloud config there is no ClerkProvider, so Clerk's hooks would throw.
  return hasCloudPublicConfig() ? <ConfiguredMatterConnectScreen /> : <NotConfigured />;
}

function NotConfigured() {
  const gt = useGT();
  return (
    <MGroupedScreen>
      <MEmptyState
        page
        symbol="globe"
        title={gt`Not Available in This Build`}
        description={gt`Pair machines on your network or tailnet instead.`}
      />
    </MGroupedScreen>
  );
}

function ConfiguredMatterConnectScreen() {
  const gt = useGT();
  const m = useMessages();
  const ended = useConnectSignInEnded();
  const [deleting, setDeleting] = useState(false);
  const root = useMatterRootNavigation();
  const { isLoaded, isSignedIn, signOut } = useAuth({ treatPendingAsSignedOut: false });
  const { user } = useUser();
  const controller = useConnectionController();
  const servers = useManagedRelayEnvironments();
  const navigation = useMatterNavigation<SettingsStackParamList>();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the signed-out hero carries the name, so the bar drops its title; set through the navigator's options
  useLayoutEffect(
    () => navigation.setOptions({ title: isSignedIn ? PRODUCT : "" }),
    [navigation, isSignedIn],
  );

  if (!isSignedIn) {
    return (
      <MGroupedScreen>
        <MEmptyState
          page
          symbol="globe"
          title={ended ? gt`You’re Signed Out` : PRODUCT}
          description={
            ended
              ? signInEndedText(m)
              : gt`Reach your machines from anywhere through the managed relay, with no network setup. Sign in with the account your machines use.`
          }
        >
          <MButton
            title={gt`Sign In`}
            disabled={!isLoaded}
            onPress={() => root.navigate("Account")}
          />
        </MEmptyState>
      </MGroupedScreen>
    );
  }

  const leave = async () => {
    const result = await settlePromise(() => signOut());
    if (result._tag === "Success") return;
    console.error("[connect] Could not sign out", squashAtomCommandFailure(result));
    errorHaptic();
    Dialog.alert(
      gt`You’re Still Signed In`,
      gt`Matter couldn’t sign you out. Check your connection and try again.`,
    );
  };

  const deleteAccount = async () => {
    setDeleting(true);
    const result = await settlePromise(() => user?.delete() ?? Promise.resolve());
    setDeleting(false);
    if (result._tag === "Success") {
      // Clerk already ended this session with the account, so a refusal here changes nothing.
      await settlePromise(() => signOut());
      clearConnectSignInEnded();
      successHaptic();
      Dialog.alert(
        gt`Your Account Is Deleted`,
        gt`We’ll email you when everything is off our servers.`,
      );
      return;
    }
    errorHaptic();
    Dialog.alert(
      gt`Your Account Wasn’t Deleted`,
      // Clerk only deletes an account soon after a sign-in.
      isReverificationHint(squashAtomCommandFailure(result))
        ? gt`To show it’s you, sign out, sign in again and delete the account within 10 minutes.`
        : gt`Check your connection and try again, or write to support@matter.pm.`,
    );
  };

  const email = user?.primaryEmailAddress?.emailAddress ?? null;
  const name = user?.fullName ?? null;
  return (
    <MGroupedScreen
      refreshControl={
        <RefreshControl
          refreshing={
            (servers.isPending && servers.data !== null) || controller.relayDiscovery.isRefreshing
          }
          onRefresh={() => {
            servers.refresh();
            void controller.refreshRelayEnvironments();
          }}
        />
      }
    >
      <MSection>
        <MRow
          icon={{ glyph: "person" }}
          title={name ?? email ?? gt`Signed In`}
          subtitle={name !== null ? email : null}
          accessibilityHint={gt`Opens your account: email, password and security`}
          onPress={() => root.navigate("Account")}
        />
      </MSection>
      <RegisteredServers servers={servers} />
      <AvailableMachines controller={controller} />
      <MSection>
        <MRow
          destructive
          title={gt`Sign Out`}
          accessory="none"
          onPress={() =>
            Dialog.confirm({
              title: gt`Sign out of your Matter account?`,
              message: gt`Machines you reach through the relay stop syncing on this device until you sign in again. Machines on your network or tailnet keep working.`,
              confirmText: gt`Sign Out`,
              destructive: true,
              onConfirm: () => void leave(),
            })
          }
        />
        <MRow
          destructive
          title={gt`Delete Account…`}
          accessory={deleting ? "spinner" : "none"}
          onPress={() => {
            if (deleting) return;
            void Dialog.confirm({
              title: gt`Delete your Matter account?`,
              message: deleteAccountLines(m).join("\n\n"),
              confirmText: gt`Delete Account`,
              destructive: true,
              onConfirm: () => void deleteAccount(),
            });
          }}
        />
      </MSection>
    </MGroupedScreen>
  );
}

function RegisteredServers(props: {
  readonly servers: ReturnType<typeof useManagedRelayEnvironments>;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const scheme = useColorScheme();
  const { servers } = props;
  const deregister = useAtomCommand(deregisterManagedRelayEnvironmentCommand, {
    reportFailure: false,
  });
  const refreshRelay = useAtomCommand(relayEnvironmentDiscovery.refreshAfterMutation, {
    reportFailure: false,
  });
  const [deregistering, setDeregistering] = useState<EnvironmentId | null>(null);
  const pendingRef = useRef(false);
  // Hide a deregistered row by its link date until the list refreshes; relinking changes the date.
  const [removed, setRemoved] = useState<{
    readonly accountId: string | null;
    readonly linkedAtById: ReadonlyMap<EnvironmentId, string>;
  }>({ accountId: null, linkedAtById: new Map() });

  const run = async (environment: RelayClientEnvironmentRecord) => {
    const accountId = servers.accountId;
    if (!accountId || pendingRef.current) return;
    pendingRef.current = true;
    setDeregistering(environment.environmentId);
    const result = await deregister({
      accountId,
      environmentId: environment.environmentId,
      linkedAt: environment.linkedAt,
    });
    pendingRef.current = false;
    setDeregistering(null);
    if (result._tag === "Success") {
      successHaptic();
      setRemoved((current) => {
        const linkedAtById = new Map(current.accountId === accountId ? current.linkedAtById : []);
        linkedAtById.set(environment.environmentId, environment.linkedAt);
        return { accountId, linkedAtById };
      });
      servers.refresh();
      void refreshRelay();
      return;
    }
    if (isAtomCommandInterrupted(result)) return;
    errorHaptic();
    const cause = squashAtomCommandFailure(result);
    const message =
      cause instanceof Error
        ? (errorDisplayMessage(cause, m) ?? cause.message)
        : gt`Matter couldn’t remove the machine.`;
    const traceId = findErrorTraceId(cause);
    Dialog.alert(
      gt`Couldn’t Remove the Machine`,
      traceId ? gt`${{ message }}\n\nTrace ID: ${{ traceId }}` : message,
      traceId
        ? [
            {
              text: gt`Copy Trace ID`,
              onPress: () => copyTextWithHaptic(traceId, { target: "connection-trace-id" }),
            },
            { text: gt`OK`, style: "cancel" },
          ]
        : undefined,
    );
  };

  const confirm = (environment: RelayClientEnvironmentRecord) =>
    Dialog.confirm({
      title: gt`Remove ${{ server: environment.label }}?`,
      message: gt`It's removed from this account: ${{ product: PRODUCT }} access is revoked, any managed tunnel is removed, and a host space becomes available. Connections on your network or tailnet don't change.`,
      confirmText: gt`Remove`,
      destructive: true,
      onConfirm: () => void run(environment),
    });

  const hidden =
    removed.accountId === servers.accountId
      ? removed.linkedAtById
      : new Map<EnvironmentId, string>();
  const list = (servers.data ?? []).filter(
    (environment) => hidden.get(environment.environmentId) !== environment.linkedAt,
  );
  const loading = !servers.accountId || (servers.data === null && !servers.error);
  const header = gt`Registered Servers`;
  const footer = gt`Machines linked to this account from their own Settings. Remove one to make room for another.`;
  if (servers.error) {
    return (
      <MSection header={header} footer={servers.error}>
        <MRow
          leading={<MStatusDot tone="failed" />}
          title={gt`Could not load servers`}
          value={null}
        />
        {servers.errorTraceId ? (
          <MRow
            action
            title={gt`Copy Trace ID`}
            accessory="none"
            onPress={() =>
              copyTextWithHaptic(servers.errorTraceId!, { target: "connection-trace-id" })
            }
          />
        ) : null}
      </MSection>
    );
  }
  if (loading) {
    return (
      <MSection header={header}>
        <MRow title={gt`Loading servers…`} accessory="spinner" />
      </MSection>
    );
  }
  if (list.length === 0) {
    return (
      <MSection
        header={header}
        footer={gt`Link a server from its local Settings to reach it through ${{ product: PRODUCT }}.`}
      >
        <MRow title={gt`No Servers Registered`} />
      </MSection>
    );
  }
  return (
    <MSection header={header} footer={footer} iconInset>
      {list.map((environment) => {
        const linkedAt = new Date(environment.linkedAt);
        const linked = Number.isNaN(linkedAt.getTime())
          ? gt`Link date unavailable`
          : gt`Linked ${{ date: new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(linkedAt) }}`;
        const kind =
          environment.endpoint.providerKind === "cloudflare_tunnel"
            ? gt`Managed tunnel`
            : gt`Activity publishing only`;
        return (
          <AccessibleMenuView
            key={environment.environmentId}
            actions={[
              {
                id: "deregister",
                title: gt`Remove…`,
                image: "trash",
                attributes: { destructive: true, disabled: deregistering !== null },
              },
            ]}
            themeVariant={scheme === "dark" ? "dark" : "light"}
            shouldOpenOnLongPress={false}
            isAnchoredToRight
            onPressAction={() => confirm(environment)}
          >
            <MRow
              leading={
                <MLeading>
                  <MSymbol
                    name={
                      environment.endpoint.providerKind === "cloudflare_tunnel"
                        ? "server.rack"
                        : "dot.radiowaves.up.forward"
                    }
                    size={20}
                    color="secondaryLabel"
                  />
                </MLeading>
              }
              title={environment.label}
              subtitle={`${kind} · ${linked}`}
              accessory={deregistering === environment.environmentId ? "spinner" : "none"}
            />
          </AccessibleMenuView>
        );
      })}
    </MSection>
  );
}

function AvailableMachines(props: {
  readonly controller: ReturnType<typeof useConnectionController>;
}) {
  const gt = useGT();
  const { controller } = props;
  const available = controller.availableRelayEnvironments;
  if (available.length === 0) return null;
  return (
    <MSection
      header={gt`Not on This Device`}
      footer={gt`Add a machine to sync its chats here through the relay.`}
      iconInset
    >
      {available.map((entry) => (
        <MRow
          key={entry.environment.environmentId}
          leading={
            <MLeading>
              <MStatusDot tone={entry.availability === "online" ? "running" : "offline"} />
            </MLeading>
          }
          title={entry.environment.label}
          subtitle={
            entry.availability === "online"
              ? gt`Online`
              : entry.availability === "checking"
                ? gt`Checking…`
                : (entry.error ?? gt`Offline`)
          }
          accessory={
            <MButton
              title={gt`Add`}
              variant="tinted"
              size="small"
              onPress={() => {
                void controller.connectRelayEnvironment(entry.environment);
                successHaptic();
              }}
            />
          }
        />
      ))}
    </MSection>
  );
}
