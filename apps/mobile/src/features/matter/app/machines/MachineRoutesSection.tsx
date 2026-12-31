import { useAtomValue } from "@effect/atom-react";
import type { MenuAction } from "@react-native-menu/menu";
import {
  canRemoveRoute,
  type ConnectionRoute,
  type ConnectionRouteKind,
  connectionRouteAddress,
  connectionRouteId,
  connectionRouteKind,
  connectionRouteLabelText,
  connectionRoutes,
  isLearned,
  pendingRouteOrder,
} from "@t3tools/client-runtime/connection";
import { sessionGrantsScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  AUTH_SCOPE_OPTIONS,
  sessionPermissionsUnavailableMessage,
} from "@t3tools/shared/authScopeOptions";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { SFSymbol } from "expo-symbols";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { useColorScheme, useWindowDimensions } from "react-native";

import * as Dialog from "../../../../components/ui/Dialog";
import { environmentCatalog } from "../../../../connection/catalog";
import { environmentPresentations } from "../../../../state/presentation";
import { environmentSession } from "../../../../state/session";
import { useAtomCommand } from "../../../../state/use-atom-command";
import { useConnectionDiagnosis } from "../../../connection/ConnectionDiagnosisDetails";
import { AccessibleMenuView } from "../ui/AccessibleMenuView";
import { selectionHaptic } from "../ui/haptics";
import { MRow, MSection } from "../ui/MList";
import { MLeading } from "../settings/kit/MSettingsRows";
import { MSymbol } from "../ui/MSymbol";
import { useMatterTint } from "../ui/tokens";

const ROUTE_SYMBOLS: Record<ConnectionRouteKind, SFSymbol> = {
  relay: "cloud.fill",
  loopback: "desktopcomputer",
  lan: "wifi",
  tailnet: "point.3.connected.trianglepath.dotted",
  vpn: "lock.shield",
  public: "globe",
  ssh: "terminal",
};

/**
 * The ways this device reaches a machine, tried in order. Each route's menu moves or removes it;
 * Add Route pairs another address for the same machine.
 */
export function MachineRoutesSection(props: {
  readonly environmentId: EnvironmentId;
  readonly connected: boolean;
  readonly onAddRoute: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const scheme = useColorScheme();
  const { environmentId } = props;
  const entry = useAtomValue(environmentCatalog.catalogValueAtom).entries.get(environmentId);
  const prepared = useAtomValue(environmentSession.preparedConnectionValueAtom(environmentId));
  const presentation = useAtomValue(environmentPresentations.presentationAtom(environmentId));
  const { diagnosis } = useConnectionDiagnosis(environmentId, presentation);
  const reorder = useAtomCommand(environmentCatalog.reorderRoutes, "route reorder");
  const removeRoute = useAtomCommand(environmentCatalog.removeRoute, "route removal");
  const [pending, setPending] = useState<ReadonlyArray<string> | null>(null);
  const saved = entry === undefined ? [] : connectionRoutes(entry);
  const savedIds = saved.map((route) => connectionRouteId(route.target));
  const shownPending = pendingRouteOrder(pending, savedIds);
  // Dropped during render so a stale order never outlives the save it was for.
  if (pending !== null && shownPending === null) setPending(null);
  if (entry === undefined) return null;
  const order = shownPending ?? savedIds;
  const refusedRouteIds = presentation?.refusedRouteIds ?? [];
  const byId = new Map(saved.map((route) => [connectionRouteId(route.target), route]));
  const routes = order.flatMap((id) => byId.get(id) ?? []);
  const activeRouteId =
    props.connected && Option.isSome(prepared) ? connectionRouteId(prepared.value.target) : null;
  const unreachableRouteId =
    diagnosis === null || activeRouteId !== null
      ? null
      : Option.isSome(prepared)
        ? connectionRouteId(prepared.value.target)
        : (order[0] ?? null);

  const move = (from: number, to: number) => {
    if (to < 0 || to >= order.length || from === to) return;
    const next = [...order];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved!);
    setPending(next);
    selectionHaptic();
    void reorder({ environmentId, routeIds: next }).then((result) => {
      if (result._tag === "Failure") setPending(null);
    });
  };
  const confirmRemove = (route: ConnectionRoute) =>
    Dialog.confirm({
      title: gt`Remove ${{ route: connectionRouteLabelText(route, messages) }}?`,
      message: connectionRouteAddress(route) ?? undefined,
      confirmText: gt`Remove`,
      destructive: true,
      onConfirm: () =>
        void removeRoute({ environmentId, routeId: connectionRouteId(route.target) }),
    });

  return (
    <MSection
      header={gt`Routes`}
      iconInset
      footer={
        routes.length > 1
          ? gt`Matter tries each route in this order. Tap one to move or remove it.`
          : gt`Add another address, like a tailnet name, to reach this machine away from home.`
      }
    >
      {routes.map((route, index) => {
        const id = connectionRouteId(route.target);
        const label = connectionRouteLabelText(route, messages);
        const address = connectionRouteAddress(route);
        const refused = refusedRouteIds.includes(id);
        const inUse = id === activeRouteId;
        // The route's state rides the subtitle, so a long address keeps the row's width at large sizes.
        const subtitle = [
          address === null
            ? null
            : isLearned(route)
              ? gt`${{ address }} · found automatically`
              : address,
          inUse
            ? gt`In Use`
            : refused
              ? gt`Sign-in refused. Pair this address again with Add Route.`
              : id === unreachableRouteId
                ? gt`Unreachable`
                : null,
        ]
          .filter((part) => part !== null)
          .join("\n");
        const removable = canRemoveRoute(routes, route);
        const actions: MenuAction[] = [
          ...(index > 0 ? [{ id: "up", title: gt`Move Up`, image: "arrow.up" }] : []),
          ...(index < routes.length - 1
            ? [{ id: "down", title: gt`Move Down`, image: "arrow.down" }]
            : []),
          ...(removable
            ? [
                {
                  id: "remove",
                  title: gt`Remove Route`,
                  image: "trash",
                  attributes: { destructive: true },
                },
              ]
            : []),
        ];
        const row = (
          <MRow
            key={id}
            leading={
              <MLeading>
                <MSymbol
                  name={ROUTE_SYMBOLS[connectionRouteKind(route)]}
                  size={20}
                  color="secondaryLabel"
                />
              </MLeading>
            }
            title={label}
            subtitle={subtitle.length > 0 ? subtitle : null}
            accessory="none"
          />
        );
        return actions.length === 0 ? (
          row
        ) : (
          <AccessibleMenuView
            key={id}
            actions={actions}
            themeVariant={scheme === "dark" ? "dark" : "light"}
            shouldOpenOnLongPress={false}
            onPressAction={({ nativeEvent }) => {
              if (nativeEvent.event === "up") move(index, index - 1);
              else if (nativeEvent.event === "down") move(index, index + 1);
              else if (nativeEvent.event === "remove") confirmRemove(route);
            }}
          >
            {row}
          </AccessibleMenuView>
        );
      })}
      <MRow
        action
        leading={
          <MLeading>
            <MSymbol name="plus" size={20} color="secondaryLabel" />
          </MLeading>
        }
        title={gt`Add Route…`}
        accessory="none"
        onPress={props.onAddRoute}
      />
    </MSection>
  );
}

