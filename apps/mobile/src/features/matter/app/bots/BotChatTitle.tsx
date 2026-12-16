import type {
  MatterBotActivity,
  MatterBotAvatar as MatterBotAvatarValue,
} from "@t3tools/contracts";
import { useMemo, useState, type ReactElement } from "react";
import { StyleSheet, View } from "react-native";

import { useThreadShells } from "../../../../state/entities";
import {
  botNeedsYouReason,
  liveBotActivity,
  useBotForChat,
  type BotNeedsYouReason,
} from "../api/matterBots";
import type { ChatParams } from "../navigation/matterRoutes";
import { GlassLayer } from "../ui/GlassMaterial";
import { MText } from "../ui/MText";
import { MatterBotAvatar } from "./avatar/MatterBotAvatar";
import { useBotStateWords } from "./BotRow";

const AVATAR = 30;
/** The capsule's inset around the avatar, which sits concentric in its leading end. */
const INSET = 4;

/**
 * A bot's chat bar title, as Messages heads a conversation with the contact's picture: its face
 * beside its name over what it is doing (or the project, at rest), on a glass capsule of its own,
 * so the transcript can pass under the bar unfaded. Null for any other chat.
 */
export function useBotChatTitle(
  chat: ChatParams | null,
  subtitle: string,
): (() => ReactElement) | null {
  const entry = useBotForChat(chat);
  const shells = useThreadShells();
  const activity = entry === null ? "idle" : liveBotActivity(entry, shells);
  const reason = entry === null ? null : botNeedsYouReason(entry, shells);
  const id = entry?.bot.id ?? null;
  const name = entry?.bot.name ?? "";
  const avatarKey = entry === null ? "" : JSON.stringify(entry.bot.avatar);
  // The avatar by value: the roster hands a new object on every refresh.
  return useMemo(() => {
    if (id === null || avatarKey === "") return null;
    const avatar = JSON.parse(avatarKey) as MatterBotAvatarValue;
    return () => (
      <BotChatTitle
        id={id}
        name={name}
        avatar={avatar}
        activity={activity}
        reason={reason}
        subtitle={subtitle}
      />
    );
  }, [id, name, avatarKey, activity, reason, subtitle]);
}

function BotChatTitle(props: {
  readonly id: string;
  readonly name: string;
  readonly avatar: MatterBotAvatarValue;
  readonly activity: MatterBotActivity;
  readonly reason: BotNeedsYouReason | null;
  readonly subtitle: string;
}) {
  const state = useBotStateWords(props.activity, props.reason);
  const line = state ?? props.subtitle;
  // A capsule at any text size: its ends stay round as Dynamic Type grows the second line.
  const [height, setHeight] = useState(AVATAR + 2 * INSET);
  return (
    <GlassLayer radius={height / 2} style={styles.capsule}>
      <View
        accessible
        accessibilityRole="header"
        accessibilityLabel={[props.name, line].filter(Boolean).join(", ")}
        onLayout={(event) => setHeight(Math.round(event.nativeEvent.layout.height))}
        style={styles.row}
      >
        <MatterBotAvatar
          avatar={props.avatar}
          identity={props.id}
          size={AVATAR}
          activity={props.activity}
        />
        <View style={styles.text}>
          <MText variant="headline" numberOfLines={1} maxFontSizeMultiplier={1.4}>
            {props.name}
          </MText>
          {line.length > 0 ? (
            <MText
              variant="caption1"
              color="secondaryLabel"
              numberOfLines={1}
              maxFontSizeMultiplier={1.4}
            >
              {line}
            </MText>
          ) : null}
        </View>
      </View>
    </GlassLayer>
  );
}

const styles = StyleSheet.create({
  capsule: { maxWidth: 320 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: AVATAR + 2 * INSET,
    paddingVertical: INSET,
    paddingLeft: INSET,
    paddingRight: 14,
  },
  text: { flexShrink: 1, minWidth: 0 },
});
