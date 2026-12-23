import { shortHostLabel } from "@t3tools/client-runtime/matter/host-label";
import type { MatterBotActivity } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import {
  ActivityIndicator,
  PlatformColor,
  Pressable,
  StyleSheet,
  useColorScheme,
  View,
  type ColorValue,
} from "react-native";

import type { BotNeedsYouReason, MachineBot } from "../api/matterBots";
import { AccessibleMenuView } from "../ui/AccessibleMenuView";
import { MChevron, useMatterRowTextEdge } from "../ui/MList";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors, useAccessibilityTextSize, useMatterGlyphScale } from "../ui/tokens";
import { MatterBotAvatar } from "./avatar/MatterBotAvatar";
import { roleLine } from "./botText";

const PRESSED = PlatformColor("systemGray4");
const AVATAR = 40;
const GUTTER = 12;
const DOT = 9;

export type BotRowAction =
  | "pin"
  | "unpin"
  | "primary"
  | "unprimary"
  | "open"
  | "artifacts"
  | "files"
  | "computer"
  | "memory"
  | "routines"
  | "email"
  | "calls"
  | "settings";

/** Line two's words for a state that needs saying; null shows the bot's role. */
export function useBotStateWords(
  activity: MatterBotActivity,
  reason: BotNeedsYouReason | null,
): string | null {
  const gt = useGT();
  switch (activity) {
    case "needs-you":
      switch (reason) {
        case "approval":
          return gt`Needs your approval`;
        case "question":
          return gt`Has a question for you`;
        case "plan":
          return gt`Plan ready for review`;
        case "subagent":
          return gt`A subagent needs you`;
        case null:
          return gt`Needs your input`;
      }
    case "working":
      return gt({ context: "a bot is busy" })`Working…`;
    case "waiting":
      return gt`Waiting on background work`;
    case "failed":
      return gt`Its last run failed`;
    case "offline":
      return gt({ context: "a bot that is switched off" })`Paused`;
    case "idle":
      return null;
  }
}

/**
 * A bot in the roster, as a Messages conversation row: the state mark in the gutter, the bot's
 * face, its name over its role or what it is doing, and the machine when there are several.
 */
