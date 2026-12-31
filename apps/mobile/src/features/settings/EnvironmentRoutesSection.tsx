import { useAtomValue } from "@effect/atom-react";
import {
  type ConnectionRoute,
  connectionRouteId,
  connectionRouteKind,
  connectionRouteLabelText,
  connectionRoutes,
  type EnvironmentPresentation,
  pendingRouteOrder,
  type SupervisorConnectionState,
} from "@t3tools/client-runtime/connection";
import {
  CONNECTION_ROUTE_ICONS,
  connectionRouteStatus,
} from "@t3tools/client-runtime/environment-page";
import { dropIndex, gapShift, type RowPlace } from "@t3tools/client-runtime/grouped-row-drag";
import * as Haptics from "expo-haptics";
import * as Option from "effect/Option";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";

import { HoldDragRow } from "../../components/ui/HoldDragRow";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { environmentCatalog } from "../../connection/catalog";
import { cn } from "../../lib/cn";
import { relayEnvironmentDiscovery } from "../../state/relay";
import { useAtomCommand } from "../../state/use-atom-command";
import { useConnectionDiagnosis } from "../connection/ConnectionDiagnosisDetails";
import { SettingsSection } from "./components/SettingsSection";

type Place = RowPlace<{ readonly group: string; readonly id: string }>;

<<<<<<< refs/up/ours
const ROUTE_ICONS: Record<ConnectionRouteKind, AppSymbolName> = {
  relay: "cloud.fill",
  loopback: "desktopcomputer",
  lan: "wifi",
  tailnet: "point.3.connected.trianglepath.dotted",
  vpn: { ios: "lock.shield", android: "lock" },
  public: "globe",
  ssh: "terminal",
};

