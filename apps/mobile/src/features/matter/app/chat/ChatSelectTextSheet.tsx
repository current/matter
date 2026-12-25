import { useGT } from "gt-react-native";
import { useState } from "react";
import { Modal, Pressable, StyleSheet, View } from "react-native";

import { useClosesForLinks } from "../../../../native/presentedRoutes";
import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import { ChatAssistantMarkdown } from "./ChatMessageRows";
import { chatPlainTextMarkdown } from "./chatReplyExcerpt";
import {
  ChatColumnContext,
  useChatTranscript,
  type ChatTextSelection,
} from "./ChatTranscriptContext";
import { selectionHaptic } from "../ui/haptics";
import { MMeasured } from "../ui/MMeasured";
import { MText } from "../ui/MText";
import { SheetSides } from "../ui/SheetSides";
import { MatterColors, MatterSpace, PAGE_COLUMN, useMatterTint } from "../ui/tokens";

/**
 * The message on a page sheet with its text selectable, from a message's Select Text. Touch and
 * hold on the transcript opens the message's menu, so selecting happens here. A typed message
 * goes through the same native Markdown view as a reply, escaped, for its selection handles.
 */
export function ChatSelectTextSheet(props: {
  readonly selection: ChatTextSelection | null;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const tint = useMatterTint();
  const transcript = useChatTranscript();
  // The sheet's own column: the chat's is as narrow as its pane beside the sidebar.
  const [sheetWidth, setSheetWidth] = useState(0);
  const width = Math.min(Math.max(0, sheetWidth - 2 * transcript.margin), PAGE_COLUMN);
  // The sheet keeps its message while it slides away.
  const [shown, setShown] = useState(props.selection);
  if (props.selection !== null && props.selection !== shown) setShown(props.selection);
  useClosesForLinks(props.selection !== null, props.onClose);
  return (
    <Modal
      visible={props.selection !== null}
      presentationStyle="pageSheet"
      animationType="slide"
      onRequestClose={props.onClose}
    >
      <View style={styles.sheet}>
        <SheetSides>
          <View style={[styles.bar, { paddingHorizontal: transcript.margin }]}>
            <MText
              accessibilityRole="header"
              variant="headline"
              weight="600"
              numberOfLines={1}
              style={styles.title}
            >
              {gt`Select Text`}
            </MText>
            <Pressable
              accessibilityRole="button"
              hitSlop={8}
              onPress={() => {
                selectionHaptic();
                props.onClose();
              }}
              style={({ pressed }) => [
                styles.done,
                { right: transcript.margin, opacity: pressed ? 0.5 : 1 },
              ]}
            >
              <MText variant="body" weight="600" style={{ color: tint }}>
                {gt`Done`}
              </MText>
            </Pressable>
          </View>
          <MMeasured style={styles.page} onSize={(size) => setSheetWidth(size.width)}>
            <NativeScrollView contentContainerStyle={styles.content}>
              <ChatColumnContext value={{ width, tableBleed: (sheetWidth - width) / 2 }}>
                <View style={{ width, alignSelf: "center" }}>
                  {shown === null || width === 0 ? null : (
                    <ChatAssistantMarkdown
                      blockMenus
                      markdown={shown.markdown ? shown.text : chatPlainTextMarkdown(shown.text)}
                    />
                  )}
                </View>
              </ChatColumnContext>
            </NativeScrollView>
          </MMeasured>
        </SheetSides>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, backgroundColor: MatterColors.background },
  page: { flex: 1 },
  bar: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  title: { textAlign: "center" },
  done: {
    position: "absolute",
    minHeight: MatterSpace.hit,
    justifyContent: "center",
  },
  content: { paddingTop: 8, paddingBottom: 40 },
});