export function BotRow(props: {
  readonly entry: MachineBot;
  readonly pinned: boolean;
  readonly namesake: boolean;
  readonly compactMachine: boolean;
  readonly disconnected: boolean;
  readonly canEdit: boolean;
  /** Bot Email and Phone Calls are add-ons of the machine the bot lives on. */
  readonly emailOn: boolean;
  readonly callsOn: boolean;
  readonly activity: MatterBotActivity;
  readonly reason: BotNeedsYouReason | null;
  /** The machine's name, when the roster spans several. */
  readonly machine: string | null;
  readonly onAction: (entry: MachineBot, action: BotRowAction) => void;
}) {
  const gt = useGT();
  const dark = useColorScheme() === "dark";
  const scale = useMatterGlyphScale();
  const stacked = useAccessibilityTextSize();
  const onTextLayout = useMatterRowTextEdge();
  const { bot } = props.entry;
  const words = useBotStateWords(props.activity, props.reason);
  const state = props.disconnected
    ? gt`Disconnected`
    : bot.signInSite
      ? gt`Sign in needed on ${{ site: bot.signInSite }}`
      : words;
  const role = roleLine(bot.rolePrompt);
  const handle = props.namesake ? `@${bot.handle}` : null;
  const lineTwo = [handle, state ?? role].filter(Boolean).join(" · ");
  const primary = bot.primary === true;
  const label = [
    bot.name,
    handle,
    primary ? gt`Primary bot` : null,
    state,
    props.machine,
    props.pinned ? gt`Pinned` : null,
  ]
    .filter(Boolean)
    .join(", ");
  // UIKit draws these symbols only when tinted, and only with a plain colour.
  const imageColor = dark ? "#FFFFFF" : "#000000";
  const menu: { id: BotRowAction; title: string; image: string }[] = [
    props.pinned
      ? { id: "unpin", title: gt`Unpin Bot`, image: "pin.slash" }
      : { id: "pin", title: gt`Pin Bot`, image: "pin" },
  ];
  const computer = props.canEdit && bot.enabled && bot.grants.browser;
  if (!props.disconnected) {
    if (computer) {
      if (bot.signInSite) menu.push({ id: "open", title: gt`Open Chat`, image: "bubble.left" });
      menu.push({ id: "computer", title: gt`Computer`, image: "display" });
    }
    menu.push({ id: "artifacts", title: gt`Artifacts`, image: "doc.on.doc" });
    if (bot.mainThreadId) menu.push({ id: "files", title: gt`Files`, image: "folder" });
    if (props.canEdit) {
      menu.push(
        { id: "memory", title: gt`Memory`, image: "brain" },
        { id: "routines", title: gt`Routines`, image: "calendar.badge.clock" },
      );
      if (props.emailOn) {
        menu.push({
          id: "email",
          title: gt`Email`,
          image: "envelope",
        });
      }
      if (props.callsOn && bot.enabled && bot.grants.phoneCalls === true) {
        menu.push({
          id: "calls",
          title: gt({ context: "a bot's phone calls" })`Calls`,
          image: "phone",
        });
      }
      menu.push(
        primary
          ? { id: "unprimary", title: gt`Remove as Primary Bot`, image: "star.slash" }
          : { id: "primary", title: gt`Make Primary Bot`, image: "star" },
        { id: "settings", title: gt`Bot Settings`, image: "gearshape" },
      );
    }
  }
  const open = () => props.onAction(props.entry, computer && bot.signInSite ? "computer" : "open");
  const act = (id: string) => {
    if (id === "activate") return open();
    const action = menu.find((item) => item.id === id);
    if (action) props.onAction(props.entry, action.id);
  };
  return (
    <AccessibleMenuView
      accessible
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={role ?? undefined}
      accessibilityActions={menu.map((item) => ({ name: item.id, label: item.title }))}
      onAccessibilityAction={(event) => act(event.nativeEvent.actionName)}
      actions={menu.map((item) => ({ ...item, imageColor }))}
      title={handle ? `${bot.name} ${handle}` : bot.name}
      themeVariant={dark ? "dark" : "light"}
      shouldOpenOnLongPress
      onPressAction={({ nativeEvent }) => act(nativeEvent.event)}
    >
      <Pressable
        accessible={false}
        onPress={open}
        style={({ pressed }) => [styles.row, pressed ? { backgroundColor: PRESSED } : null]}
      >
        <View style={[styles.gutter, { width: Math.round(GUTTER * Math.min(1.6, scale)) }]}>
          <BotStatusMark activity={props.activity} size={Math.round(DOT * Math.min(1.6, scale))} />
        </View>
        <MatterBotAvatar
          avatar={bot.avatar}
          identity={bot.id}
          size={Math.round(AVATAR * Math.min(1.5, scale))}
          activity={props.activity}
        />
        <View style={styles.text} onLayout={onTextLayout}>
          <View style={styles.titleLine}>
            <MText weight="600" numberOfLines={stacked ? 3 : 1} style={styles.title}>
              {bot.name}
            </MText>
            {props.machine && !stacked ? (
              <MText
                variant="footnote"
                color="secondaryLabel"
                numberOfLines={1}
                style={styles.machine}
              >
                {props.compactMachine ? shortHostLabel(props.machine) : props.machine}
              </MText>
            ) : null}
          </View>
          {lineTwo ? (
            <MText variant="subheadline" color="secondaryLabel" numberOfLines={stacked ? 3 : 2}>
              {lineTwo}
            </MText>
          ) : null}
          {props.machine && stacked ? (
            <MText variant="footnote" color="secondaryLabel">
              {props.machine}
            </MText>
          ) : null}
        </View>
        {primary || props.pinned ? (
          <MSymbol
            name={primary ? "star.fill" : "pin.fill"}
            size={Math.round(13 * Math.min(1.5, scale))}
            color="secondaryLabel"
          />
        ) : null}
        {props.disconnected ? null : <MChevron />}
      </Pressable>
    </AccessibleMenuView>
  );
}

/**
 * The gutter's mark, as the sidebar's chat rows draw it: orange waits on you, red failed, a
 * spinner works, a ring waits on background work; nothing at rest.
 */
export function BotStatusMark(props: {
  readonly activity: MatterBotActivity;
  readonly size: number;
}) {
  const { size } = props;
  const dot = (color: ColorValue) => (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }} />
  );
  switch (props.activity) {
    case "needs-you":
      return dot(MatterColors.orange);
    case "failed":
      return dot(MatterColors.red);
    case "working": {
      const box = size + 4;
      return (
        <View style={[styles.spinner, { width: box, height: box }]}>
          <ActivityIndicator
            size="small"
            color={MatterColors.secondaryLabel}
            style={{ transform: [{ scale: box / 20 }] }}
          />
        </View>
      );
    }
    case "waiting": {
      const ring = size + 1;
      return (
        <View
          style={{
            width: ring,
            height: ring,
            borderRadius: ring / 2,
            borderWidth: 1.5,
            borderColor: MatterColors.secondaryLabel,
          }}
        />
      );
    }
    case "idle":
    case "offline":
      return null;
  }
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 6,
    paddingRight: 16,
    paddingVertical: 10,
    gap: 10,
    minHeight: 64,
  },
  gutter: { alignItems: "center", justifyContent: "center", marginRight: -4 },
  text: { flex: 1, minWidth: 0, gap: 1 },
  titleLine: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  title: { flex: 1, minWidth: 0 },
  machine: { maxWidth: "68%", flexShrink: 1 },
  spinner: { alignItems: "center", justifyContent: "center" },
});
