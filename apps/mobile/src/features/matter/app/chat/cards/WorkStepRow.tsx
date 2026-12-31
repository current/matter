import {
  toolCallLines,
  turnItemHasDetail,
  turnItemNeedsDetailFetch,
  turnItemOutputText,
} from "@t3tools/client-runtime/work-log/item-detail";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { viewedImageMarkdownSource } from "@t3tools/shared/markdownLinks";
import { mediaMimeType } from "@t3tools/shared/mediaPreview";
import { terminalOutputPlainText } from "@t3tools/shared/terminalOutput";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { CHAT_ACTIVITY } from "../chatSpacing";
import { FilePreviewGallery } from "../../../../../components/ui/FilePreviewGallery";
import type {
  FilePreviewItem,
  FilePreviewSource,
} from "../../../../../components/ui/FilePreviewModal.types";
import { filePreviewSourceIdentifier } from "../../../../../lib/filePreviewGallery";
import { MOBILE_MONO_FONT_FAMILIES } from "../../../../../lib/fontFamilies";
import { resolveMarkdownMediaPreview } from "../../../../../lib/markdownMedia";
import type { MediaActionsSource } from "../../../../../lib/mediaActionsSource";
import { useProject, useQuietThreadShell, useServerConfigs } from "../../../../../state/entities";
import { orchestrationEnvironment } from "../../../../../state/orchestration";
import { useTurnItemDetail } from "../../../../../state/queries";
import { useEnvironmentQuery } from "../../../../../state/query";
import { ThreadMarkdownImage } from "../../../../threads/ThreadMarkdownImage";
import { AsideToolShots, useAsideToolShots } from "../../aside/AsideToolShots";
import { useChatGround } from "../chatColors";
import { ChatFoldBody } from "../ChatMotionHeight";
import { chatWorkLabel } from "../chatWorkLabel";
import { useChatTranscript } from "../ChatTranscriptContext";
import { selectionHaptic } from "../../ui/haptics";
import { KEEPS_KEYBOARD } from "../../ui/keyboardGround";
import { MSymbol } from "../../ui/MSymbol";
import { MText } from "../../ui/MText";
import {
  MATTER_HAIRLINE,
  MatterColors,
  MatterRadius,
  useAccessibilityTextSize,
  useMatterTint,
} from "../../ui/tokens";
import type { MatterChatCardProps } from "./index";
import { MONO_MAX_SCALE, ScrollWell } from "./ScrollWell";
import { WORK_GLYPH_WEIGHT, workStepGlyph } from "./workGlyph";
import {
  isViewedImagePathArgument,
  resolveWorkStepViewedImage,
  workStepHasImages,
  workStepOutputImages,
  workStepOutputNoteKind,
  type WorkStepViewedImage,
} from "./workStepImages";
import { useWorkLane } from "./workLane";

const MONO = MOBILE_MONO_FONT_FAMILIES.system;
/** Long output scrolls inside its well instead of pushing the chat down a screen. */
const WELL_MAX_HEIGHT = 260;
const DIFF_MAX_CHARS = 6_000;

type Item = MatterChatCardProps["entry"]["item"];

function isLive(item: Item): boolean {
  return item.status === "pending" || item.status === "running" || item.status === "waiting";
}

/**
 * Resolves the workspace root of the thread that owns a work step. Projected items from a child
 * or ancestor thread may belong to a different worktree; returning null when that thread's shell
 * is unloaded keeps relative paths relative so the server resolves them against `sourceThreadId`.
 */
function useSourceWorkspaceRoot(sourceThreadId: ThreadId, enabled: boolean): string | null {
  const transcript = useChatTranscript();
  const isForeign = enabled && sourceThreadId !== transcript.threadId;
  const sourceShell = useQuietThreadShell(
    isForeign ? { environmentId: transcript.environmentId, threadId: sourceThreadId } : null,
  );
  const sourceProject = useProject(
    sourceShell === null
      ? null
      : { environmentId: transcript.environmentId, projectId: sourceShell.projectId },
  );
  if (!enabled || !isForeign) return transcript.workspaceRoot;
  return sourceShell?.worktreePath ?? sourceProject?.workspaceRoot ?? null;
}

/**
 * One step inside an open "Worked for" group: its glyph and one-line label, and a tap opens what
 * it did under it (the thinking, the command and its output, the files, the results).
 */
