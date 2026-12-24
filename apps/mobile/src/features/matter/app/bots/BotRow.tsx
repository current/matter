import type { BotDigest } from "@t3tools/client-runtime/matter/bot-digest";
import { shortHostLabel } from "@t3tools/client-runtime/matter/host-label";
import type { MatterBotActivity } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { Pressable, useColorScheme } from "react-native";

import type { MachineBot } from "../api/matterBots";
import { AccessibleMenuView } from "../ui/AccessibleMenuView";
import { menuTint, useMatterGlyphScale } from "../ui/tokens";
import { MatterBotAvatar } from "./avatar/MatterBotAvatar";
import {
  CREW_FACE,
  CREW_ROW_PRESSED,
  CrewRowContent,
  crewRowStyle,
  useBotStateWord,
} from "./CrewRowContent";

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

/** A bot in the roster: its latest line, or what it works on or waits for, and its state in a word. */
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
  /** Its run has sent nothing for a while. */
  readonly quiet: boolean;
  readonly digest: BotDigest;
  readonly nowMs: number;
  /** Its latest message, else what it is for. */
  readonly resting: string;
  /** The machine's name, when the roster spans several. */
  readonly machine: string | null;
  readonly onAction: (entry: MachineBot, action: BotRowAction) => void;
}) {
  const gt = useGT();
  const dark = useColorScheme() === "dark";
  const face = Math.round(CREW_FACE * Math.min(1.5, useMatterGlyphScale()));
  const { activity, digest } = props;
  const { bot } = props.entry;
  const word = useBotStateWord(activity, props.quiet);
  const state = props.disconnected ? gt`Disconnected` : word;
  const handle = props.namesake ? `@${bot.handle}` : null;
  const running = activity === "working" || activity === "waiting";
  const about =
    !props.disconnected && activity === "needs-you" && bot.signInSite
      ? gt`Sign in needed on ${{ site: bot.signInSite }}`
      : ((running ? digest.topic : null) ?? props.resting);
  const line = [handle, about].filter(Boolean).join(" · ");
  const primary = bot.primary === true;
  const unread = digest.unread && activity !== "needs-you";
  const label = [
    bot.name,
    line,
    state,
    unread ? gt`Unread` : null,
    primary ? gt`Primary bot` : null,
    props.machine,
    props.pinned ? gt`Pinned` : null,
  ]
    .filter(Boolean)
    .join(", ");
  // UIKit draws these symbols only when tinted, and only with a plain colour.
  const imageColor = menuTint(dark);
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
    const action = menu.find((item) => item.id === id);
    if (action) props.onAction(props.entry, action.id);
  };
  return (
    <AccessibleMenuView
      accessible
      accessibilityRole="button"
      accessibilityLabel={label}
      onAccessibilityTap={open}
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
        style={({ pressed }) => [
          crewRowStyle,
          pressed ? { backgroundColor: CREW_ROW_PRESSED } : null,
        ]}
      >
        {({ pressed }) => (
          <CrewRowContent
            face={
              <MatterBotAvatar
                avatar={bot.avatar}
                identity={bot.id}
                size={face}
                // The badge says a run goes; a still face would freeze its typing dots.
                activity={running ? "idle" : activity}
                motion="static"
              />
            }
            name={bot.name}
            primary={primary}
            pinned={props.pinned}
            machine={
              props.machine && props.compactMachine ? shortHostLabel(props.machine) : props.machine
            }
            at={digest.at}
            nowMs={props.nowMs}
            unread={unread}
            activity={activity}
            quiet={props.quiet}
            line={line}
            state={state}
            pressed={pressed}
          />
        )}
      </Pressable>
    </AccessibleMenuView>
  );
}
