import { shortHostLabel } from "@t3tools/client-runtime/matter/host-label";
import type { SFSymbol } from "expo-symbols";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { Children, type ComponentRef, type ReactNode, type Ref } from "react";
import { Pressable, StyleSheet, Text, View, type ColorValue } from "react-native";

import Animated from "react-native-reanimated";
import { usePressScale } from "../ui/motion";
import { useWorkspaceEnvironments } from "../../../../state/workspace";
import { machineStatus } from "../machines/machineStatus";
import { useNotConnected, useOpenMachines } from "../machines/useMachineTrouble";
import { GlassControl } from "../ui/GlassMaterial";
import { DuoRailGlyph } from "../navigation/DuoRailGlyph";
import { MSymbol } from "../ui/MSymbol";
import { MStatusDot, type MatterStatusTone } from "../ui/MStatusDot";
import { MatterColors, MatterSpace, useMatterFillInk, useMatterTintFill } from "../ui/tokens";

/**
 * Where the page's bar sets its title and subtitle under iOS 26, below the bar's top (measured at
 * 3x on the Duo): the wordmark and the machine sit on the same two baselines, so the sidebar and
 * the page read as one bar.
 */
const TITLE_LINE = 18;
const TITLE_TOP = 8;
const SUBTITLE_LINE = 15;
/** Nav bar titles barely grow with Dynamic Type; these two keep step with the page's. */
const HEADER_TEXT_GROWTH = 1.2;

/**
 * The sidebar's header, one compact row like the page's bar beside it: the wordmark over the
 * machine its chats come from (with its connection light), and its buttons sharing one glass
 * capsule on the trailing content edge, as UIKit groups adjacent bar buttons.
 */
export function SidebarHeader({
  titleRef,
  ...props
}: {
  readonly top: number;
  readonly edge: number;
  readonly trailing: number;
  readonly titleRef?: Ref<ComponentRef<typeof Text>>;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const machine = useMachineLine();
  const notConnected = useNotConnected();
  const openMachines = useOpenMachines();
  return (
    <View
      style={[
        styles.header,
        { marginTop: props.top, paddingLeft: props.edge, paddingRight: props.trailing },
      ]}
    >
      <View style={styles.titles}>
        <Text
          ref={titleRef}
          accessibilityRole="header"
          numberOfLines={1}
          maxFontSizeMultiplier={HEADER_TEXT_GROWTH}
          style={[styles.title, { color: MatterColors.label }]}
        >
          Matter
        </Text>
        {notConnected ? (
          // On the machine's own line, so it moves nothing.
          <Pressable
            accessibilityRole="button"
            accessibilityHint={gt`Showing saved chats. Check your machines.`}
            hitSlop={{ top: 14, bottom: 14, left: 12, right: 12 }}
            onPress={openMachines}
            style={({ pressed }) => [styles.machine, { opacity: pressed ? 0.6 : 1 }]}
          >
            <MStatusDot tone="failed" size={6} />
            <Text
              numberOfLines={1}
              maxFontSizeMultiplier={HEADER_TEXT_GROWTH}
              style={[styles.subtitle, { color: MatterColors.secondaryInk }]}
            >
              {gt`Not connected`}
            </Text>
            <MSymbol name="chevron.forward" size={9} weight="semibold" color="secondaryLabel" />
          </Pressable>
        ) : machine ? (
          <View
            accessible
            accessibilityLabel={`${machine.label}, ${machine.status}`}
            style={styles.machine}
          >
            <MStatusDot tone={machine.tone} size={6} />
            <Text
              numberOfLines={1}
              maxFontSizeMultiplier={HEADER_TEXT_GROWTH}
              style={[styles.subtitle, { color: MatterColors.secondaryLabel }]}
            >
              {machine.label}
            </Text>
          </View>
        ) : null}
      </View>
      {Children.toArray(props.children).length > 0 ? (
        <GlassControl radius={MatterSpace.hit / 2} style={styles.group}>
          {props.children}
        </GlassControl>
      ) : null}
    </View>
  );
}

/**
 * A header button: its glyph in a 44pt slot of the header's capsule. The large content viewer
 * shows its name.
 */
export function SidebarIconButton({
  ref,
  ...props
}: {
  readonly icon: SFSymbol;
  readonly label: string;
  readonly onPress: () => void;
  readonly tint?: ColorValue;
  /** In use (a filter, the page it opens): a filled disc, as Mail fills its filter button. */
  readonly active?: boolean;
  readonly expanded?: boolean;
  readonly size?: number;
  readonly ref?: Ref<ComponentRef<typeof View>>;
}) {
  const press = usePressScale({ scale: 0.94 });
  const fill = useMatterTintFill();
  const ink = useMatterFillInk();
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={props.expanded === undefined ? undefined : { expanded: props.expanded }}
      accessibilityShowsLargeContentViewer
      accessibilityLargeContentTitle={props.label}
      onPress={props.onPress}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      style={styles.button}
    >
      <Animated.View
        style={[press.style, props.active ? [styles.activeDisc, { backgroundColor: fill }] : null]}
      >
        {/* The rail draws compose as a plus, which beside a list's title would say "add one". */}
        {props.icon === "square.and.pencil" ? (
          <MSymbol name={props.icon} size={19} weight="medium" color="label" />
        ) : (
          <DuoRailGlyph
            name={props.icon}
            size={props.size ?? 19}
            tintColor={props.active ? ink : (props.tint ?? MatterColors.label)}
          />
        )}
      </Animated.View>
    </Pressable>
  );
}

/**
 * The machine the sidebar's chats come from, or how many: green while all are connected, red while
 * none can be reached, grey between (some offline or still connecting).
 */
function useMachineLine(): {
  readonly label: string;
  readonly status: string;
  readonly tone: MatterStatusTone;
} | null {
  const gt = useGT();
  const m = useMessages();
  const machines = useWorkspaceEnvironments().filter((environment) => environment.isEnabled);
  const count = machines.length;
  if (count === 0) return null;
  const states = machines.map((machine) => machineStatus(machine, m));
  const connecting = machines.some(
    (machine) =>
      machine.connectionState === "connecting" || machine.connectionState === "reconnecting",
  );
  const weakest =
    states.find((state) => state.tone === "failed") ??
    states.find((state) => state.tone === "offline") ??
    states[0]!;
  const tone: MatterStatusTone = states.every((state) => state.tone === "running")
    ? "running"
    : states.some((state) => state.tone === "running") || connecting
      ? "offline"
      : "failed";
  return {
    label:
      count === 1
        ? shortHostLabel(machines[0]!.environmentLabel)
        : gt`${plural({ count }, { one: part`${{ count }} machine`, other: part`${{ count }} machines` })}`,
    status: weakest.label,
    tone,
  };
}

const styles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", minHeight: 48 },
  titles: {
    flex: 1,
    minWidth: 0,
    paddingTop: TITLE_TOP,
    paddingBottom: 6,
    alignSelf: "flex-start",
  },
  title: { fontSize: 15, lineHeight: TITLE_LINE, fontWeight: "600", letterSpacing: -0.2 },
  // UIKit sets the subtitle 1pt closer under the title than a 15pt line box leaves.
  machine: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: -1 },
  subtitle: { flexShrink: 1, fontSize: 12, lineHeight: SUBTITLE_LINE },
  group: {
    height: MatterSpace.hit,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 2,
  },
  button: {
    width: MatterSpace.hit,
    height: MatterSpace.hit,
    alignItems: "center",
    justifyContent: "center",
  },
  activeDisc: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
});