export function WorkStepRow(props: MatterChatCardProps) {
  const gt = useGT();
  const m = useMessages();
  const transcript = useChatTranscript();
  const large = useAccessibilityTextSize();
  const [open, setOpen] = useState(false);
  const { item } = props.entry;
  const live = isLive(item);
  const failed = item.status === "failed";
  const label = chatWorkLabel(item, transcript.workspaceRoot, m);
  const shots = useAsideToolShots(item.id);
  const sourceWorkspaceRoot = useSourceWorkspaceRoot(
    props.entry.sourceThreadId,
    item.type === "dynamic_tool",
  );
  const opens =
    turnItemHasDetail(item) ||
    shots.length > 0 ||
    workStepHasImages(item, {
      external: transcript.externalEntries !== null,
      threadId: props.entry.sourceThreadId,
      itemId: props.entry.sourceItemId,
      workspaceRoot: sourceWorkspaceRoot,
    });
  const { glyph, lane, gap } = useWorkLane();
  const counts = item.type === "file_change" ? changeCounts(item) : null;
  const exit =
    item.type === "command_execution" && item.exitCode !== undefined && item.exitCode !== 0
      ? item.exitCode
      : null;

  return (
    <View>
      <Pressable
        accessibilityRole={opens ? "button" : undefined}
        accessibilityState={opens ? { expanded: open } : undefined}
        accessibilityLabel={[
          label,
          failed ? gt({ context: "a work step that failed" })`Failed` : null,
          counts
            ? gt`${plural(
                { count: counts.additions },
                {
                  one: part`1 line added`,
                  other: part`${{ count: counts.additions }} lines added`,
                },
              )}, ${plural(
                { count: counts.deletions },
                { one: part`1 removed`, other: part`${{ count: counts.deletions }} removed` },
              )}`
            : null,
        ]
          .filter(Boolean)
          .join(", ")}
        disabled={!opens}
        hitSlop={CHAT_ACTIVITY.slop}
        onPress={() => {
          selectionHaptic();
          setOpen((value) => !value);
        }}
        style={({ pressed }) => [styles.row, { gap, opacity: pressed ? 0.55 : 1 }]}
      >
        <View style={[styles.glyph, { width: lane }]}>
          <MSymbol
            name={failed ? "exclamationmark.circle" : workStepGlyph(item)}
            size={glyph}
            weight={WORK_GLYPH_WEIGHT}
            color={failed ? "red" : live ? "label" : "secondaryLabel"}
          />
        </View>
        <MText
          variant="footnote"
          color={live ? "label" : "secondaryLabel"}
          // An open command shows itself in full in the well below, so its label stays short.
          numberOfLines={open && item.type !== "command_execution" ? undefined : large ? 3 : 1}
          style={[styles.label, item.type === "command_execution" ? styles.commandLabel : null]}
        >
          {label}
        </MText>
        {counts && (counts.additions > 0 || counts.deletions > 0) ? (
          <MText variant="footnote" tabular color="secondaryLabel" style={styles.trailing}>
            <MText variant="footnote" tabular color="green">
              +
            </MText>
            {`${counts.additions} `}
            <MText variant="footnote" tabular color="red">
              −
            </MText>
            {counts.deletions}
          </MText>
        ) : null}
        {exit !== null && !open ? (
          <MText variant="footnote" tabular color="red" style={styles.trailing}>
            {gt({ context: "a command's nonzero exit code" })`exit ${{ code: exit }}`}
          </MText>
        ) : null}
      </Pressable>
      <ChatFoldBody open={open}>
        <View style={[styles.body, { paddingLeft: lane + gap }]}>
          <StepDetail entry={props.entry} />
        </View>
      </ChatFoldBody>
    </View>
  );
}

function changeCounts(item: Extract<Item, { type: "file_change" }>) {
  if (item.additions === undefined && item.deletions === undefined) return null;
  return { additions: item.additions ?? 0, deletions: item.deletions ?? 0 };
}

