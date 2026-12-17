import { useGT } from "gt-react-native";
import { AuthOrchestrationReadScope } from "@t3tools/contracts";
import { useEnvironmentScope } from "../../../../state/session";
import type {
  MatterBotActivity,
  MatterBotAvatar as MatterBotAvatarValue,
} from "@t3tools/contracts";
import { useMemo, useState, type ReactElement } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { useThreadShells } from "../../../../state/entities";
import {
  botNeedsYouReason,
  liveBotActivity,
  useBotForChat,
  type BotNeedsYouReason,
} from "../api/matterBots";
import { useHomeNavigation } from "../navigation/homeNavigation";
import { useMatterRootNavigation, type ChatParams } from "../navigation/matterRoutes";
import { GlassControl } from "../ui/GlassMaterial";
import { MText } from "../ui/MText";
import { MatterBotAvatar } from "./avatar/MatterBotAvatar";
import { useBotStateWords } from "./BotRow";

const AVATAR = 30;
/** Under the Home navigation, the face and name alone, as Messages heads a conversation. */
const AVATAR_COMPACT = 26;
/** The capsule's inset around the avatar, which sits concentric in its leading end. */
const INSET = 8;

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
  const root = useMatterRootNavigation();
  const environmentId = entry?.environmentId ?? null;
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const shells = useThreadShells();
  const activity = entry === null ? "idle" : liveBotActivity(entry, shells);
  const reason = entry === null ? null : botNeedsYouReason(entry, shells);
  const id = entry?.bot.id ?? null;
  const name = entry?.bot.name ?? "";
  const avatarKey = entry === null ? "" : JSON.stringify(entry.bot.avatar);
  const compact = useHomeNavigation();
  // The avatar by value: the roster hands a new object on every refresh.
  return useMemo(() => {
    if (environmentId === null || id === null || avatarKey === "") return null;
    const avatar = JSON.parse(avatarKey) as MatterBotAvatarValue;
    return () => (
      <BotChatTitle
        id={id}
        onPress={
          canRead ? () => root.navigate("BotSettings", { environmentId, botId: id }) : undefined
        }
        name={name}
        avatar={avatar}
        activity={activity}
        reason={reason}
        subtitle={subtitle}
        compact={compact}
      />
    );
  }, [root, environmentId, canRead, id, name, avatarKey, activity, reason, subtitle, compact]);
}

function BotChatTitle(props: {
  readonly id: string;
  readonly onPress: (() => void) | undefined;
  readonly name: string;
  readonly avatar: MatterBotAvatarValue;
  readonly activity: MatterBotActivity;
  readonly reason: BotNeedsYouReason | null;
  readonly subtitle: string;
  readonly compact: boolean;
}) {
  const gt = useGT();
  const state = useBotStateWords(props.activity, props.reason);
  const line = state ?? props.subtitle;
  const avatar = props.compact ? AVATAR_COMPACT : AVATAR;
  const inset = props.compact ? INSET - 2 : INSET;
  // A capsule at any text size: its ends stay round as Dynamic Type grows the second line.
  const [height, setHeight] = useState(avatar + 2 * inset);
  return (
    <Pressable
      style={styles.capsule}
      disabled={!props.onPress}
      onPress={props.onPress}
      accessibilityRole={props.onPress ? "button" : "header"}
      accessibilityLabel={[props.name, line, props.onPress ? gt`Bot Settings` : null]
        .filter(Boolean)
        .join(", ")}
    >
      <GlassControl radius={height / 2}>
        <View
          onLayout={(event) => setHeight(Math.round(event.nativeEvent.layout.height))}
          style={[
            styles.row,
            { minHeight: avatar + 2 * inset, paddingVertical: inset, paddingLeft: inset },
          ]}
        >
          <MatterBotAvatar
            avatar={props.avatar}
            identity={props.id}
            size={avatar}
            activity={props.activity}
          />
          <View style={styles.text}>
            <MText
              variant={props.compact ? "body" : "headline"}
              numberOfLines={1}
              maxFontSizeMultiplier={1.4}
            >
              {props.name}
            </MText>
            {line.length > 0 && !props.compact ? (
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
      </GlassControl>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  capsule: { maxWidth: 320 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingRight: 16,
  },
  text: { flexShrink: 1, minWidth: 0 },
});
