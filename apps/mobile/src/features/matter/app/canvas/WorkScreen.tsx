import { LegendList } from "@legendapp/list/react-native";
import { useFocusEffect } from "@react-navigation/native";
import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import type { CanvasPage, CanvasWork } from "@t3tools/contracts/matterDesign/canvasLibrary";
import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";
import { part, plural, useGT } from "gt-react-native";
import { useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";

import { RefreshControl } from "../../../../components/ui/RefreshControl";
import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import { useDesignWork } from "../api/matterDesign";
import { useMatterNavigation, useMatterRoute } from "../navigation/matterRoutes";
import { MButton } from "../ui/MButton";
import { MEmptyState } from "../ui/MEmptyState";
import { MText } from "../ui/MText";
import { MatterColors, useMatterFillInk, useMatterTintFill, useUnderBarReach } from "../ui/tokens";
import {
  CanvasCard,
  CanvasGridHeader,
  CanvasGridRow,
  gridRows,
  useCanvasGridColumns,
} from "./CanvasGrid";
import { designCommentCounts } from "./canvasPresentation";
import { DesignFrameThumbnail } from "./DesignFrameWebView";
import { designFrameMode, isDarkDesignMode } from "./designFrameHtml";
import type { MatterCanvasStackParamList } from "./routes";

type Item =
  | { readonly type: "header"; readonly key: string; readonly page: CanvasPage }
  | {
      readonly type: "row";
      readonly key: string;
      readonly page: CanvasPage;
      readonly frames: ReadonlyArray<DesignFrame>;
    }
  | { readonly type: "empty"; readonly key: string }
  | { readonly type: "stale"; readonly key: string; readonly error: string };

/** A work's pages, each a grid of its frames. */
export function WorkScreen() {
  const gt = useGT();
  const reach = useUnderBarReach();
  const navigation = useMatterNavigation<MatterCanvasStackParamList>();
  const { params } = useMatterRoute<MatterCanvasStackParamList, "CanvasWork">();
  const [reloadKey, setReloadKey] = useState(0);
  const [pulled, setPulled] = useState(false);
  const { work, loading, error } = useDesignWork(params.environmentId, params.workId, reloadKey);
  const { columns, cardWidth } = useCanvasGridColumns();
  const previewHeight = Math.round(cardWidth * 0.95);
  const focusedOnce = useRef(false);
  useFocusEffect(() => {
    if (focusedOnce.current) setReloadKey((key) => key + 1);
    focusedOnce.current = true;
  });
  if (pulled && !loading) setPulled(false);

  const counts = designCommentCounts(work?.pages.flatMap((page) => page.comments) ?? []);
  const badgeFill = useMatterTintFill();
  const badgeInk = useMatterFillInk();
  const openComments = () =>
    navigation.navigate("CanvasComments", {
      environmentId: params.environmentId,
      workId: params.workId,
      title: params.title,
    });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Comments is a native bar item, set through the navigator's options
  useLayoutEffect(() => {
    navigation.setOptions({
      title: work?.title ?? params.title,
      unstable_headerRightItems: (): NativeStackHeaderItem[] =>
        work
          ? [
              {
                type: "button",
                label: gt({ context: "button that opens a design's comments" })`Comments`,
                icon: { type: "sfSymbol", name: "bubble.left.and.bubble.right" },
                accessibilityLabel:
                  counts.open > 0
                    ? gt`Comments, ${{ count: counts.open }} open`
                    : gt({ context: "button that opens a design's comments" })`Comments`,
                badge:
                  counts.unread > 0
                    ? {
                        value: counts.unread,
                        style: { backgroundColor: badgeFill, color: badgeInk },
                      }
                    : undefined,
                onPress: () => openComments(),
              },
            ]
          : [],
    });
  }, [
    navigation,
    gt,
    work,
    params.title,
    counts.open,
    counts.unread,
    badgeFill,
    badgeInk,
    openComments,
  ]);

  if (!work) {
    return (
      <View style={styles.center}>
        {error ? (
          <MEmptyState
            symbol="exclamationmark.triangle"
            title={gt`Couldn’t Open This Design`}
            description={error}
          >
            <MButton
              variant="tinted"
              size="small"
              title={gt`Try Again`}
              onPress={() => setReloadKey((key) => key + 1)}
            />
          </MEmptyState>
        ) : (
          <ActivityIndicator />
        )}
      </View>
    );
  }

  const several = work.pages.length > 1;
  const items = [
    ...(error && work.pages.length > 0 ? [{ type: "stale" as const, key: "stale", error }] : []),
    ...work.pages.flatMap((page): Item[] => [
      ...(several ? [{ type: "header" as const, key: `h:${page.id}`, page }] : []),
      ...(page.frames.length === 0
        ? [{ type: "empty" as const, key: `e:${page.id}` }]
        : gridRows(page.frames, columns).map((frames, index) => ({
            type: "row" as const,
            key: `r:${page.id}:${index}:${columns}`,
            page,
            frames,
          }))),
    ]),
  ];

  const renderItem = ({ item }: { readonly item: Item }) => {
    if (item.type === "header") {
      const frames = item.page.frames.length;
      return (
        <CanvasGridHeader
          title={item.page.title}
          note={gt`${plural(
            { count: frames },
            { one: part`${{ count: frames }} frame`, other: part`${{ count: frames }} frames` },
          )}`}
        />
      );
    }
    if (item.type === "stale")
      return (
        <MText variant="footnote" color="secondaryLabel" style={styles.note}>
          {gt`Couldn’t refresh, so this is the last copy read: ${{ error: item.error }}`}
        </MText>
      );
    if (item.type === "empty")
      return (
        <MText variant="footnote" color="secondaryLabel" style={styles.note}>
          {gt`Nothing on this page yet.`}
        </MText>
      );
    return (
      <CanvasGridRow>
        {item.frames.map((frame) => (
          <FrameCard
            key={frame.id}
            environmentId={params.environmentId}
            work={work}
            page={item.page}
            frame={frame}
            width={cardWidth}
            previewHeight={previewHeight}
            onPress={() =>
              navigation.navigate("CanvasFrame", {
                environmentId: params.environmentId,
                workId: work.id,
                title: work.title,
                pageId: item.page.id,
                frameId: frame.id,
                frameTitle: frame.title,
              })
            }
          />
        ))}
      </CanvasGridRow>
    );
  };

  return (
    <LegendList
      renderScrollComponent={NativeScrollView}
      data={items}
      keyExtractor={(item) => item.key}
      getItemType={(item) => item.type}
      renderItem={renderItem}
      estimatedItemSize={previewHeight + 70}
      // Rows hold WebViews: a recycled row would show another frame until it reloads.
      recycleItems={false}
      drawDistance={previewHeight}
      contentInsetAdjustmentBehavior="automatic"
      refreshControl={
        <RefreshControl
          refreshing={pulled}
          onRefresh={() => {
            setPulled(true);
            setReloadKey((key) => key + 1);
          }}
        />
      }
      ListEmptyComponent={
        <MEmptyState
          symbol="square.on.square.dashed"
          title={gt`No Frames Yet`}
          description={gt`Frames an agent or you draw on this design show up here.`}
        />
      }
      style={[styles.list, reach.frame]}
      contentContainerStyle={[styles.content, reach.content]}
    />
  );
}

function FrameCard(props: {
  readonly environmentId: string;
  readonly work: CanvasWork;
  readonly page: CanvasPage;
  readonly frame: DesignFrame;
  readonly width: number;
  readonly previewHeight: number;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const { work, page, frame } = props;
  const mode = designFrameMode(work, page, frame);
  const counts = designCommentCounts(page.comments.filter((thread) => thread.frameId === frame.id));
  const size = `${frame.width} × ${frame.height}`;
  const detail =
    counts.open > 0
      ? gt`${{ size }} · ${plural(
          { count: counts.open },
          {
            one: part`${{ count: counts.open }} comment`,
            other: part`${{ count: counts.open }} comments`,
          },
        )}`
      : size;
  return (
    <CanvasCard
      width={props.width}
      previewHeight={props.previewHeight}
      title={frame.title}
      detail={detail}
      accessibilityLabel={
        counts.unread > 0
          ? gt`${{ title: frame.title }}, ${{ detail }}, unread replies`
          : gt`${{ title: frame.title }}, ${{ detail }}`
      }
      onPress={props.onPress}
      badge={counts.unread > 0 ? <View style={styles.unread} /> : null}
      preview={
        <DesignFrameThumbnail
          environmentId={props.environmentId}
          work={work}
          frame={frame}
          mode={mode}
          dark={isDarkDesignMode(work, mode)}
          width={props.width - 16}
          height={props.previewHeight - 16}
        />
      }
    />
  );
}

const styles = StyleSheet.create({
  list: { flex: 1, backgroundColor: MatterColors.groupedBackground },
  content: { paddingTop: 8, paddingBottom: 24 },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: MatterColors.groupedBackground,
  },
  note: { paddingHorizontal: 20, paddingBottom: 16 },
  unread: { width: 10, height: 10, borderRadius: 5, backgroundColor: MatterColors.ink },
});