function StepDetail(props: { readonly entry: MatterChatCardProps["entry"] }) {
  const { item } = props.entry;
  switch (item.type) {
    case "reasoning":
      return <ReasoningDetail entry={props.entry} item={item} />;
    case "command_execution":
      return <CommandDetail entry={props.entry} item={item} />;
    case "file_change":
      return <FileChangeDetail item={item} />;
    case "file_search":
      return (
        <QueryDetail
          query={item.pattern?.trim() || null}
          output={turnItemOutputText(item)}
          failed={item.status === "failed"}
        />
      );
    case "web_search":
      return (
        <QueryDetail
          query={item.patterns?.join(", ") || null}
          output={turnItemOutputText(item)}
          failed={item.status === "failed"}
        />
      );
    case "dynamic_tool":
      return <ToolDetail entry={props.entry} item={item} />;
    default:
      return null;
  }
}

/** Full reasoning text, fetching on demand when cold open preview-compacted it. */
function ReasoningDetail(props: {
  readonly entry: MatterChatCardProps["entry"];
  readonly item: Extract<Item, { type: "reasoning" }>;
}) {
  const gt = useGT();
  const transcript = useChatTranscript();
  const fetches = transcript.externalEntries === null && turnItemNeedsDetailFetch(props.item);
  const detail = useTurnItemDetail(
    fetches ? { environmentId: transcript.environmentId, row: props.entry } : null,
  );
  const fetched = detail.data?.item?.type === "reasoning" ? detail.data.item : null;
  const text = (fetched?.text ?? props.item.text).trim();
  const note =
    !fetches || fetched !== null
      ? null
      : detail.error
        ? gt`Couldn't load output: ${{ error: detail.error }}`
        : detail.data
          ? gt`Output is no longer available.`
          : gt`Loading output…`;
  return (
    <View style={styles.detail}>
      {text.length > 0 ? (
        <MText variant="footnote" color="secondaryLabel" selectable>
          {text}
        </MText>
      ) : null}
      {note !== null ? <OutputNote text={note} /> : null}
    </View>
  );
}

/** A command over its output, in one well, the way a terminal prints them. */
function CommandDetail(props: {
  readonly entry: MatterChatCardProps["entry"];
  readonly item: Extract<Item, { type: "command_execution" }>;
}) {
  const gt = useGT();
  const transcript = useChatTranscript();
  const configs = useServerConfigs();
  // A chat outside the thread store (Aside) has no command output stream on its machine.
  const streams =
    transcript.externalEntries === null &&
    configs.get(transcript.environmentId)?.environment.capabilities.commandOutputStreaming === true;
  const command = toolCallLines({ command: props.item.input }).command;
  const exit = props.item.exitCode;
  return (
    <View style={styles.detail}>
      <Well>
        {command ? (
          <Text
            selectable
            maxFontSizeMultiplier={MONO_MAX_SCALE}
            style={[styles.code, { color: MatterColors.label }]}
          >
            <Text style={{ color: MatterColors.secondaryLabel }}>$ </Text>
            {command}
          </Text>
        ) : null}
        {command ? <View style={MATTER_HAIRLINE} /> : null}
        {streams ? <StreamedOutput entry={props.entry} /> : <FetchedOutput entry={props.entry} />}
      </Well>
      {exit !== undefined && exit !== 0 ? (
        <MText variant="footnote" tabular color="red">
          {gt`Exited with code ${{ code: exit }}`}
        </MText>
      ) : null}
    </View>
  );
}

/** Output the server keeps streaming as the command runs; mounted only while the step is open. */
function StreamedOutput(props: { readonly entry: MatterChatCardProps["entry"] }) {
  const gt = useGT();
  const transcript = useChatTranscript();
  const { data, error } = useEnvironmentQuery(
    orchestrationEnvironment.v2.commandOutput({
      environmentId: transcript.environmentId,
      input: { threadId: props.entry.sourceThreadId, itemId: props.entry.sourceItemId },
    }),
  );
  const text = data?.output.text ?? "";
  if (text.length > 0) return <OutputText text={terminalOutputPlainText(text)} />;
  return (
    <OutputNote
      text={
        error
          ? gt`Couldn't load output: ${{ error }}`
          : data === null || data === undefined
            ? gt`Loading output…`
            : data.running
              ? gt`No output yet.`
              : gt`No output.`
      }
    />
  );
}

