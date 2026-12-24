import { useAtomValue } from "@effect/atom-react";
import { useIsFocused } from "@react-navigation/native";
import { usageLimitDisplayPercent } from "@t3tools/shared/usageLimits";
import { useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { useNowMinuteMs } from "../../../../lib/clock";
import { usageLimitsShowUsedAtom } from "../../../../state/preferences";
import { environmentPresentations } from "../../../../state/presentation";
import { useRemoteConnectionStatus } from "../../../../state/use-remote-environment-registry";
import { useAtomValueWhileVisible } from "../../../home/home-route-visibility";
import { machineStatus } from "../machines/machineStatus";
import { useMachineTrouble } from "../machines/useMachineTrouble";
import { tapHaptic } from "../ui/haptics";
import { MRowTile } from "../ui/MList";
import { MStatusDot } from "../ui/MStatusDot";
import { MText } from "../ui/MText";
import {
  MatterColors,
  MatterSpace,
  MatterTile,
  readableColumn,
  useAccessibilityTextSize,
  useMatterTint,
  usePageMargins,
} from "../ui/tokens";
import { UsageGauge } from "../usage/UsageGauge";
import { buildUsageSections } from "../usage/usageModel";
import { BAR_CARD } from "./BarNowCards";

/**
 * The Glass Bar's Settings opens on what is alive: the machines this device reaches and the
 * tightest usage limit, as two cards in the bar's card family, ahead of the grouped rows.
 */
export function BarSettingsHero(props: {
  readonly onMachines: () => void;
  readonly onUsage: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const tint = useMatterTint();
  const margins = usePageMargins();
  const stacked = useAccessibilityTextSize();
  const focused = useIsFocused();
  const now = useNowMinuteMs(focused);
  const { connectedEnvironments } = useRemoteConnectionStatus();
  const presentations = useAtomValueWhileVisible(
    environmentPresentations.presentationsWithProvidersAtom,
    focused,
  );

  const machines = connectedEnvironments;
  const connected = machines.filter((machine) => machine.connectionState === "connected");
  const lead = connected[0] ?? machines[0];
  const status = lead ? machineStatus(lead, m) : null;
  const machineTitle =
    machines.length === 0
      ? gt`No Machines`
      : machines.length === 1
        ? (lead?.environmentLabel ?? gt`Machine`)
        : gt`${{ count: machines.length }} Machines`;
  const trouble = useMachineTrouble();
  const machineLine =
    trouble !== null && machines.length > 0
      ? trouble.short
      : machines.length === 0
        ? gt`Pair one to start`
        : machines.length === 1
          ? (status?.label ?? "")
          : gt`${{ connected: connected.length }} connected`;
  const machineTone = connected.length > 0 ? "running" : (status?.tone ?? "offline");

  // The tightest window any provider has left, as the sidebar's footer meter reads it.
  const { sections } = buildUsageSections(presentations, now, m);
  let tightest: { title: string; remaining: number; label: string } | null = null;
  for (const section of sections)
    for (const account of section.accounts)
      for (const window of account.windows)
        if (!tightest || window.remaining < tightest.remaining)
          tightest = {
            title: section.title,
            remaining: window.remaining,
            label: window.label,
          };
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const percent = tightest ? Math.round(tightest.remaining) : null;
  const displayed = percent !== null ? usageLimitDisplayPercent(percent, showUsed) : null;
  // As on Usage: a limit nearly spent turns the meter and its words red.
  const alarm = percent !== null && percent <= 5;
  const low = !alarm && percent !== null && percent <= 25;

  return (
    <View
      style={[
        styles.row,
        stacked && styles.stacked,
        readableColumn(margins),
        { marginBottom: MatterSpace.sectionGap },
      ]}
    >
      <HeroCard
        label={[machineTitle, machineLine].filter(Boolean).join(", ")}
        onPress={props.onMachines}
        glyph={<MRowTile icon={{ glyph: "server", tile: MatterTile.blue }} />}
        title={machineTitle}
      >
        <View style={styles.state}>
          <MStatusDot tone={machineTone} size={BAR_CARD.dot} />
          <MText variant="subheadline" color="secondaryInk" numberOfLines={1} style={styles.fill}>
            {machineLine}
          </MText>
        </View>
      </HeroCard>
      <HeroCard
        label={
          tightest && displayed !== null
            ? showUsed
              ? gt`Usage, ${{ provider: tightest.title }} ${{ window: tightest.label }}, ${{ percent: displayed }}% used`
              : gt`Usage, ${{ provider: tightest.title }} ${{ window: tightest.label }}, ${{ percent: displayed }}% left`
            : gt`Usage`
        }
        onPress={props.onUsage}
        glyph={
          <MRowTile
            icon={{ glyph: "usageLimits", tone: alarm ? "failed" : low ? "needs" : undefined }}
          />
        }
        title={gt`Usage`}
      >
        {tightest && displayed !== null ? (
          <View style={styles.meter}>
            <MText
              variant="subheadline"
              color={alarm ? "errorInk" : "secondaryInk"}
              numberOfLines={1}
            >
              {showUsed
                ? gt`${{ percent: displayed }}% used · ${{ window: tightest.label }}`
                : gt`${{ percent: displayed }}% left · ${{ window: tightest.label }}`}
            </MText>
            {/* An empty capacity gauge draws no fill at all; a red sliver keeps the alarm visible. */}
            <UsageGauge
              value={Math.max(displayed / 100, alarm ? 0.03 : 0)}
              color={alarm ? MatterColors.red : low ? MatterColors.orange : tint}
            />
          </View>
        ) : (
          <MText variant="subheadline" color="secondaryInk" numberOfLines={1}>
            {gt({ context: "no usage limits reported" })`No limits reported`}
          </MText>
        )}
      </HeroCard>
    </View>
  );
}

function HeroCard(props: {
  readonly label: string;
  readonly title: string;
  readonly glyph: ReactNode;
  readonly onPress: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      onPress={() => {
        tapHaptic();
        props.onPress();
      }}
      style={({ pressed }) => [styles.card, { transform: [{ scale: pressed ? 0.97 : 1 }] }]}
    >
      {props.glyph}
      <View style={styles.text}>
        <MText variant="headline" numberOfLines={1}>
          {props.title}
        </MText>
        {props.children}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  row: { flexDirection: "row", gap: BAR_CARD.gap },
  stacked: { flexDirection: "column" },
  card: {
    flex: 1,
    padding: BAR_CARD.pad,
    // Glyph, then words, from the top, so both cards' titles share a line whatever sits below.
    gap: 12,
    borderRadius: BAR_CARD.radius,
    borderCurve: "continuous",
    backgroundColor: MatterColors.groupedCell,
  },
  text: { gap: 4 },
  state: { flexDirection: "row", alignItems: "center", gap: 6 },
  meter: { gap: 8 },
});
