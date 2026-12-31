import { useFocusEffect } from "@react-navigation/native";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  CanvasTurnActivity,
  CanvasWork,
  CanvasWorkSummary,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import { part, plural, useGT } from "gt-react-native";
import { use, useCallback, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import { relativeTime } from "../../relativeTime";
import { useQuietThreadShell } from "../../../../state/entities";
import { useChatDesignActivity, useDesignWork } from "../api/matterDesign";
import { useChatGround } from "../chat/chatColors";
import { ChatColumnContext, useChatTranscript } from "../chat/ChatTranscriptContext";
import { useMatterRootNavigation } from "../navigation/matterRoutes";
import { tapHaptic } from "../ui/haptics";
import { MChevron } from "../ui/MList";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors } from "../ui/tokens";
import {
  designToolCompletionCount,
  selectFooterDesignCards,
  selectTurnFrames,
  singleFramePreviewHeight,
} from "./chatDesignCards.logic";
import { DesignFrameThumbnail } from "./DesignFrameWebView";
import { designFrameMode, isDarkDesignMode } from "./designFrameHtml";

const CARD_PADDING = 10;
const MULTI_THUMB_WIDTH = 168;
const MULTI_THUMB_HEIGHT = 136;

/**
 * Increments a counter whenever the screen regains focus so edits made in another window or
 * while away refresh without subscribing to `matterDesign.subscribe`.
 */
function useFocusRefreshKey(): number {
  const [generation, setGeneration] = useState(0);
  const focusedOnce = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (focusedOnce.current) setGeneration((value) => value + 1);
      focusedOnce.current = true;
    }, []),
  );
  return generation;
}

/**
 * Inline Matter Design turn cards rendered directly under the final assistant message of a turn.
 * Renders nothing when Matter Design is off or the turn touched no canvas.
 */
export function ChatDesignTurnCards({ runId }: { readonly runId: string }) {
  const { environmentId, threadId, externalEntries } = useChatTranscript();
  const { width: columnWidth } = use(ChatColumnContext);
  // Only the footer requests data. A request per mounted message would fan out on long chats.
  const { activities } = useChatDesignActivity(
    environmentId,
    threadId,
    null,
    externalEntries === null,
  );
  const matches = activities.filter((item) => item.threadId === threadId && item.turnId === runId);
  if (matches.length === 0) return null;
  return (
    <View style={styles.stack}>
      {matches.map((activity) => (
        <DesignTurnCard
          key={`${activity.workId}:${activity.turnId}`}
          environmentId={environmentId}
          activity={activity}
          cardWidth={columnWidth}
        />
      ))}
    </View>
  );
}

/**
 * Footer Matter Design cards for live/in-progress turns (before a final assistant reply lands) and
 * previously generated works linked to this chat without a matching turn-history card.
 */
export function ChatFooterDesignCards(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly entries: ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
}) {
  const { externalEntries } = useChatTranscript();
  const { width: columnWidth } = use(ChatColumnContext);
  const shell = useQuietThreadShell({
    environmentId: props.environmentId,
    threadId: props.threadId,
  });
  const working = threadRuntimeIsActive(shell?.runtime ?? null);
  const focusKey = useFocusRefreshKey();
  const completedDesignTools = designToolCompletionCount(props.entries);
  const { activities, linkedWorks } = useChatDesignActivity(
    props.environmentId,
    props.threadId,
    `${focusKey}:${working ? "w" : "i"}:${completedDesignTools}`,
    externalEntries === null,
  );
  const footer = selectFooterDesignCards({
    activities,
    linkedWorks,
    entries: props.entries,
    threadId: props.threadId,
    working,
  });
  if (footer.activities.length === 0 && footer.linkedWorks.length === 0) return null;
  return (
    <View style={styles.footerStack}>
      {footer.activities.map((activity) => (
        <DesignTurnCard
          key={`${activity.workId}:${activity.turnId}`}
          environmentId={props.environmentId}
          activity={activity}
          cardWidth={columnWidth}
        />
      ))}
      {footer.linkedWorks.map((work) => (
        <LinkedDesignWorkCard
          key={work.id}
          environmentId={props.environmentId}
          work={work}
          cardWidth={columnWidth}
        />
      ))}
    </View>
  );
}