/** Output stored on the item, or fetched once when the transcript left it out. */
function FetchedOutput(props: { readonly entry: MatterChatCardProps["entry"] }) {
  const transcript = useChatTranscript();
  const fetches = transcript.externalEntries === null && turnItemNeedsDetailFetch(props.entry.item);
  const detail = useTurnItemDetail(
    fetches ? { environmentId: transcript.environmentId, row: props.entry } : null,
  );
  return (
    <FetchedOutputContent
      item={props.entry.item}
      fetches={fetches}
      fetched={detail.data?.item ?? null}
      hasResponse={detail.data !== null && detail.data !== undefined}
      error={detail.error}
    />
  );
}

function FetchedOutputContent(props: {
  readonly item: Item;
  readonly fetches: boolean;
  readonly fetched: Item | null;
  readonly hasResponse: boolean;
  readonly error: string | null;
  readonly hasMedia?: boolean;
}) {
  const gt = useGT();
  const outputOmitted =
    (props.item.type === "command_execution" || props.item.type === "dynamic_tool") &&
    props.item.outputOmitted === true;
  const shown = props.fetched ?? (outputOmitted ? null : props.item);
  const text = shown ? turnItemOutputText(shown) : null;
  if (text) return <OutputText text={terminalOutputPlainText(text)} />;
  const note = workStepOutputNoteKind({
    text,
    hasMedia: props.hasMedia === true,
    fetches: props.fetches,
    fetched: props.fetched !== null,
    hasResponse: props.hasResponse,
    error: props.error,
    live: isLive(props.item),
  });
  switch (note) {
    case null:
      return null;
    case "error":
      return <OutputNote text={gt`Couldn't load output: ${{ error: props.error! }}`} />;
    case "unavailable":
      return <OutputNote text={gt`Output is no longer available.`} />;
    case "loading":
      return <OutputNote text={gt`Loading output…`} />;
    case "no-output-yet":
      return <OutputNote text={gt`No output yet.`} />;
    case "no-output":
      return <OutputNote text={gt`No output.`} />;
  }
}

function FileChangeDetail(props: { readonly item: Extract<Item, { type: "file_change" }> }) {
  const transcript = useChatTranscript();
  const files = props.item.changes?.length
    ? props.item.changes.map((change) => change.path)
    : [props.item.fileName];
  const diff = props.item.diffStr?.trim() ?? "";
  return (
    <View style={styles.detail}>
      <View style={styles.files}>
        {files.map((path) => (
          <MText key={path} variant="footnote" color="secondaryLabel" selectable>
            {relativePath(path, transcript.workspaceRoot)}
          </MText>
        ))}
      </View>
      {diff ? (
        <Well>
          <DiffText
            diff={diff.length > DIFF_MAX_CHARS ? `${diff.slice(0, DIFF_MAX_CHARS)}\n…` : diff}
          />
        </Well>
      ) : null}
    </View>
  );
}

function relativePath(path: string, root: string | null): string {
  if (root && path.startsWith(`${root}/`)) return path.slice(root.length + 1);
  return path;
}

function DiffText(props: { readonly diff: string }) {
  return (
    <ScrollWell maxHeight={WELL_MAX_HEIGHT}>
      <Text selectable maxFontSizeMultiplier={MONO_MAX_SCALE} style={styles.code}>
        {props.diff.split("\n").map((line, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- a diff's lines never reorder
          <Text key={index} style={{ color: diffLineColor(line) }}>
            {index > 0 ? "\n" : ""}
            {diffMark(line) ? (
              <>
                <Text style={{ color: diffMark(line) }}>{line.slice(0, 1)}</Text>
                {line.slice(1)}
              </>
            ) : (
              line
            )}
          </Text>
        ))}
      </Text>
    </ScrollWell>
  );
}

/** Added and removed lines keep their words in ink; only the leading sign takes the colour. */
function diffMark(line: string) {
  if (line.startsWith("+") && !line.startsWith("+++")) return MatterColors.green;
  if (line.startsWith("-") && !line.startsWith("---")) return MatterColors.red;
  return null;
}

function diffLineColor(line: string) {
  if (line.startsWith("@@")) return MatterColors.secondaryLabel;
  return MatterColors.label;
}

