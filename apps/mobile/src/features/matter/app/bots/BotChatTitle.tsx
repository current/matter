import { useGT } from "gt-react-native";
import { AuthOrchestrationReadScope } from "@t3tools/contracts";
import { useEnvironmentScope } from "../../../../state/session";
import type {
  MatterBotActivity,
  MatterBotAvatar as MatterBotAvatarValue,
} from "@t3tools/contracts";
import { useMemo, type ReactElement } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { useThreadShells } from "../../../../state/entities";
import { useMatterBotInbox } from "../api/matterBotInbox";
import {
  botNeedsYouReason,
  liveBotActivity,
  useBotForChat,
  type BotNeedsYouReason,
} from "../api/matterBots";
import { useDuoLandscapePage } from "../chat/bot/duoStage";
import { useMatterRootNavigation, type ChatParams } from "../navigation/matterRoutes";
import { GlassControl } from "../ui/GlassMaterial";
import { MText } from "../ui/MText";
import { MatterBotAvatar } from "./avatar/MatterBotAvatar";
import { useBotStateWords } from "./BotRow";

/** A static face keeps live activity changes from moving the navigation title. */
export function useBotChatTitle(
  chat: ChatParams | null,
  subtitle: string,
): (() => ReactElement) | null {
  const entry = useBotForChat(chat);
  const root = useMatterRootNavigation();
  const environmentId = entry?.environmentId ?? null;
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const shells = useThreadShells();
  const inbox = useMatterBotInbox();
  const activity = entry === null ? "idle" : liveBotActivity(entry, shells, inbox);
  const reason = entry === null ? null : botNeedsYouReason(entry, shells);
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
        reason={reason}
        subtitle={subtitle}
      />
    );
  }, [root, environmentId, canRead, id, name, avatarKey, activity, reason, subtitle]);
}

function BotChatTitle(props: {
  readonly id: string;
  readonly onPress: (() => void) | undefined;
  readonly name: string;
  readonly avatar: MatterBotAvatarValue;
  readonly activity: MatterBotActivity;
  readonly reason: BotNeedsYouReason | null;
  readonly subtitle: string;
}) {
  const gt = useGT();
  const state = useBotStateWords(props.activity, props.reason);
  const line = state ?? props.subtitle;
  const landscape = useDuoLandscapePage();
  return (
    <Pressable
      style={styles.capsule}
      hitSlop={2}
      disabled={!props.onPress}
      onPress={props.onPress}
      accessibilityRole={props.onPress ? "button" : "header"}
      accessibilityLabel={[props.name, line, props.onPress ? gt`Bot Settings` : null]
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