export function EnvironmentRoutesSection({
  environmentId,
  connected,
  onAddRoute,
}: {
  readonly environmentId: EnvironmentId;
  readonly connected: boolean;
  readonly onAddRoute: () => void;
||||||| refs/up/base
const ROUTE_ICONS: Record<ConnectionRouteKind, AppSymbolName> = {
  relay: "cloud",
  loopback: "desktopcomputer",
  lan: "wifi",
  tailnet: "point.3.connected.trianglepath.dotted",
  vpn: { ios: "lock.shield", android: "lock" },
  public: "globe",
  ssh: "terminal",
};

export function EnvironmentRoutesSection({
  environmentId,
  connected,
  onAddRoute,
}: {
  readonly environmentId: EnvironmentId;
  readonly connected: boolean;
  readonly onAddRoute: () => void;
=======
/** The saved routes in the order they are tried. Holding one drags it. */
export function EnvironmentRoutesSection(props: {
  readonly presentation: EnvironmentPresentation;
  readonly active: ConnectionRoute | null;
  readonly failure: SupervisorConnectionState["lastFailure"];
  /** The page stands still while a row is dragged. */
  /** The route being dragged, or null once it was dropped. */
  readonly onDragging: (routeId: string | null) => void;
  readonly onOpen: (routeId: string) => void;
  readonly onAdd: () => void;
>>>>>>> refs/up/theirs
}) {
  const gt = useGT();
<<<<<<< refs/up/ours
  const messages = useMessages();
  const entry = useAtomValue(environmentCatalog.catalogValueAtom).entries.get(environmentId);
  const prepared = useAtomValue(environmentSession.preparedConnectionValueAtom(environmentId));
  const presentation = useAtomValue(environmentPresentations.presentationAtom(environmentId));
  const refusedRouteIds = presentation?.refusedRouteIds ?? [];
  const { diagnosis } = useConnectionDiagnosis(environmentId, presentation);
  const sessionResult = useAtomValue(environmentSession.sessionStateAtom(environmentId));
  const session = AsyncResult.getOrElse(sessionResult, () => null);
  const [permissionsOpen, setPermissionsOpen] = useState(false);
||||||| refs/up/base
  const messages = useMessages();
  const entry = useAtomValue(environmentCatalog.catalogValueAtom).entries.get(environmentId);
  const prepared = useAtomValue(environmentSession.preparedConnectionValueAtom(environmentId));
  const refusedRouteIds =
    useAtomValue(environmentPresentations.presentationAtom(environmentId))?.refusedRouteIds ?? [];
  const sessionResult = useAtomValue(environmentSession.sessionStateAtom(environmentId));
  const session = AsyncResult.getOrElse(sessionResult, () => null);
  const [permissionsOpen, setPermissionsOpen] = useState(false);
=======
  const m = useMessages();
  const { presentation, active } = props;
  const { entry, refusedRouteIds } = presentation;
  const { environmentId } = entry.target;
>>>>>>> refs/up/theirs
  const reorder = useAtomCommand(environmentCatalog.reorderRoutes, "route reorder");
  const relayOffline = useAtomValue(
    relayEnvironmentDiscovery.stateValueAtom,
    ({ environments }) =>
      Option.getOrNull(environments.get(environmentId)?.status ?? Option.none())?.status ===
      "offline",
  );
  const saved = connectionRoutes(entry);
  const savedIds = saved.map((route) => connectionRouteId(route.target));
  const [pending, setPending] = useState<ReadonlyArray<string> | null>(null);
  const shownPending = pendingRouteOrder(pending, savedIds);
  // Dropped during render so a stale order never outlives the save it was for.
  if (pending !== null && shownPending === null) setPending(null);
  const order = shownPending ?? savedIds;
  const byId = new Map(saved.map((route) => [connectionRouteId(route.target), route]));
  const { fontScale } = useWindowDimensions();
  // Large text puts a route's state under its name.
  const lines = fontScale >= 1.5 ? 46 : 24;
  const rowHeight = Math.max(56, Math.ceil(lines * fontScale) + 32);
  const [drag, setDrag] = useState<{ readonly place: Place; readonly translation: number } | null>(
    null,
  );
  // A route found by itself can go away while it is held, and its row can't report the end then.
  if (drag !== null && !order.includes(drag.place.row.id)) setDrag(null);
  const to = drag === null ? 0 : dropIndex(drag.place, drag.translation, rowHeight);

<<<<<<< refs/up/ours
  const byId = new Map(saved.map((route) => [connectionRouteId(route.target), route]));
  const routes = order.flatMap((id) => byId.get(id) ?? []);
  const activeRouteId =
    connected && Option.isSome(prepared) ? connectionRouteId(prepared.value.target) : null;
  // The route the failing connection last tried; it turns In use once it answers.
  const unreachableRouteId =
    diagnosis === null || activeRouteId !== null
      ? null
      : Option.isSome(prepared)
        ? connectionRouteId(prepared.value.target)
        : (order[0] ?? null);
  // A code is minted over the live session, on a host that can bind it to this device.
  const canMintDirectPairing =
    signsInThroughConnect(
      routes.find((route) => connectionRouteId(route.target) === activeRouteId),
    ) &&
    Option.isSome(prepared) &&
    ConnectionOnboarding.supportsDirectPairing(prepared.value.descriptor);

  const commit = (next: ReadonlyArray<string>) => {
||||||| refs/up/base
  const byId = new Map(saved.map((route) => [connectionRouteId(route.target), route]));
  const routes = order.flatMap((id) => byId.get(id) ?? []);
  const activeRouteId =
    connected && Option.isSome(prepared) ? connectionRouteId(prepared.value.target) : null;
  // A code is minted over the live session, on a host that can bind it to this device.
  const canMintDirectPairing =
    signsInThroughConnect(
      routes.find((route) => connectionRouteId(route.target) === activeRouteId),
    ) &&
    Option.isSome(prepared) &&
    ConnectionOnboarding.supportsDirectPairing(prepared.value.descriptor);

  const commit = (next: ReadonlyArray<string>) => {
=======
  const drop = (place: Place, translation: number, cancelled: boolean) => {
    if (drag?.place.row.id !== place.row.id) return;
    setDrag(null);
    props.onDragging(null);
    const target = dropIndex(place, translation, rowHeight);
    if (cancelled || target === place.index) return;
    const next = order.filter((id) => id !== place.row.id);
    next.splice(target, 0, place.row.id);
>>>>>>> refs/up/theirs
    setPending(next);
    void reorder({ environmentId, routeIds: next }).then((result) => {
      if (result._tag === "Failure") setPending(null);
    });
  };

  return (
    <SettingsSection
      title={gt`Routes`}
      footer={
        order.length > 1 ? gt`Tried from top to bottom. Hold and drag to reorder.` : undefined
      }
    >
      {order.map((id, index) => {
        const route = byId.get(id);
        if (route === undefined) return null;
        const place: Place = { row: { group: "routes", id }, index, count: order.length };
        const lifted = drag?.place.row.id === id;
        const status = connectionRouteStatus(
          route,
          {
            enabled: entry.enabled,
            connected: active !== null,
            active,
            refusedRouteIds,
            failure: props.failure,
            relayOffline,
          },
          m,
        );
        return (
<<<<<<< refs/up/ours
          <RouteRow
            key={`${id}:${drops}`}
            route={route}
            position={index + 1}
            count={routes.length}
            inUse={id === activeRouteId}
            unreachable={id === unreachableRouteId && !refusedRouteIds.includes(id)}
            refused={refusedRouteIds.includes(id)}
            editing={editing}
            offset={index === dragFrom ? (drag?.translation ?? 0) : shift}
            lifted={index === dragFrom}
            onHeight={(height) =>
              setHeights((current) =>
                current.get(id) === height ? current : new Map(current).set(id, height),
              )
            }
            onDragStart={() => setDrag({ id, translation: 0 })}
            onDragMove={(translation) => setDrag({ id, translation })}
            onDragEnd={(translation, cancelled) => {
              setDrag(null);
              setDrops((count) => count + 1);
              if (!cancelled) move(index, dropIndex(index, translation));
||||||| refs/up/base
          <RouteRow
            key={`${id}:${drops}`}
            route={route}
            position={index + 1}
            count={routes.length}
            inUse={id === activeRouteId}
            refused={refusedRouteIds.includes(id)}
            editing={editing}
            offset={index === dragFrom ? (drag?.translation ?? 0) : shift}
            lifted={index === dragFrom}
            onHeight={(height) =>
              setHeights((current) =>
                current.get(id) === height ? current : new Map(current).set(id, height),
              )
            }
            onDragStart={() => setDrag({ id, translation: 0 })}
            onDragMove={(translation) => setDrag({ id, translation })}
            onDragEnd={(translation, cancelled) => {
              setDrag(null);
              setDrops((count) => count + 1);
              if (!cancelled) move(index, dropIndex(index, translation));
=======
          <HoldDragRow
            key={id}
            enabled={order.length > 1}
            height={rowHeight}
            offset={lifted ? drag.translation : gapShift(place, drag?.place ?? null, to, rowHeight)}
            glides={drag !== null && !lifted}
            raised={lifted}
            onStart={(_view, translation) => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
              setDrag({ place, translation });
              props.onDragging(id);
>>>>>>> refs/up/theirs
            }}
            onMove={(translation) => setDrag({ place, translation })}
            onEnd={(translation, cancelled) => drop(place, translation, cancelled)}
          >
            <View className={cn("flex-1 justify-center bg-grouped-card", lifted && "shadow-md")}>
              <ListRow
                icon={CONNECTION_ROUTE_ICONS[connectionRouteKind(route)]}
                label={connectionRouteLabelText(route, m)}
                oneLine
                held={order.length > 1}
                {...(status === null ? {} : { detail: status.text, detailTone: status.tone })}
                onPress={() => props.onOpen(id)}
              />
              {/* Inside the row, whose height the drag counts in. */}
              <View
                className="absolute bottom-0 left-4 right-0 bg-border-subtle"
                style={{ height: StyleSheet.hairlineWidth }}
              />
            </View>
          </HoldDragRow>
        );
      })}
      <ListActionRow icon="plus" label={gt`Add route`} onPress={props.onAdd} />
    </SettingsSection>
  );
}
<<<<<<< refs/up/ours

function RouteRow(props: {
  readonly route: ConnectionRoute;
  readonly position: number;
  readonly count: number;
  readonly inUse: boolean;
  readonly unreachable: boolean;
  readonly refused: boolean;
  readonly editing: boolean;
  readonly offset: number;
  readonly lifted: boolean;
  readonly onHeight: (height: number) => void;
  readonly onDragStart: () => void;
  readonly onDragMove: (translation: number) => void;
  readonly onDragEnd: (translation: number, cancelled: boolean) => void;
  readonly onStep: (direction: "up" | "down") => void;
  readonly onRemove: (() => void) | undefined;
  readonly pairingRouteId: string | null;
  readonly onPairDirectly: (() => void) | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { route, lifted, offset } = props;
  const pairing = props.pairingRouteId === connectionRouteId(route.target);
  const label = connectionRouteLabelText(route, messages);
  const address = connectionRouteAddress(route);
  const refusedHint =
    props.refused && address !== null
      ? gt`The host refused this device's sign-in. Pair this address again with Add route.`
      : null;
  const style = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: lifted
          ? offset
          : withTiming(offset, { duration: 160, reduceMotion: ReduceMotion.System }),
      },
    ],
    zIndex: lifted ? 1 : 0,
  }));
  return (
    <Reanimated.View
      style={style}
      onLayout={(event) => props.onHeight(event.nativeEvent.layout.height)}
      className={cn("flex-row items-center gap-4 pl-4", lifted && "bg-grouped-card shadow-md")}
    >
      {props.editing && props.onRemove ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Remove ${{ route: label }} route`}
          hitSlop={8}
          onPress={props.onRemove}
          className="active:opacity-70"
        >
          <SymbolView
            name="xmark.circle.fill"
            size={REMOVE_SIZE}
            tintColorClassName="accent-danger-foreground"
            type="monochrome"
          />
        </Pressable>
      ) : props.editing ? (
        <View style={{ width: REMOVE_SIZE }} />
      ) : null}
      <View
        accessible
        accessibilityLabel={[
          label,
          address,
          isLearned(route) ? gt`Found automatically` : null,
          isPairedOverConnect(route) ? gt`Paired directly` : null,
          isPairedOverConnect(route)
            ? gt`Removed when you sign out of T3 Connect or switch accounts.`
            : null,
          props.inUse ? gt`In use` : null,
          props.unreachable ? gt`Unreachable` : null,
          props.refused ? gt`Sign-in refused` : null,
          gt`Route ${{ position: props.position }} of ${{ count: props.count }}`,
          refusedHint,
        ]
          .filter((part) => part !== null)
          .join(", ")}
        className={cn(
          "min-w-0 flex-1 flex-row items-center gap-4 py-4 android:py-3",
          address !== null ? "android:min-h-18" : "android:min-h-14",
          !props.editing && props.onPairDirectly === undefined && "pr-4",
        )}
      >
        <SymbolView
          name={ROUTE_ICONS[connectionRouteKind(route)]}
          size={ICON_SIZE}
          tintColorClassName="accent-icon"
          type="monochrome"
          weight="regular"
        />
        <View className="min-w-0 flex-1 gap-0.5 android:gap-1">
          <View className="flex-row items-center gap-2">
            <Text numberOfLines={1} className="shrink text-lg text-foreground android:text-base">
              {label}
            </Text>
            {props.inUse ? (
              <StatusPill
                {...connectionTone("connected", undefined, messages)}
                label={gt`In use`}
                size="compact"
              />
            ) : null}
            {props.unreachable ? (
              <StatusPill {...connectionTone("error")} label={gt`Unreachable`} size="compact" />
            ) : null}
            {props.refused ? (
              <StatusPill
                {...connectionTone("error", undefined, messages)}
                label={gt`Sign-in refused`}
                size="compact"
              />
            ) : null}
          </View>
          {address !== null ? (
            <Text numberOfLines={1} className="text-sm text-foreground-muted">
              {isLearned(route)
                ? gt`${{ address }} · found automatically`
                : isPairedOverConnect(route)
                  ? gt`${{ address }} · paired directly`
                  : address}
            </Text>
          ) : null}
          {refusedHint !== null ? (
            <Text className="text-sm text-foreground-muted">{refusedHint}</Text>
          ) : null}
        </View>
      </View>
      {!props.editing && props.onPairDirectly ? (
        <View className="pr-4">
          <Button
            label={pairing ? gt`Pairing…` : gt`Pair directly`}
            tone="text"
            disabled={props.pairingRouteId !== null}
            loading={pairing}
            onPress={props.onPairDirectly}
          />
        </View>
      ) : null}
      {props.editing ? (
        <SettingsDragHandle
          title={label}
          canMoveUp={props.position > 1}
          canMoveDown={props.position < props.count}
          onStart={props.onDragStart}
          onMove={props.onDragMove}
          onEnd={props.onDragEnd}
          onStep={props.onStep}
        />
      ) : null}
    </Reanimated.View>
  );
}
||||||| refs/up/base

function RouteRow(props: {
  readonly route: ConnectionRoute;
  readonly position: number;
  readonly count: number;
  readonly inUse: boolean;
  readonly refused: boolean;
  readonly editing: boolean;
  readonly offset: number;
  readonly lifted: boolean;
  readonly onHeight: (height: number) => void;
  readonly onDragStart: () => void;
  readonly onDragMove: (translation: number) => void;
  readonly onDragEnd: (translation: number, cancelled: boolean) => void;
  readonly onStep: (direction: "up" | "down") => void;
  readonly onRemove: (() => void) | undefined;
  readonly pairingRouteId: string | null;
  readonly onPairDirectly: (() => void) | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { route, lifted, offset } = props;
  const pairing = props.pairingRouteId === connectionRouteId(route.target);
  const label = connectionRouteLabelText(route, messages);
  const address = connectionRouteAddress(route);
  const refusedHint =
    props.refused && address !== null
      ? gt`The host refused this device's sign-in. Pair this address again with Add route.`
      : null;
  const style = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: lifted
          ? offset
          : withTiming(offset, { duration: 160, reduceMotion: ReduceMotion.System }),
      },
    ],
    zIndex: lifted ? 1 : 0,
  }));
  return (
    <Reanimated.View
      style={style}
      onLayout={(event) => props.onHeight(event.nativeEvent.layout.height)}
      className={cn("flex-row items-center gap-4 pl-4", lifted && "bg-grouped-card shadow-md")}
    >
      {props.editing && props.onRemove ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Remove ${{ route: label }} route`}
          hitSlop={8}
          onPress={props.onRemove}
          className="active:opacity-70"
        >
          <SymbolView
            name="xmark.circle.fill"
            size={REMOVE_SIZE}
            tintColorClassName="accent-danger-foreground"
            type="monochrome"
          />
        </Pressable>
      ) : props.editing ? (
        <View style={{ width: REMOVE_SIZE }} />
      ) : null}
      <View
        accessible
        accessibilityLabel={[
          label,
          address,
          isLearned(route) ? gt`Found automatically` : null,
          isPairedOverConnect(route) ? gt`Paired directly` : null,
          isPairedOverConnect(route)
            ? gt`Removed when you sign out of T3 Connect or switch accounts.`
            : null,
          props.inUse ? gt`In use` : null,
          props.refused ? gt`Sign-in refused` : null,
          gt`Route ${{ position: props.position }} of ${{ count: props.count }}`,
          refusedHint,
        ]
          .filter((part) => part !== null)
          .join(", ")}
        className={cn(
          "min-w-0 flex-1 flex-row items-center gap-4 py-4 android:py-3",
          address !== null ? "android:min-h-18" : "android:min-h-14",
          !props.editing && props.onPairDirectly === undefined && "pr-4",
        )}
      >
        <SymbolView
          name={ROUTE_ICONS[connectionRouteKind(route)]}
          size={ICON_SIZE}
          tintColorClassName="accent-icon"
          type="monochrome"
          weight="regular"
        />
        <View className="min-w-0 flex-1 gap-0.5 android:gap-1">
          <View className="flex-row items-center gap-2">
            <Text numberOfLines={1} className="shrink text-lg text-foreground android:text-base">
              {label}
            </Text>
            {props.inUse ? (
              <StatusPill
                {...connectionTone("connected", undefined, messages)}
                label={gt`In use`}
                size="compact"
              />
            ) : null}
            {props.refused ? (
              <StatusPill
                {...connectionTone("error", undefined, messages)}
                label={gt`Sign-in refused`}
                size="compact"
              />
            ) : null}
          </View>
          {address !== null ? (
            <Text numberOfLines={1} className="text-sm text-foreground-muted">
              {isLearned(route)
                ? gt`${{ address }} · found automatically`
                : isPairedOverConnect(route)
                  ? gt`${{ address }} · paired directly`
                  : address}
            </Text>
          ) : null}
          {refusedHint !== null ? (
            <Text className="text-sm text-foreground-muted">{refusedHint}</Text>
          ) : null}
        </View>
      </View>
      {!props.editing && props.onPairDirectly ? (
        <View className="pr-4">
          <Button
            label={pairing ? gt`Pairing…` : gt`Pair directly`}
            tone="text"
            disabled={props.pairingRouteId !== null}
            loading={pairing}
            onPress={props.onPairDirectly}
          />
        </View>
      ) : null}
      {props.editing ? (
        <SettingsDragHandle
          title={label}
          canMoveUp={props.position > 1}
          canMoveDown={props.position < props.count}
          onStart={props.onDragStart}
          onMove={props.onDragMove}
          onEnd={props.onDragEnd}
          onStep={props.onStep}
        />
      ) : null}
    </Reanimated.View>
  );
}
=======
>>>>>>> refs/up/theirs