function QueryDetail(props: {
  readonly query: string | null;
  readonly output: string | null;
  readonly failed: boolean;
}) {
  const gt = useGT();
  return (
    <Well>
      {props.query ? (
        <Text
          selectable
          maxFontSizeMultiplier={MONO_MAX_SCALE}
          style={[styles.code, { color: MatterColors.label }]}
        >
          {props.query}
        </Text>
      ) : null}
      {props.query ? <View style={MATTER_HAIRLINE} /> : null}
      {props.output ? (
        <OutputText text={props.output} tone={props.failed ? "red" : undefined} />
      ) : (
        <OutputNote text={gt`No results.`} />
      )}
    </Well>
  );
}

function buildViewedImagePreview(input: {
  readonly viewed: WorkStepViewedImage;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null;
}) {
  const { viewed, environmentId, threadId, workspaceRoot } = input;
  const media = resolveMarkdownMediaPreview(viewedImageMarkdownSource(viewed.path), {
    environmentId,
    threadId,
    workspaceRoot,
    imageEmbed: true,
  });
  const mediaActions = media?.source.actionsSource;
  const actionsSource: MediaActionsSource =
    mediaActions && "resource" in mediaActions
      ? { ...mediaActions, resource: viewed.asset.resource }
      : {
          environmentId,
          threadId,
          resource: viewed.asset.resource,
          name: viewed.asset.alt,
          mimeType: mediaMimeType(viewed.path) ?? "image/*",
        };
  const item: FilePreviewItem = {
    kind: "image",
    name: viewed.asset.alt,
    environmentId,
    resource: viewed.asset.resource,
    ...(viewed.asset.srcFragment ? { srcFragment: viewed.asset.srcFragment } : {}),
    actionsSource,
  };
  return {
    path: viewed.path,
    asset: viewed.asset,
    actionsSource,
    item,
  };
}

