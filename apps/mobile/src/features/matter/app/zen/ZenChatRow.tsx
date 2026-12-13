import { part, plural, useGT, useLocale } from "gt-react-native";
import { Pressable, StyleSheet, View } from "react-native";

import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { useAccessibilityTextSize } from "../ui/tokens";
import { INSET, pageStyles, quiet, tile, ZenFoot, ZenPage, ZenTool } from "./ZenPage";
import type { ZenChat } from "./zenChats";

export interface ChatActions {
  readonly nowMs: number;
  readonly open: (chat: ZenChat) => void;
  readonly preview: (chat: ZenChat) => void;
}

function useAge(time: number, now: number) {
  const gt = useGT();
  const locale = useLocale();
  const minutes = Math.floor((now - time) / 60000);
  if (!Number.isFinite(minutes)) return "";
  if (minutes < 1) return gt`Just now`;
  if (minutes < 60) {
    return gt`${plural({ minutes }, { one: "1 minute ago", other: part`${{ minutes }} minutes ago` })}`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return gt`${plural({ hours }, { one: "1 hour ago", other: part`${{ hours }} hours ago` })}`;
  }
  const days = Math.floor(hours / 24);
  if (days < 7) {
    return gt`${plural({ days }, { one: "1 day ago", other: part`${{ days }} days ago` })}`;
  }
  return new Date(time).toLocaleDateString(locale, {
    month: "short",
    day: "numeric",
    ...(new Date(time).getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }),
  });
}

export function ZenChatRow({
  chat,
  actions,
  card,
}: {
  readonly chat: ZenChat;
  readonly actions: ChatActions;
  readonly card?: boolean;
}) {
  const gt = useGT();
  const age = useAge(chat.time, actions.nowMs);
  const large = useAccessibilityTextSize();
  const preview = () => actions.preview(chat);
  const title = !card && chat.main ? chat.detail : chat.title;
  const detail = card
    ? age
    : [chat.main ? chat.title : chat.detail, age].filter(Boolean).join(" · ");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[chat.title, chat.identity, age].filter(Boolean).join(", ")}
      accessibilityActions={[{ name: "longpress", label: gt`Preview` }]}
      onAccessibilityAction={({ nativeEvent }) => {
        if (nativeEvent.actionName === "longpress") preview();
      }}
      onPress={() => actions.open(chat)}
      onLongPress={preview}
      style={({ pressed }) => [
        styles.row,
        card ? styles.card : styles.recent,
        { opacity: pressed ? 0.48 : 1 },
      ]}
    >
      <MText style={pageStyles.regular} numberOfLines={large ? 2 : 1}>
        {title}
      </MText>
      <MText
        style={[pageStyles.regular, styles.meta, card ? styles.time : null]}
        variant="footnote"
        numberOfLines={large ? 2 : 1}
      >
        {detail}
      </MText>
    </Pressable>
  );
}

export function ZenPreview({
  chat,
  reply,
  actions,
  onBack,
}: {
  readonly chat: ZenChat;
  readonly reply: string | undefined;
  readonly actions: ChatActions;
  readonly onBack: () => void;
}) {
  const gt = useGT();
  const age = useAge(chat.time, actions.nowMs);
  const open = () => actions.open(chat);
  return (
    <ZenPage onBack={onBack}>
      <NativeScrollView
        contentContainerStyle={styles.preview}
        contentInsetAdjustmentBehavior="never"
        alwaysBounceVertical={false}
      >
        <MText
          accessibilityLabel={chat.identity}
          variant="subheadline"
          style={[pageStyles.regular, styles.meta]}
        >
          {chat.detail}
        </MText>
        <MText
          variant="largeTitle"
          weight="400"
          accessibilityRole="header"
          style={[pageStyles.regular, styles.title]}
        >
          {chat.title}
        </MText>
        <MText style={[pageStyles.regular, reply ? styles.excerpt : styles.meta]}>
          {reply ?? age}
        </MText>
      </NativeScrollView>
      <ZenFoot>
        <View style={pageStyles.toolbar}>
          <ZenTool symbol="arrow.left" label={gt`Back`} onPress={onBack} />
          <Pressable
            accessibilityRole="button"
            onPress={open}
            style={({ pressed }) => [styles.open, { opacity: pressed ? 0.4 : 1 }]}
          >
            <MText style={pageStyles.regular} numberOfLines={1}>{gt`Open Chat`}</MText>
            <MSymbol name="arrow.right" size={19} />
          </Pressable>
        </View>
      </ZenFoot>
    </ZenPage>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 62, justifyContent: "center", gap: 1, paddingVertical: 10 },
  recent: { marginHorizontal: INSET },
  card: {
    backgroundColor: tile,
    marginHorizontal: 8,
    marginBottom: 7,
    paddingHorizontal: INSET - 8,
    borderRadius: 12,
    borderCurve: "continuous",
  },
  meta: { color: quiet, fontSize: 14, lineHeight: 18, letterSpacing: -0.12 },
  time: { fontSize: 12, lineHeight: 16 },
  preview: {
    flexGrow: 1,
    justifyContent: "flex-end",
    paddingHorizontal: INSET,
    paddingBottom: 36,
    gap: 12,
  },
  title: { letterSpacing: -0.8, marginBottom: 34 },
  excerpt: { lineHeight: 27 },
  open: { minHeight: 50, alignItems: "center", flexDirection: "row", gap: 8, flexShrink: 1 },
});
