import type { MatterBotActivity } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { StyleSheet, useColorScheme, View } from "react-native";

import { chatRowTime, useChatRowTimeLabel } from "../chats/chatRowTime";
import { useMatterRowTextEdge } from "../ui/MList";
import { MGlyph } from "../ui/MGlyph";
import { MStateMark, type MatterState } from "../ui/MStateMark";
import { MText } from "../ui/MText";
import { matterStateWord } from "../ui/stateWords";
import { MatterColors, useAccessibilityTextSize, useMatterGlyphScale } from "../ui/tokens";

export const CREW_ROW_PRESSED = MatterColors.pressed;

/** The face of a row in the Bots and Rooms lists, at the default text size. */
export const CREW_FACE = 44;

/** A bot's state as the shared marks and words have it; at rest and paused it has no mark. */
export const BOT_STATE = {
  "needs-you": "needs",
  working: "running",
  waiting: "background",
  failed: "failed",
  offline: null,
  idle: null,
} as const satisfies Record<MatterBotActivity, MatterState | null>;

/** One word for a bot's state, as the Mac's Crew says it; null at rest. */
export function useBotStateWord(activity: MatterBotActivity, quiet = false): string | null {
  const gt = useGT();
  const m = useMessages();
  const state = quiet ? "quiet" : BOT_STATE[activity];
  if (state !== null) return matterStateWord(state, m);
  return activity === "offline" ? gt({ context: "a bot that is switched off" })`Paused` : null;
}

const INK = {
  "needs-you": MatterColors.needsInk,
  working: MatterColors.runningInk,
  waiting: MatterColors.runningInk,
  failed: MatterColors.errorInk,
  offline: MatterColors.secondaryInk,
  idle: MatterColors.secondaryInk,
} satisfies Record<MatterBotActivity, unknown>;

/**
 * A bot or a room in a list, on the chat rows' anatomy: its face with the state on the corner, its
 * name (bold only while unread) and time, then its latest line and, as in the Mac's Crew, the
 * state in a word at line two's end.
 */
export function CrewRowContent(props: {
  readonly face: ReactNode;
  readonly name: string;
  readonly primary?: boolean;
  readonly pinned?: boolean;
  /** Where it lives, when the list spans several machines. */
  readonly machine: string | null;
  readonly at: string | null;
  readonly nowMs: number;
  readonly unread: boolean;
  readonly activity: MatterBotActivity;
  /** Its run has sent nothing for a while. */
  readonly quiet?: boolean;
  readonly line: string;
  readonly state: string | null;
  readonly pressed: boolean;
}) {
  const scale = Math.min(1.5, useMatterGlyphScale());
  const stacked = useAccessibilityTextSize();
  const onTextLayout = useMatterRowTextEdge();
  const dark = useColorScheme() === "dark";
  const time = useChatRowTimeLabel()(chatRowTime(props.at, props.nowMs));
  const quiet = (text: string) => (
    <MText variant="footnote" color="secondaryInk" numberOfLines={1} style={styles.machine}>
      {text}
    </MText>
  );
  const state = props.state ? (
    <MText
      variant="rowState"
      numberOfLines={1}
      style={[
        styles.state,
        { color: props.quiet ? MatterColors.secondaryInk : INK[props.activity] },
      ]}
    >
      {props.state}
    </MText>
  ) : null;
  const ground = props.pressed ? CREW_ROW_PRESSED : CREW_CELL[dark ? "dark" : "light"];
  return (
    <>
      <View>
        {props.face}
        <View style={styles.badge}>
          <MStateMark
            state={
              props.quiet
                ? "quiet"
                : (BOT_STATE[props.activity] ?? (props.unread ? "unread" : null))
            }
            ground={ground}
          />
        </View>
      </View>
      <View style={styles.text} onLayout={onTextLayout}>
        <View style={styles.line}>
          <MText
            variant="rowTitle"
            weight={props.unread ? "600" : undefined}
            numberOfLines={stacked ? 3 : 1}
            style={styles.name}
          >
            {props.name}
          </MText>
          {props.primary ? (
            <MGlyph name="primary" size={14 * scale} color="secondaryLabel" />
          ) : null}
          {props.machine && !stacked ? quiet(props.machine) : null}
          <View style={styles.fill} />
          {props.pinned ? <MGlyph name="pin" size={13 * scale} color="secondaryLabel" /> : null}
          {time && !stacked ? (
            <MText variant="rowTime" numberOfLines={1}>
              {time}
            </MText>
          ) : null}
        </View>
        {stacked ? state : null}
        <View style={styles.line}>
          <MText variant="rowDetail" numberOfLines={stacked ? 3 : 1} style={styles.words}>
            {props.line}
          </MText>
          {stacked ? null : state}
        </View>
        {stacked ? quiet([props.machine, time].filter(Boolean).join(" · ")) : null}
      </View>
    </>
  );
}

/** The grouped cell, which a badge's rim and a group's faces stand on. */
export const CREW_CELL = { light: "#FFFFFF", dark: "#1C1C1E" } as const;

export const crewRowStyle = {
  flexDirection: "row",
  alignItems: "center",
  gap: 12,
  minHeight: 68,
  paddingHorizontal: 16,
  paddingVertical: 11,
} as const;

const styles = StyleSheet.create({
  badge: { position: "absolute", right: -1, bottom: -1 },
  text: { flex: 1, minWidth: 0, gap: 2 },
  line: { flexDirection: "row", alignItems: "center", gap: 6 },
  name: { flexShrink: 1, minWidth: 0 },
  machine: { flexShrink: 4, minWidth: 0 },
  fill: { flexGrow: 1 },
  words: { flex: 1, minWidth: 0 },
  state: { flexShrink: 0 },
});
