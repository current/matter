import { useGT } from "gt-react-native";
import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type {
  MatterBotActivity,
  MatterBotAvatar as MatterBotAvatarValue,
} from "@t3tools/contracts/matterNativeBots";
import { useEnvironmentScope } from "../../../../state/session";
import { useMemo, type ReactElement } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { useThreadShells } from "../../../../state/entities";
import { useMatterBotInbox } from "../api/matterBotInbox";
import { liveBotActivity, useBotForChat } from "../api/matterBots";
import { useDuoLandscapePage } from "../chat/bot/duoStage";
import { GuestMark, useChatGuests } from "../chat/chatGuests";
import { useMatterRootNavigation, type ChatParams } from "../navigation/matterRoutes";
import { GlassControl } from "../ui/GlassMaterial";
import { MText } from "../ui/MText";
import { MatterBotAvatar } from "./avatar/MatterBotAvatar";
import { useBotStateWord } from "./CrewRowContent";
import { useRoomSide } from "./rooms/useRoomSide";

/** A static face keeps live activity changes from moving the navigation title. */
export function useBotChatTitle(
  chat: ChatParams | null,
  subtitle: string,
): (() => ReactElement) | null {
  const owner = useBotForChat(chat);
  const roomSide = useRoomSide(chat);
  const entry = owner ?? roomSide?.entry ?? null;
  const root = useMatterRootNavigation();
  const environmentId = entry?.environmentId ?? null;
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const shells = useThreadShells();
  const inbox = useMatterBotInbox();
  const activity = entry === null ? "idle" : liveBotActivity(entry, shells, inbox);
  const guests = useChatGuests(entry === null ? null : chat)?.spoken ?? null;
  const id = entry?.bot.id ?? null;
  const name = entry?.bot.name ?? "";
  const avatarKey = entry === null ? "" : JSON.stringify(entry.bot.avatar);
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
        subtitle={subtitle}
        guests={guests}
      />
    );
  }, [root, environmentId, canRead, id, name, avatarKey, activity, subtitle, guests]);
}

function BotChatTitle(props: {
  readonly id: string;
  readonly onPress: (() => void) | undefined;
  readonly name: string;
  readonly avatar: MatterBotAvatarValue;
  readonly activity: MatterBotActivity;
  readonly subtitle: string;
  /** Who a live guest link let in, for VoiceOver. */
  readonly guests: string | null;
}) {
  const gt = useGT();
  const state = useBotStateWord(props.activity);
  const line = state ?? props.subtitle;
  const landscape = useDuoLandscapePage();
  return (
    <Pressable
      style={styles.capsule}
      hitSlop={2}
      disabled={!props.onPress}
      onPress={props.onPress}
      accessibilityRole={props.onPress ? "button" : "header"}
      accessibilityLabel={[props.name, props.guests, line, props.onPress ? gt`Bot Settings` : null]
        .filter(Boolean)
        .join(", ")}
    >
      <GlassControl radius={999}>
        <View style={[styles.row, landscape ? styles.landscapeRow : null]}>
          <MatterBotAvatar
            avatar={props.avatar}
            identity={props.id}
            size={landscape ? 26 : 24}
            bleed={landscape}
            activity="idle"
            motion="static"
          />
          <MText
            variant="subheadline"
            weight="500"
            numberOfLines={1}
            maxFontSizeMultiplier={1.4}
            style={[styles.text, landscape ? styles.landscapeText : null]}
          >
            {props.name}
          </MText>
          {props.guests === null ? null : <GuestMark />}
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
    gap: 8,
    minHeight: 40,
    paddingLeft: 8,
    paddingRight: 16,
  },
  landscapeRow: { gap: 10, minHeight: 44, paddingLeft: 11.5, paddingRight: 14 },
  landscapeText: { fontSize: 17, lineHeight: 22 },
  text: { fontSize: 14, flexShrink: 1, minWidth: 0 },
});