function DesignTurnCard(props: {
  readonly environmentId: EnvironmentId;
  readonly activity: CanvasTurnActivity;
  readonly cardWidth: number;
}) {
  const gt = useGT();
  const root = useMatterRootNavigation();
  const { card } = useChatGround();
  const { environmentId, activity } = props;
  const { work } = useDesignWork(environmentId, activity.workId, activity.updatedAt);
  const { page, frames } = selectTurnFrames(work, activity);
  const title = work?.title ?? activity.workTitle;
  const pageTitle = page?.title ?? activity.pageTitle;
  const created = activity.createdFrameIds.length;
  const updated = activity.updatedFrameIds.length;
  const change =
    created > 0 && updated > 0
      ? gt`Created ${{ created }}, updated ${{ updated }} frames`
      : created > 0
        ? gt`${plural(
            { count: created },
            {
              one: part`Created ${{ count: created }} frame`,
              other: part`Created ${{ count: created }} frames`,
            },
          )}`
        : updated > 0
          ? gt`${plural(
              { count: updated },
              {
                one: part`Updated ${{ count: updated }} frame`,
                other: part`Updated ${{ count: updated }} frames`,
              },
            )}`
          : null;
  const summary = activity.restoredAt
    ? gt`Restored to the previous version`
    : [change, pageTitle].filter(Boolean).join(" · ");

  const openWork = () => {
    tapHaptic();
    root.navigate("CanvasWork", {
      environmentId,
      workId: activity.workId,
      title,
    });
  };
  const openFrame = (frame: DesignFrame) => {
    if (!work || !page) {
      openWork();
      return;
    }
    tapHaptic();
    root.navigate("CanvasFrame", {
      environmentId,
      workId: work.id,
      title: work.title,
      pageId: page.id,
      frameId: frame.id,
      frameTitle: frame.title,
    });
  };

  const innerWidth = Math.max(160, props.cardWidth - CARD_PADDING * 2);

  return (
    <View style={[styles.card, { backgroundColor: card }]}>
      {work && page && frames.length === 1 ? (
        <SingleFramePreview
          environmentId={environmentId}
          work={work}
          page={page}
          frame={frames[0]!}
          wellWidth={innerWidth}
          onPress={() => openFrame(frames[0]!)}
        />
      ) : work && page && frames.length > 1 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.strip}
        >
          {frames.map((frame) => {
            const mode = designFrameMode(work, page, frame);
            return (
              <Pressable
                key={frame.id}
                accessibilityRole="button"
                accessibilityLabel={gt`Open ${{ title: frame.title }}`}
                onPress={() => openFrame(frame)}
                style={({ pressed }) => [styles.stripItem, pressed ? styles.pressed : null]}
              >
                <View style={styles.stripWell}>
                  <DesignFrameThumbnail
                    environmentId={environmentId}
                    work={work}
                    frame={frame}
                    mode={mode}
                    dark={isDarkDesignMode(work, mode)}
                    width={MULTI_THUMB_WIDTH - 12}
                    height={MULTI_THUMB_HEIGHT - 12}
                  />
                </View>
                <MText
                  variant="caption1"
                  color="secondaryLabel"
                  numberOfLines={1}
                  style={styles.stripLabel}
                >
                  {frame.title}
                </MText>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Open ${{ title }}`}
          onPress={openWork}
          style={({ pressed }) => [
            styles.singleWell,
            { height: singleFramePreviewHeight(null, innerWidth) },
            pressed ? styles.pressed : null,
          ]}
        >
          <MSymbol name="square.on.square.dashed" size={28} color="tertiaryLabel" />
        </Pressable>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[title, summary].filter(Boolean).join(", ")}
        accessibilityHint={gt`Opens this design on the canvas.`}
        onPress={openWork}
        style={({ pressed }) => [styles.footer, pressed ? styles.pressed : null]}
      >
        <View style={styles.words}>
          <MText variant="subheadline" weight="600" numberOfLines={1}>
            {title}
          </MText>
          {summary ? (
            <MText variant="footnote" color="secondaryLabel" numberOfLines={1}>
              {summary}
            </MText>
          ) : null}
        </View>
        <MChevron />
      </Pressable>
    </View>
  );
}

function SingleFramePreview(props: {
  readonly environmentId: EnvironmentId;
  readonly work: CanvasWork;
  readonly page: CanvasWork["pages"][number];
  readonly frame: DesignFrame;
  readonly wellWidth: number;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const mode = designFrameMode(props.work, props.page, props.frame);
  const height = singleFramePreviewHeight(props.frame, props.wellWidth);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Open ${{ title: props.frame.title }}`}
      accessibilityHint={gt`Opens the interactive frame preview.`}
      onPress={props.onPress}
      style={({ pressed }) => [styles.singleWell, { height }, pressed ? styles.pressed : null]}
    >
      <DesignFrameThumbnail
        environmentId={props.environmentId}
        work={props.work}
        frame={props.frame}
        mode={mode}
        dark={isDarkDesignMode(props.work, mode)}
        width={props.wellWidth - 16}
        height={height - 16}
      />
    </Pressable>
  );
}

function LinkedDesignWorkCard(props: {
  readonly environmentId: EnvironmentId;
  readonly work: CanvasWorkSummary;
  readonly cardWidth: number;
}) {
  const gt = useGT();
  const root = useMatterRootNavigation();
  const { card } = useChatGround();
  const { environmentId, work } = props;
  const framesLabel = gt`${plural(
    { count: work.frameCount },
    {
      one: part`${{ count: work.frameCount }} frame`,
      other: part`${{ count: work.frameCount }} frames`,
    },
  )}`;
  const detail = gt({ context: "a design's frame count, then how long ago it changed" })`${{
    frames: framesLabel,
  }} · ${{ time: relativeTime(work.updatedAt) }}`;
  const innerWidth = Math.max(160, props.cardWidth - CARD_PADDING * 2);
  const preview = work.preview;
  const previewHeight = singleFramePreviewHeight(preview, innerWidth);
  const openWork = () => {
    tapHaptic();
    root.navigate("CanvasWork", {
      environmentId,
      workId: work.id,
      title: work.title,
    });
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`${{ title: work.title }}, ${{ detail }}`}
      accessibilityHint={gt`Opens this design on the canvas.`}
      onPress={openWork}
      style={({ pressed }) => [
        styles.card,
        { backgroundColor: card },
        pressed ? styles.pressed : null,
      ]}
    >
      <View style={[styles.singleWell, { height: previewHeight }]}>
        {preview ? (
          <DesignFrameThumbnail
            environmentId={environmentId}
            work={{
              id: work.id,
              assets: work.previewAssets ?? [],
              tokens: [],
              tokenLibraries: [],
              tokenModes: undefined,
            }}
            frame={preview}
            mode="light"
            dark={false}
            width={innerWidth - 16}
            height={previewHeight - 16}
          />
        ) : (
          <MSymbol name="square.on.square.dashed" size={28} color="tertiaryLabel" />
        )}
      </View>
      <View style={styles.footer}>
        <View style={styles.words}>
          <MText variant="subheadline" weight="600" numberOfLines={1}>
            {work.title}
          </MText>
          <MText variant="footnote" color="secondaryLabel" numberOfLines={1}>
            {detail}
          </MText>
        </View>
        <MChevron />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  stack: { marginTop: 10, gap: 10 },
  footerStack: { gap: 10 },
  card: {
    padding: CARD_PADDING,
    borderRadius: 18,
    borderCurve: "continuous",
    gap: 10,
  },
  singleWell: {
    borderRadius: 12,
    borderCurve: "continuous",
    overflow: "hidden",
    backgroundColor: MatterColors.secondaryFill,
    alignItems: "center",
    justifyContent: "center",
  },
  strip: { gap: 8 },
  stripItem: { width: MULTI_THUMB_WIDTH, gap: 4 },
  stripWell: {
    width: MULTI_THUMB_WIDTH,
    height: MULTI_THUMB_HEIGHT,
    borderRadius: 12,
    borderCurve: "continuous",
    overflow: "hidden",
    backgroundColor: MatterColors.secondaryFill,
    alignItems: "center",
    justifyContent: "center",
  },
  stripLabel: { paddingHorizontal: 2 },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 4,
    paddingBottom: 2,
  },
  words: { flex: 1, gap: 2 },
  pressed: { opacity: 0.6 },
});
