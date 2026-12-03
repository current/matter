import { useFocusEffect } from "@react-navigation/native";
import { part, plural, useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";

import { RefreshControl } from "../../../../components/ui/RefreshControl";
import { relativeTime } from "../../../../lib/time";
import { useDesignWork } from "../api/matterDesign";
import { useMatterNavigation, useMatterRoute } from "../navigation/matterRoutes";
import { MEmptyState } from "../ui/MEmptyState";
import { MRow, MSection } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MText } from "../ui/MText";
import { MatterColors, useMatterGlyphScale, useMatterTintFill } from "../ui/tokens";
import {
  designCommentEntries,
  designFramePins,
  isDesignCommentUnread,
  type DesignCommentEntry,
} from "./canvasPresentation";
import type { MatterCanvasStackParamList } from "./routes";

/** A work's comment threads (or one frame's): open first, then resolved. */
export function CommentsScreen() {
  const gt = useGT();
  const navigation = useMatterNavigation<MatterCanvasStackParamList>();
  const { params } = useMatterRoute<MatterCanvasStackParamList, "CanvasComments">();
  const [reloadKey, setReloadKey] = useState(0);
  const [pulled, setPulled] = useState(false);
  const { work, loading, error } = useDesignWork(params.environmentId, params.workId, reloadKey);
  const glyphScale = useMatterGlyphScale();
  const tint = useMatterTintFill();
  const focusedOnce = useRef(false);
  useFocusEffect(() => {
    if (focusedOnce.current) setReloadKey((key) => key + 1);
    focusedOnce.current = true;
  });
  if (pulled && !loading) setPulled(false);

  if (!work) {
    return (
      <View style={styles.center}>
        {error ? (
          <MEmptyState
            symbol="exclamationmark.triangle"
            title={gt`Couldn’t Read the Comments`}
            description={error}
          />
        ) : (
          <ActivityIndicator />
        )}
      </View>
    );
  }
  const entries = designCommentEntries(work, params.frameId);
  const open = entries.filter((entry) => entry.thread.status === "open");
  const resolved = entries.filter((entry) => entry.thread.status === "resolved");
  // Frame names only help when the list spans frames.
  const showFrame = params.frameId === undefined;
  const severalPages = work.pages.length > 1;
  // The unread lane only shows while some row needs it, so read rows keep the list's text edge.
  // On one frame, open rows lead with pin badges instead, so only resolved rows may need it.
  const dotLane = (params.frameId === undefined ? entries : resolved).some((entry) =>
    isDesignCommentUnread(entry.thread),
  );
  // On one frame, open threads lead with their pin's number so a row matches its pin.
  const pinLabels = new Map(
    params.frameId === undefined
      ? []
      : work.pages.flatMap((page) =>
          designFramePins(page, params.frameId!).map((pin) => [pin.id, pin.label] as const),
        ),
  );

  const row = (entry: DesignCommentEntry) => {
    const { thread } = entry;
    const first = thread.messages[0]!;
    const replies = thread.messages.length - 1;
    const place = showFrame
      ? [severalPages ? entry.page.title : null, entry.frame?.title ?? gt`Deleted frame`]
          .filter(Boolean)
          .join(" › ")
      : null;
    const meta = [
      place,
      replies === 0
        ? null
        : gt`${plural(
            { count: replies },
            { one: part`${{ count: replies }} reply`, other: part`${{ count: replies }} replies` },
          )}`,
      relativeTime(thread.updatedAt),
    ]
      .filter(Boolean)
      .join(" · ");
    const unread = isDesignCommentUnread(thread);
    const pinLabel = pinLabels.get(thread.id);
    const pinSize = 26 * glyphScale;
    return (
      <MRow
        key={thread.id}
        title={excerpt(first.text)}
        subtitle={meta}
        subtitleLines={2}
        leading={
          pinLabel !== undefined ? (
            <View
              accessibilityLabel={
                unread
                  ? gt`Pin ${{ number: pinLabel }}, unread replies`
                  : gt`Pin ${{ number: pinLabel }}`
              }
              style={[
                styles.pin,
                {
                  minWidth: pinSize,
                  height: pinSize,
                  borderRadius: pinSize / 2,
                  backgroundColor: tint,
                },
              ]}
            >
              <MText
                variant="footnote"
                weight="600"
                style={styles.pinLabel}
                maxFontSizeMultiplier={2}
              >
                {pinLabel}
              </MText>
              {unread ? (
                <View
                  style={[
                    styles.pinUnread,
                    { width: 9 * glyphScale, height: 9 * glyphScale, borderRadius: 5 * glyphScale },
                  ]}
                />
              ) : null}
            </View>
          ) : dotLane ? (
            <View style={[styles.dotLane, { width: 10 * glyphScale }]}>
              {unread ? (
                <View
                  accessibilityLabel={gt`Unread`}
                  style={[
                    styles.dot,
                    { width: 9 * glyphScale, height: 9 * glyphScale, borderRadius: 5 * glyphScale },
                  ]}
                />
              ) : null}
            </View>
          ) : undefined
        }
        onPress={() =>
          navigation.navigate("CanvasComment", {
            kind: "thread",
            environmentId: params.environmentId,
            workId: work.id,
            title: work.title,
            pageId: entry.page.id,
            threadId: thread.id,
          })
        }
      />
    );
  };

  return (
    <MGroupedScreen
      refreshControl={
        <RefreshControl
          refreshing={pulled}
          onRefresh={() => {
            setPulled(true);
            setReloadKey((key) => key + 1);
          }}
        />
      }
    >
      {error ? (
        <MText variant="footnote" color="secondaryLabel" style={styles.stale}>
          {gt`Couldn’t refresh, so this is the last copy read: ${{ error }}`}
        </MText>
      ) : null}
      {entries.length === 0 ? (
        <MEmptyState
          symbol="bubble.left.and.bubble.right"
          title={gt`No Comments`}
          description={
            params.frameId === undefined
              ? gt`Open a frame and touch and hold anywhere on it to leave a comment.`
              : gt`Touch and hold anywhere on the frame to leave a comment.`
          }
        />
      ) : null}
      {open.length > 0 ? (
        <MSection header={gt({ context: "open design comments" })`Open`}>{open.map(row)}</MSection>
      ) : null}
      {resolved.length > 0 ? (
        <MSection header={gt({ context: "resolved design comments" })`Resolved`}>
          {resolved.map(row)}
        </MSection>
      ) : null}
    </MGroupedScreen>
  );
}

/** A message's first lines for a row title; the sheet shows it whole. */
function excerpt(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > 140 ? `${flat.slice(0, 139).trimEnd()}…` : flat;
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: MatterColors.groupedBackground,
  },
  dotLane: { alignItems: "center" },
  stale: { paddingHorizontal: 20, paddingTop: 8 },
  pin: { alignItems: "center", justifyContent: "center", paddingHorizontal: 6 },
  pinLabel: { color: "#fff" },
  pinUnread: {
    position: "absolute",
    top: -2,
    right: -2,
    backgroundColor: MatterColors.red,
    borderWidth: 1.5,
    borderColor: MatterColors.groupedCell,
  },
  dot: { backgroundColor: MatterColors.blue },
});
