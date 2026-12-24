import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { type EntryExitAnimationFunction } from "react-native-reanimated";

import { MatterBotAvatar } from "../../bots/avatar/MatterBotAvatar";
import { MText } from "../../ui/MText";
import { useChatGround } from "../chatColors";
import {
  BOT_AVATAR_GAP,
  BOT_AVATAR_SIZE,
  SENDER_NAME_INSET,
  type BotChatPresentation,
} from "./BotChatContext";

/** How the parts of a reply that lands arrive; a part left out is simply there. */
export interface BotFrameLanding {
  readonly name?: EntryExitAnimationFunction;
  readonly face?: EntryExitAnimationFunction;
  readonly body?: EntryExitAnimationFunction;
}

/** The art's drawn foot sits on the bubble's: its view box keeps about 28 units of 259 under it. */
export const BOT_FACE_DROP = (28 / 259) * BOT_AVATAR_SIZE;

/**
 * A bot's message beside its avatar column. The first of a run carries the name over its bubble and
 * the last the avatar beside its foot, as Messages sets a group chat; the rest keep the column empty.
 */
export function BotMessageFrame(props: {
  readonly bot: BotChatPresentation;
  readonly lead: boolean;
  readonly last: boolean;
  readonly landing?: BotFrameLanding | undefined;
  readonly children: ReactNode;
}) {
  const { hex } = useChatGround();
  if (props.bot.direct) return <View style={styles.direct}>{props.children}</View>;
  return (
    <View>
      {props.lead ? (
        <Animated.View entering={props.landing?.name}>
          <MText
            variant="caption1"
            color="secondaryInk"
            numberOfLines={1}
            style={styles.name}
            importantForAccessibility="no"
            accessibilityElementsHidden
          >
            {props.bot.name}
          </MText>
        </Animated.View>
      ) : null}
      <View style={styles.row}>
        <Animated.View
          entering={props.landing?.face}
          style={styles.avatar}
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
        >
          {props.last ? (
            <View style={styles.face}>
              <MatterBotAvatar
                avatar={props.bot.avatar}
                identity={props.bot.id}
                size={BOT_AVATAR_SIZE}
                activity="idle"
                motion="static"
                ground={hex}
              />
            </View>
          ) : null}
        </Animated.View>
        <Animated.View entering={props.landing?.body} style={styles.content}>
          {props.children}
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  direct: { alignItems: "flex-start" },
  row: { flexDirection: "row", gap: BOT_AVATAR_GAP },
  avatar: { width: BOT_AVATAR_SIZE, justifyContent: "flex-end" },
  face: { transform: [{ translateY: BOT_FACE_DROP }] },
  content: { flex: 1, minWidth: 0, alignItems: "flex-start" },
  // Messages sets the sender in small print just over the run's first bubble, a little in from its edge.
  name: { paddingLeft: BOT_AVATAR_SIZE + BOT_AVATAR_GAP + SENDER_NAME_INSET, paddingBottom: 2 },
});
