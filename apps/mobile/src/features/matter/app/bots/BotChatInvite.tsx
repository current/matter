import { useNavigation } from "@react-navigation/native";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { Pressable, StyleSheet, View } from "react-native";

import { useCanShareWithGuest } from "../../../threads/useCanShareWithGuest";
import { useBotForChat } from "../api/matterBots";
import type { ChatParams } from "../navigation/matterRoutes";
import { tapHaptic } from "../ui/haptics";
import { GlassControl } from "../ui/GlassMaterial";
import { MText } from "../ui/MText";
import { botChatReadOnly } from "./botTopics";

/** Opens the chat's guest link sheet, where the computer lets this person share. */
export function BotChatInvite(props: { readonly chat: ChatParams }) {
  const { chat } = props;
  const gt = useGT();
  const navigation = useNavigation();
  const owner = useBotForChat(chat);
  const canShare = useCanShareWithGuest(owner?.environmentId ?? null);
  if (!canShare || owner === null || botChatReadOnly(chat.threadId, owner)) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint={gt`Share with a Guest`}
      onPress={() => {
        tapHaptic();
        navigation.navigate("ThreadGuestShare", {
          environmentId: owner.environmentId,
          threadId: ThreadId.make(chat.threadId),
        });
      }}
    >
      <GlassControl radius={HEIGHT / 2}>
        <View style={styles.pill}>
          <MText numberOfLines={1} maxFontSizeMultiplier={1.4} style={styles.label}>
            {gt({ context: "verb, a button that shares a chat with a guest" })`Invite`}
          </MText>
        </View>
      </GlassControl>
    </Pressable>
  );
}

const HEIGHT = 48;

const styles = StyleSheet.create({
  pill: {
    minWidth: 77,
    height: HEIGHT,
    paddingHorizontal: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  label: { fontSize: 17, lineHeight: 22 },
});