/** A tool call's arguments, one per line, over what it returned. */
function ToolDetail(props: {
  readonly entry: MatterChatCardProps["entry"];
  readonly item: Extract<Item, { type: "dynamic_tool" }>;
}) {
  const gt = useGT();
  const transcript = useChatTranscript();
  const tint = useMatterTint();
  const external = transcript.externalEntries !== null;
  const shots = useAsideToolShots(props.item.id);
  const fetches = !external && turnItemNeedsDetailFetch(props.item);
  const detail = useTurnItemDetail(
    fetches ? { environmentId: transcript.environmentId, row: props.entry } : null,
  );
  const fetched = detail.data?.item?.type === "dynamic_tool" ? detail.data.item : null;
  const shown = fetched ?? props.item;
  const sourceWorkspaceRoot = useSourceWorkspaceRoot(props.entry.sourceThreadId, true);
  const call = toolCallLines({ args: shown.input });
  const viewed = resolveWorkStepViewedImage(shown, {
    external,
    threadId: props.entry.sourceThreadId,
    workspaceRoot: sourceWorkspaceRoot,
  });
  const viewedPreview = viewed
    ? buildViewedImagePreview({
        viewed,
        environmentId: transcript.environmentId,
        threadId: props.entry.sourceThreadId,
        workspaceRoot: sourceWorkspaceRoot,
      })
    : null;
  const outputImages = workStepOutputImages(
    shown,
    { threadId: props.entry.sourceThreadId, itemId: props.entry.sourceItemId },
    { external, hasViewedImage: viewedPreview !== null },
  ).map((image) => {
    const actionsSource: MediaActionsSource = {
      environmentId: transcript.environmentId,
      threadId: props.entry.sourceThreadId,
      resource: image.resource,
      name: image.name,
      mimeType: image.mimeType,
    };
    const item: FilePreviewItem = {
      kind: "image",
      name: image.name,
      environmentId: transcript.environmentId,
      resource: image.resource,
      actionsSource,
    };
    return { resource: image.resource, actionsSource, item };
  });
  const galleryItems: FilePreviewItem[] = [
    ...(viewedPreview ? [viewedPreview.item] : []),
    ...outputImages.map((image) => image.item),
  ];
  const hasMedia = viewedPreview !== null || outputImages.length > 0 || shots.length > 0;
  const openPreview = (source: FilePreviewSource) => {
    selectionHaptic();
    transcript.onPreview(source);
  };
  return (
    <Well>
      {call.args?.map((argument) => {
        const opensImage =
          viewedPreview !== null &&
          isViewedImagePathArgument(argument.key, argument.text, viewedPreview.path);
        return opensImage ? (
          <Pressable
            key={argument.key}
            accessibilityRole="button"
            accessibilityLabel={gt`Open ${{ name: viewedPreview.asset.alt }}`}
            onPress={() =>
              openPreview({
                ...viewedPreview.item,
                sourceIdentifier: filePreviewSourceIdentifier(viewedPreview.item),
                gallery: galleryItems,
              })
            }
            style={({ pressed }) => (pressed ? styles.pressed : null)}
          >
            <Text
              maxFontSizeMultiplier={MONO_MAX_SCALE}
              style={[styles.code, { color: MatterColors.label }]}
            >
              <Text style={{ color: MatterColors.secondaryLabel }}>{`${argument.key}: `}</Text>
              <Text style={{ color: tint, textDecorationLine: "underline" }}>{argument.text}</Text>
            </Text>
          </Pressable>
        ) : (
          <Text
            key={argument.key}
            selectable
            maxFontSizeMultiplier={MONO_MAX_SCALE}
            style={[styles.code, { color: MatterColors.label }]}
          >
            <Text style={{ color: MatterColors.secondaryLabel }}>{`${argument.key}: `}</Text>
            {argument.text}
          </Text>
        );
      })}
      {call.argsText ? (
        <Text
          selectable
          maxFontSizeMultiplier={MONO_MAX_SCALE}
          style={[styles.code, { color: MatterColors.label }]}
        >
          {call.argsText}
        </Text>
      ) : null}
      {call.args || call.argsText ? <View style={MATTER_HAIRLINE} /> : null}
      {viewedPreview !== null || outputImages.length > 0 ? (
        <FilePreviewGallery value={galleryItems}>
          <View style={styles.media}>
            {viewedPreview ? (
              <ThreadMarkdownImage
                environmentId={transcript.environmentId}
                resource={viewedPreview.asset.resource}
                alt={viewedPreview.asset.alt}
                srcFragment={viewedPreview.asset.srcFragment}
                actionsSource={viewedPreview.actionsSource}
                onPressPreview={openPreview}
              />
            ) : null}
            {outputImages.map((image) => (
              <ThreadMarkdownImage
                key={image.resource.index}
                environmentId={transcript.environmentId}
                resource={image.resource}
                alt={null}
                actionsSource={image.actionsSource}
                onPressPreview={openPreview}
              />
            ))}
          </View>
        </FilePreviewGallery>
      ) : null}
      <FetchedOutputContent
        item={props.item}
        fetches={fetches}
        fetched={fetched}
        hasResponse={detail.data !== null && detail.data !== undefined}
        error={detail.error}
        hasMedia={hasMedia}
      />
      <AsideToolShots itemId={props.item.id} />
    </Well>
  );
}

function Well(props: { readonly children: ReactNode }) {
  const card = useChatGround().card;
  return (
    <View {...KEEPS_KEYBOARD} style={[styles.well, { backgroundColor: card }]}>
      {props.children}
    </View>
  );
}

function OutputText(props: { readonly text: string; readonly tone?: "red" }) {
  return (
    <ScrollWell maxHeight={WELL_MAX_HEIGHT}>
      <Text
        selectable
        maxFontSizeMultiplier={MONO_MAX_SCALE}
        style={[
          styles.code,
          { color: props.tone ? MatterColors.red : MatterColors.secondaryLabel },
        ]}
      >
        {props.text.trimEnd()}
      </Text>
    </ScrollWell>
  );
}

function OutputNote(props: { readonly text: string }) {
  return (
    <MText variant="footnote" color="secondaryLabel">
      {props.text}
    </MText>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", minHeight: CHAT_ACTIVITY.height },
  glyph: { alignItems: "center" },
  label: { flexShrink: 1 },
  // A command reads as the terminal prints it, as in the well it opens and the Mac's work log.
  commandLabel: { fontFamily: MONO },
  trailing: { flexShrink: 0 },
  body: { paddingTop: 2, paddingBottom: 8 },
  detail: { gap: 6 },
  files: { gap: 2 },
  well: {
    borderRadius: MatterRadius.item,
    borderCurve: "continuous",
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  media: { gap: 8 },
  pressed: { opacity: 0.65 },
  code: { fontFamily: MONO, fontSize: 13, lineHeight: 18 },
});
