import { extractReplyExcerpt } from "@t3tools/client-runtime/matter/message-reply";
import type { MatterBotRoomMessage } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Modal, Pressable, StyleSheet, TextInput, View } from "react-native";

import { useNativeLayoutMetrics } from "../../../../../native/native-layout-metrics";
import { useClosesForLinks } from "../../../../../native/presentedRoutes";
import { NativeScrollView } from "../../../../../native/NativeScrollViewMarker";
import { selectionHaptic } from "../../ui/haptics";
import { MRow, MSection } from "../../ui/MList";
import { GlassLayer } from "../../ui/GlassMaterial";
import { MButton } from "../../ui/MButton";
import { MMeasured } from "../../ui/MMeasured";
import { MSymbol } from "../../ui/MSymbol";
import { MText } from "../../ui/MText";
import { MatterColors, useLayoutMargin, useMatterTint } from "../../ui/tokens";
import { useRoomTime } from "./RoomRow";
import type { roomPostPins, roomSearch } from "./roomText";

export function RoomSearch(props: {
  readonly query: string;
  readonly result: ReturnType<typeof roomSearch>;
  readonly partial: boolean;
  readonly hasMessages: boolean;
  readonly onQuery: (query: string) => void;
  readonly onSelect: (id: string) => void;
  readonly onStart: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const tint = useMatterTint();
  const { count, active, previous, next } = props.result;
  const status = count
    ? gt`${{ position: active + 1 }} of ${{ count }}`
    : props.query.trim()
      ? gt`No matches`
      : gt`Messages, authors, or files`;
  return (
    <GlassLayer radius={22} style={styles.card}>
      <View style={styles.row}>
        <MSymbol name="magnifyingglass" color="secondaryInk" />
        <TextInput
          autoFocus
          value={props.query}
          onChangeText={props.onQuery}
          accessibilityLabel={gt`Search Room`}
          placeholder={gt`Search Room`}
          placeholderTextColor={MatterColors.secondaryInk}
          autoCapitalize="none"
          autoCorrect={false}
          clearButtonMode="while-editing"
          returnKeyType="search"
          selectionColor={tint}
          style={styles.input}
        />
        <MButton title={gt`Done`} size="small" variant="plain" onPress={props.onClose} />
      </View>
      <View style={styles.row}>
        <View style={styles.status}>
          <MText variant="footnote" color="secondaryInk" tabular accessibilityLiveRegion="polite">
            {status}
          </MText>
          {props.result.hint ? (
            <MText variant="caption1" color="secondaryInk" numberOfLines={1}>
              {props.result.hint}
            </MText>
          ) : null}
          {props.partial ? (
            <MText
              variant="caption1"
              color="secondaryInk"
            >{gt`Searching loaded messages only`}</MText>
          ) : null}
        </View>
        {count ? (
          <>
            <Pressable
              style={styles.step}
              accessibilityRole="button"
              accessibilityLabel={gt`Previous Match`}
              disabled={count < 2}
              onPress={() => previous && props.onSelect(previous)}
            >
              <MSymbol
                name="chevron.up"
                weight="semibold"
                tintColor={count < 2 ? MatterColors.tertiaryLabel : tint}
              />
            </Pressable>
            <Pressable
              style={styles.step}
              accessibilityRole="button"
              accessibilityLabel={gt`Next Match`}
              disabled={count < 2}
              onPress={() => next && props.onSelect(next)}
            >
              <MSymbol
                name="chevron.down"
                weight="semibold"
                tintColor={count < 2 ? MatterColors.tertiaryLabel : tint}
              />
            </Pressable>
          </>
        ) : props.hasMessages ? (
          <MButton
            title={props.partial ? gt`Earliest Loaded` : gt`Go to Start`}
            size="small"
            variant="plain"
            onPress={props.onStart}
          />
        ) : null}
      </View>
    </GlassLayer>
  );
}

export function RoomPinsSheet(props: {
  readonly visible: boolean;
  readonly pins: ReturnType<typeof roomPostPins>;
  readonly messages: readonly MatterBotRoomMessage[];
  readonly author: (speaker: string) => string;
  readonly onClose: () => void;
  readonly onDismiss: () => void;
  readonly onSelect: (id: string) => void;
  readonly onUnpin: (id: string) => void;
}) {
  const gt = useGT();
  return (
    <RoomSheet
      visible={props.visible}
      title={gt`Pinned Messages`}
      onClose={props.onClose}
      onDismiss={props.onDismiss}
    >
      <RoomPinRows {...props} />
    </RoomSheet>
  );
}

export function RoomSheet(props: {
  readonly visible: boolean;
  readonly title: string;
  readonly form?: boolean;
  readonly onClose: () => void;
  readonly onDismiss: () => void;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const margin = useLayoutMargin();
  const layout = useNativeLayoutMetrics();
  const [width, setWidth] = useState<number>();
  useClosesForLinks(props.visible, props.onClose);
  // A page sheet can be narrower than the window and extend under the Duo's bar.
  const gutter = width && layout ? Math.max(0, (layout.width - width) / 2) : 0;
  const paddingLeft =
    layout?.verticalBarEdge === "left" ? Math.max(0, layout.safeArea.left - gutter) : 0;
  const paddingRight =
    layout?.verticalBarEdge === "right" ? Math.max(0, layout.safeArea.right - gutter) : 0;
  return (
    <Modal
      visible={props.visible}
      presentationStyle={props.form ? "formSheet" : "pageSheet"}
      animationType="slide"
      onRequestClose={props.onClose}
      onDismiss={props.onDismiss}
    >
      <MMeasured
        style={[styles.sheet, { paddingLeft, paddingRight }]}
        onSize={(size) => setWidth(size.width)}
        onAccessibilityEscape={props.onClose}
      >
        <View
          style={[styles.row, { paddingLeft: margin, paddingRight: margin - 10, minHeight: 56 }]}
        >
          <MText accessibilityRole="header" variant="headline" style={styles.status}>
            {props.title}
          </MText>
          <MButton
            title={props.form ? gt`Close` : gt`Done`}
            size="small"
            variant="plain"
            onPress={props.onClose}
          />
        </View>
        <NativeScrollView
          automaticallyAdjustKeyboardInsets={props.form}
          keyboardDismissMode={props.form ? "interactive" : "none"}
          keyboardShouldPersistTaps={props.form ? "handled" : "never"}
          contentContainerStyle={styles.content}
        >
          {props.children}
        </NativeScrollView>
      </MMeasured>
    </Modal>
  );
}

function RoomPinRows(props: Parameters<typeof RoomPinsSheet>[0]) {
  const gt = useGT();
  const time = useRoomTime();
  const tint = useMatterTint();
  return (
    <MSection
      footer={
        props.pins.ids.size
          ? gt`Pinned on this device only.`
          : gt`Touch and hold a message to pin it on this device.`
      }
      captionInk={MatterColors.secondaryInk}
    >
      {props.pins.rows(props.messages).map(({ id, post }) => {
        const title = post ? props.author(post.speaker) : gt`Message unavailable`;
        const excerpt = post
          ? extractReplyExcerpt(post.text.slice(0, 512)) ||
            post.attachments?.[0]?.name ||
            post.text.slice(0, 120)
          : null;
        return (
          <MRow
            key={id}
            title={title}
            value={post ? time(post.createdAt) : null}
            subtitle={excerpt}
            subtitleLines={2}
            detailColor="secondaryInk"
            {...(post
              ? { onPress: () => props.onSelect(id), accessibilityHint: gt`Go to message` }
              : {})}
            accessory={
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  post ? gt`Unpin message from ${{ author: title }}` : gt`Unpin unavailable message`
                }
                hitSlop={12}
                style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}
                onPress={() => {
                  selectionHaptic();
                  props.onUnpin(id);
                }}
              >
                <MSymbol name="pin.slash" size={20} tintColor={tint} />
              </Pressable>
            }
          />
        );
      })}
    </MSection>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, backgroundColor: MatterColors.groupedBackground },
  content: { paddingBottom: 40 },
  card: { paddingLeft: 16, paddingRight: 6, paddingVertical: 2 },
  row: { flexDirection: "row", alignItems: "center", minHeight: 44, gap: 6 },
  status: { flex: 1 },
  input: { flex: 1, minHeight: 44, fontSize: 17, letterSpacing: -0.43, color: MatterColors.label },
  step: { height: 44, width: 44, alignItems: "center", justifyContent: "center" },
});