/** What this device may do on the machine, as the route in use granted it. */
/** The session's permissions on the route in use, read once for the row and its page. */
function useMachinePermissions(environmentId: EnvironmentId, connected: boolean) {
  const messages = useMessages();
  const sessionResult = useAtomValue(environmentSession.sessionStateAtom(environmentId));
  const session = AsyncResult.getOrElse(sessionResult, () => null);
  const ready =
    connected &&
    sessionResult._tag !== "Failure" &&
    !sessionResult.waiting &&
    session?.authenticated === true;
  if (!ready || session === null) {
    return {
      scopes: null,
      unavailable: sessionPermissionsUnavailableMessage(
        {
          connected,
          failed: sessionResult._tag === "Failure",
          rejected:
            sessionResult._tag !== "Failure" &&
            !sessionResult.waiting &&
            session?.authenticated === false,
        },
        messages,
      ),
    };
  }
  return {
    scopes: AUTH_SCOPE_OPTIONS.map((option) => ({
      ...option,
      granted: sessionGrantsScope(session, option.scope),
    })),
    unavailable: null,
  };
}

/** One row summing up what this device may do on the machine; the list is a page of its own. */
export function MachinePermissionsSection(props: {
  readonly environmentId: EnvironmentId;
  readonly connected: boolean;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const { scopes, unavailable } = useMachinePermissions(props.environmentId, props.connected);
  const granted = scopes?.filter((scope) => scope.granted).length ?? 0;
  // At accessibility sizes the summary goes under the title, as Settings does, so neither breaks.
  const stacked = useWindowDimensions().fontScale >= 1.6;
  const summary =
    scopes === null
      ? gt`Unavailable`
      : granted === scopes.length
        ? gt`Full Access`
        : gt`${{ granted }} of ${{ total: scopes.length }}`;
  return (
    <MSection footer={unavailable ?? undefined}>
      <MRow
        title={gt`Permissions`}
        value={stacked ? null : summary}
        subtitle={stacked ? summary : null}
        disabled={scopes === null}
        onPress={props.onOpen}
      />
    </MSection>
  );
}

export function MachinePermissionsList(props: {
  readonly environmentId: EnvironmentId;
  readonly connected: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const tint = useMatterTint();
  const { scopes, unavailable } = useMachinePermissions(props.environmentId, props.connected);
  if (scopes === null) {
    return <MSection footer={unavailable ?? undefined}>{null}</MSection>;
  }
  return (
    <MSection
      footer={gt`Applies to the route in use. Other routes may have different permissions and have not been checked.`}
    >
      {scopes.map(({ scope, title, description, granted }) => (
        <MRow
          key={scope}
          title={messages(title)}
          subtitle={messages(description)}
          accessory={
            <MSymbol
              name={granted ? "checkmark" : "minus"}
              size={17}
              weight="semibold"
              color="tertiaryLabel"
              tintColor={granted ? tint : undefined}
              accessibilityLabel={granted ? gt`Allowed` : gt`Not granted`}
            />
          }
        />
      ))}
    </MSection>
  );
}
