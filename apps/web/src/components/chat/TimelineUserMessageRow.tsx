import type { ProviderMentionSkill } from "@t3tools/client-runtime/providerSkills";
import { copySnapshot as copySnapshotToClipboard } from "./copySnapshot";
import { InlineAudioPreview } from "../files/InlineAudioPreview";
import { filePreviewKind } from "@t3tools/shared/filePreview";
import { voiceMessageDuration } from "@t3tools/shared/speech";
import type { MarkdownExtensions } from "~/markdown/wordsHast";
import { part, plural, T, useGT, useMessages, Var } from "gt-react";
import { findRevealRef } from "./markdownFindContext";
import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { type EnvironmentId, type MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { EnvironmentMachineKind } from "@t3tools/contracts/environment";
import type { OrchestrationV2LinkedSender } from "@t3tools/contracts/orchestrationV2";
import { isThreadMoveMessage } from "@t3tools/contracts/orchestratorMcp";
import { messageSenderReference, threadReferenceRef } from "@t3tools/client-runtime/thread-origin";
import {
  resolveUserMessagePresentation,
  splitUserMessageFileQuotes,
} from "@t3tools/client-runtime/user-message";
import { Link } from "@tanstack/react-router";
import { SideThreadsOpenContext } from "../../hooks/useSideThreadTrigger";
import { useIsClaudeCloudThread } from "../../lib/claudeCloudThread.matter";
import { useThreadTitle } from "../../state/threadTitles";
import { useEnvironmentLabel, useEnvironmentMachine } from "../../state/environments";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { useEnvironmentScope } from "../../state/session";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { composerFileLinksToPlainText } from "@t3tools/shared/composerInlineTokens";
import { memo, use, useState, type ReactNode } from "react";
import {
  createMessageAttachmentPreviewProjector,
  selectMessageImageResources,
} from "../../session-logic";
import {
  type ChatAttachment,
  type ChatFileAttachment,
  isFileAttachment,
  isImageAttachment,
  isVideoAttachment,
} from "../../types";
import ChatMarkdown from "../ChatMarkdown";
import {
  ArrowRightIcon,
  CalendarClockIcon,
  ChevronDownIcon,
  DownloadIcon,
  EyeIcon,
  type LucideIcon,
  MessagesSquareIcon,
  MonitorUpIcon,
  PaperclipIcon,
  PencilIcon,
  LinkIcon,
} from "lucide-react";
import { Button } from "../ui/button";
import { TimelineSystemDivider } from "./TimelineSystemDivider";
import { FreshSessionRow, useModelSwitchNote } from "./V2LifecycleRow";
import { useAssetUrlRefresh, useAssetUrls, useAssetUrlState } from "../../assets/assetUrls";
import { AttachmentImage } from "../media/AttachmentImage";
import { MediaVideoPlayer } from "../media/MediaVideoPlayer";
import {
  buildAttachmentVideoAsset,
  buildAttachmentVideoPreview,
  buildExpandedImagePreview,
} from "./ExpandedImagePreview";
import {
  SNAP_SHOT_ATTACHMENT_FRAME_CLASS,
  SnapShotAttachmentDetails,
} from "./SnapShotAttachmentDetails";
import { GuestMessageName, guestBubbleClassName } from "./guestMessageStyle";
import { MessageCopyButton } from "./MessageCopyButton";
import { promptLinkFor } from "../promptLinks/copyPromptLink";
import { PierreEntryIcon } from "./PierreEntryIcon";
import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { formatBytes } from "../../lib/formatBytes";
import {
  asKnownContextRecord,
  resolveUserMessageContext,
  selectedMessageContextFragment,
} from "~/lib/composerContextRecords";
import {
  collectComposerContextReferences,
  formatComposerContextReference,
} from "@t3tools/shared/composerContextReferences";
import {
  COMPOSER_CONTEXT_CLIPBOARD_MIME,
  encodeComposerContextClipboardHtml,
  encodeComposerContextFragment,
} from "@t3tools/shared/composerContextClipboard";
import { chatMarkdownClipboardPayload } from "@t3tools/shared/markdownClipboard";
import type { ChatMarkdownContextReference } from "../ChatMarkdown";
import { cn } from "~/lib/utils";
import { markdownProseDirection, textDirection } from "~/textDirection";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { formatChatTimestampTooltip, formatDayAwareTimestamp } from "../../timestampFormat";
import { approvedPlanMarkdown } from "@t3tools/client-runtime/matter/plan-approval";
import { MatterPlanApprovedRow } from "./MatterPlanApprovedRow.matter";
import { MatterWorkflowOpening } from "./MatterWorkflowOpening.matter";
import { isMatterRoomDelivery, MatterRoomDeliveryRow } from "./MatterRoomDeliveryRow.matter";
import {
  isMatterChannelDelivery,
  MatterChannelDeliveryRow,
} from "./MatterChannelDeliveryRow.matter";
import { isMatterBotCardReceipt } from "../bots/matter/cards/matterBotCardEntry";
import {
  isMatterBotComputerNote,
  MatterBotComputerReceipt,
} from "../bots/matter/stage/MatterBotComputerReceipt";
import { MatterBotCardReceiptRow } from "../bots/matter/cards/MatterBotCardReceipt";
import { useTallEnoughToFold } from "./useTallEnoughToFold";
import { TimelineRowCtx, TimelineRowActivityCtx, type TimelineRow } from "./timelineRowContext";
import {
  MESSAGE_HEADING_LEVEL,
  MessageAuthorHeading,
  OwnerMessageAuthorContext,
  TimelineRowTimestamp,
} from "./TimelineRowParts";
import { loneVideoFrame } from "@t3tools/client-runtime/lone-video-frame";
import { linkPastedSecretReferences } from "@t3tools/client-runtime/secret-request";
import { SavedSecretChip } from "./SavedSecretChip";
import { UserMessageContextReferenceChip } from "./UserMessageContextChips";
import {
  LONE_IMAGE_MIN_SIDE_PX,
  LONE_VIDEO_LIMITS,
  loneImageFrameSize,
  readVideoSize,
  resolvePreviewAnnotationImage,
  userMessageFileLabel,
  writeVideoSize,
} from "./TimelineUserMessageRow.logic";
import { DirectReaction } from "./MatterDirectReactions.matter";
import { MatterSentReplyHeader, MatterUserReplyButton } from "./MatterComposerReplyBar.matter";
import { extractLeadingReplyReference } from "./matterMessageReply.matter";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { MatterPhoneResultLink } from "./MatterPhoneResultLink.matter";
import { isSteerNotDelivered, MatterSteerReceipt } from "./MatterSteerReceipt.matter";
import { MatterBotChatPresentationCtx } from "../bots/matter/chat/botChatPresentation";

// Drawn inside the media so dark screenshots keep an edge on the dark background.
const MEDIA_EDGE_CLASS_NAME =
  "relative after:pointer-events-none after:absolute after:inset-0 after:z-10 after:rounded-[inherit] after:ring-1 after:ring-inset after:ring-black/9 dark:after:ring-white/12";

// Attachments carry no dimensions, so the frame keeps its 192px reservation until the image
// loads. Most screenshots fill that height; only a short image that loads on screen shrinks it.
function LoneMessageImage({
  name,
  mimeType,
  src,
}: {
  readonly name: string;
  readonly mimeType: string;
  readonly src: string;
}) {
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const measure = (image: HTMLImageElement | null) => {
    if (natural !== null || !image?.complete) return;
    if (image.naturalWidth <= 0 || image.naturalHeight <= 0) return;
    setNatural({ width: image.naturalWidth, height: image.naturalHeight });
  };
  const frame = natural ? loneImageFrameSize(natural) : null;
  return (
    <AttachmentImage
      ref={measure}
      name={name}
      mimeType={mimeType}
      src={src}
      alt={name}
      decoding="async"
      loading="lazy"
      onLoad={(event) => measure(event.currentTarget)}
      className={cn(
        "block max-w-full transform-gpu object-contain",
        frame ? "h-auto" : "h-48 w-auto min-w-24",
      )}
      style={
        frame
          ? {
              width: frame.width,
              // A narrower column shrinks the frame through its aspect ratio.
              aspectRatio: `${frame.width} / ${frame.height}`,
              minHeight: Math.min(LONE_IMAGE_MIN_SIDE_PX, frame.height),
            }
          : undefined
      }
    />
  );
}

// A scroller's own border-radius does not clip its classic scrollbar; an ancestor's clip does.
const FOLDED_BODY_CLIP_CLASS_NAME = "overflow-hidden rounded-b-2xl";

const BUBBLE_CHIP_CLASS_NAME =
  "[&_[data-slot=context-chip]]:[--context-chip-message-ink:var(--context-chip-message)]";

function MessageFileCard({
  file,
  copyMarkdown,
  inert = false,
  className,
}: {
  readonly file: ChatFileAttachment;
  readonly copyMarkdown?: string | undefined;
  readonly inert?: boolean;
  readonly className?: string | undefined;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const pastedText = file.source?._tag === "pasted-text";
  const label = userMessageFileLabel(file, m);
  const extension =
    /\.([a-z0-9]{1,8})$/i.exec(file.name)?.[1]?.toUpperCase() ??
    gt({ context: "file type badge when the name has no extension" })`File`;
  const identity = (
    <>
      <span
        className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-background/60"
        data-matter-file-tile=""
      >
        <PierreEntryIcon pathValue={file.name} kind="file" theme={ctx.resolvedTheme} />
      </span>
      <span className="min-w-0 flex-1" data-matter-file-name="">
        <span
          className="block truncate text-sm font-medium group-hover/file:underline"
          dir={textDirection(label)}
        >
          {label}
        </span>
        <span className="block text-xs text-muted-foreground tabular-nums">
          {file.downloadable === false ? (
            <T>Sending…</T>
          ) : (
            <>
              {!pastedText && `${extension} · `}
              {formatAttachmentSize(file.sizeBytes, m, locale)}
            </>
          )}
        </span>
      </span>
    </>
  );
  return (
    <div
      data-markdown-copy={copyMarkdown}
      data-matter-file-card=""
      className={cn(
        "flex w-64 max-w-full items-center gap-1 rounded-2xl bg-message py-2 ps-2 pe-1 text-message-foreground",
        className,
      )}
    >
      {inert || file.downloadable === false ? (
        <>
          <div className="flex min-w-0 flex-1 items-center gap-3">{identity}</div>
          {!inert && (
            <Button
              size="icon-xs"
              variant="ghost-muted"
              disabled
              aria-label={gt`Sending attachment`}
            >
              <DownloadIcon />
            </Button>
          )}
        </>
      ) : (
        <>
          <button
            type="button"
            aria-label={gt`Preview ${{ label }}`}
            onClick={() => ctx.onFileOpen(file)}
            className="group/file focus-visible:ring-ring/70 flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-xl text-left focus-visible:ring-2 focus-visible:ring-inset focus-visible:outline-none"
          >
            {identity}
          </button>
          <SharedTooltipTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Download ${{ label }}`}
                onClick={() => ctx.onFileDownload(file)}
              />
            }
            label={
              <>
                <T>
                  Download <Var>{label}</Var>
                </T>
              </>
            }
          >
            <DownloadIcon />
          </SharedTooltipTrigger>
        </>
      )}
    </div>
  );
}

export function MessageFileCards({ attachments }: { attachments: readonly ChatAttachment[] }) {
  const ctx = use(TimelineRowCtx);
  const environmentId = ctx.threadRef?.environmentId ?? null;
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const files = new Map(attachments.map((attachment) => [attachment.id, attachment]));
  return (
    <div
      className="flex w-fit max-w-full flex-col gap-1 rounded-2xl bg-message text-message-foreground"
      data-matter-file-cards=""
    >
      {Array.from(files.values(), (attachment) => {
        const { id, name, mimeType, sizeBytes } = attachment;
        const isFile = isFileAttachment(attachment);
        return (
          <MessageFileCard
            key={id}
            file={isFile ? attachment : { type: "file", id, name, mimeType, sizeBytes }}
            inert={
              !canRead ||
              environmentId !== ctx.activeThreadEnvironmentId ||
              (!isFile && !isImageAttachment(attachment))
            }
          />
        );
      })}
    </div>
  );
}

// Past this many, a message shows one fewer and folds the rest behind a toggle.
const USER_FILE_CARDS_FOLD_AT = 4;

function UserFileCards({
  files,
  copyMarkdownFor,
  lastCardClassName,
}: {
  readonly files: ReadonlyArray<ChatFileAttachment>;
  readonly copyMarkdownFor: (file: ChatFileAttachment) => string | undefined;
  readonly lastCardClassName?: string | undefined;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const foldable = files.length > USER_FILE_CARDS_FOLD_AT;
  const shown = foldable && !expanded ? files.slice(0, USER_FILE_CARDS_FOLD_AT - 1) : files;
  const hiddenCount = files.length - shown.length;
  return (
    <>
      {shown.map((file, index) => (
        <MessageFileCard
          key={file.id}
          file={file}
          copyMarkdown={copyMarkdownFor(file)}
          className={index === shown.length - 1 && !foldable ? lastCardClassName : undefined}
        />
      ))}
      {foldable ? (
        <Button
          type="button"
          size="xs"
          variant="ghost-muted"
          aria-expanded={expanded}
          data-scroll-anchor-ignore
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded
            ? gt`Show less`
            : gt`${plural(
                { count: hiddenCount },
                {
                  one: part`Show ${{ count: hiddenCount }} more`,
                  other: part`Show ${{ count: hiddenCount }} more`,
                },
              )}`}
        </Button>
      ) : null}
    </>
  );
}

function UserVideoAttachment({
  file,
  standalone = false,
  lone = false,
  cornerClassName,
}: {
  readonly file: ChatFileAttachment;
  readonly standalone?: boolean;
  readonly lone?: boolean;
  readonly cornerClassName?: string | undefined;
}) {
  const ctx = use(TimelineRowCtx);
  const [natural, setNatural] = useState<{
    readonly width: number;
    readonly height: number;
  } | null>(() => (lone ? readVideoSize(file.id) : null));
  // Row updates rebuild attachment objects, so the asset follows only the
  // fields it reads.
  const { downloadable, id, mimeType, name } = file;
  const environmentId = ctx.activeThreadEnvironmentId;
  const asset =
    downloadable === false
      ? null
      : buildAttachmentVideoAsset(environmentId, { id, mimeType, name });
  const resource = asset?.resource ?? null;
  const assetUrl = useAssetUrlState(ctx.activeThreadEnvironmentId, resource);
  const refreshAssetUrl = useAssetUrlRefresh(ctx.activeThreadEnvironmentId, resource);
  const src = assetUrl._tag === "Success" ? assetUrl.url : (file.previewUrl ?? null);
  const frame = lone && natural ? loneVideoFrame(natural, LONE_VIDEO_LIMITS) : null;

  if (asset === null && src === null) {
    return (
      <div
        className={cn(
          "flex aspect-[4/3] w-full items-center justify-center bg-black px-2 py-3 text-center text-2xs text-white/70",
          lone && "w-80 max-w-full",
          standalone
            ? cn(MEDIA_EDGE_CLASS_NAME, "rounded-2xl", cornerClassName)
            : "rounded-lg border border-border/80",
        )}
      >
        {file.name}
      </div>
    );
  }

  const player = (
    <MediaVideoPlayer
      src={src}
      sourceFailed={
        file.previewUrl === undefined && resource !== null && assetUrl._tag === "Failure"
      }
      label={file.name}
      preload="visible"
      onOpen={() => {
        const preview = buildAttachmentVideoPreview(ctx.activeThreadEnvironmentId, file);
        if (preview) ctx.onImageExpand(preview);
      }}
      onNaturalDimensions={
        lone
          ? (dimensions) => {
              setNatural((current) =>
                current?.width === dimensions.width && current.height === dimensions.height
                  ? current
                  : dimensions,
              );
              writeVideoSize(file.id, dimensions);
            }
          : undefined
      }
      className={cn("block", frame ? "size-full" : "aspect-[4/3] w-full")}
      videoClassName={cn(
        "aspect-auto size-full",
        frame && "bg-transparent object-scale-down",
        !standalone && "rounded-lg border border-border/80",
      )}
      stateClassName={cn(
        "aspect-auto min-h-full bg-black text-white",
        !standalone && "rounded-lg border border-border/80",
      )}
      onRetry={asset ? refreshAssetUrl : undefined}
      actionsSource={asset ? { kind: "video", name: file.name, src, asset } : undefined}
    />
  );
  return standalone ? (
    <div
      className={cn(
        MEDIA_EDGE_CLASS_NAME,
        "overflow-hidden rounded-2xl",
        cornerClassName,
        lone && (frame ? "max-w-full" : "w-80 max-w-full"),
      )}
      style={
        frame
          ? {
              width: frame.width,
              aspectRatio: `${frame.width} / ${frame.height}`,
              minWidth: LONE_VIDEO_LIMITS.minSide,
              minHeight: LONE_VIDEO_LIMITS.minSide,
            }
          : undefined
      }
    >
      {player}
    </div>
  ) : (
    player
  );
}

export function UserMessageRow({ row }: { row: Extract<TimelineRow, { kind: "message" }> }) {
  const ctx = use(TimelineRowCtx);
  const item = row.projectedItem?.item;
  const modelSwitch = item?.type === "user_message" ? item.modelSwitch : undefined;
  const note = useModelSwitchNote(ctx.activeThreadEnvironmentId, modelSwitch);
  const specialRow =
    ctx.workflowOpening?.messageId === row.message.id ? (
      <MatterWorkflowOpening
        anchorKey={row.id}
        opening={ctx.workflowOpening}
        environmentId={ctx.activeThreadEnvironmentId}
        onOpenThread={(threadId, intent) =>
          ctx.onOpenThread(ThreadId.make(threadId), undefined, intent)
        }
      />
    ) : isThreadMoveMessage(row.message) ? (
      <ThreadMovedRow
        from={row.message.linkedSender ?? null}
        toEnvironmentId={ctx.activeThreadEnvironmentId}
        onOpenThread={ctx.onOpenThread}
      />
    ) : null;
  const matterRow = isMatterBotCardReceipt(row.message.id) ? (
    <MatterBotCardReceiptRow row={row} />
  ) : isMatterBotComputerNote(row.message) ? (
    <MatterBotComputerReceipt row={row} />
  ) : isMatterRoomDelivery(row.message.text) ? (
    <MatterRoomDeliveryRow row={row} />
  ) : isMatterChannelDelivery(row.message.text) ? (
    <MatterChannelDeliveryRow row={row} />
  ) : approvedPlanMarkdown(row.message.text) !== null ? (
    <MatterPlanApprovedRow row={row} />
  ) : null;
  return (
    <>
      {item?.type === "user_message" && item.freshContext ? <FreshSessionRow /> : null}
      {specialRow ? (
        <>
          {specialRow}
          {note ? <div className="flex justify-end pe-1 pt-1">{note}</div> : null}
        </>
      ) : resolveUserMessagePresentation(row.message).attribution === "automation" ? (
        <AutomationMessageRow row={row} note={note} />
      ) : matterRow ? (
        <>
          {matterRow}
          {note ? <div className="flex justify-end pe-1 pt-1">{note}</div> : null}
        </>
      ) : (
        <UserTimelineRow row={row} note={note} />
      )}
      <MatterPhoneResultLink
        environmentId={ctx.activeThreadEnvironmentId}
        messageId={row.message.id}
      />
    </>
  );
}

/**
 * Where a thread that moved from another machine picks up; what is above it happened there.
 * Drawn as a context handoff is, with the two machines in place of the two models.
 */
function ThreadMovedRow(props: {
  readonly from: OrchestrationV2LinkedSender | null;
  readonly toEnvironmentId: EnvironmentId;
  readonly onOpenThread: (threadId: ThreadId, environmentId?: EnvironmentId) => void;
}) {
  const gt = useGT();
  const canOpen = use(SideThreadsOpenContext);
  const { from } = props;
  const fromEnvironmentId = from?.environmentId ?? null;
  const onGuestPage = use(OwnerMessageAuthorContext) !== undefined;
  const fromLabel = useEnvironmentLabel(fromEnvironmentId);
  const toLabel = useEnvironmentLabel(props.toEnvironmentId);
  const fromMachine = useEnvironmentMachine(fromEnvironmentId);
  const toMachine = useEnvironmentMachine(props.toEnvironmentId);
  const endpoint = (kind: EnvironmentMachineKind, label: string) => (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <EnvironmentMachineIcon kind={kind} className="size-3 shrink-0" />
      <span dir="auto" className="truncate font-medium">
        {label}
      </span>
    </span>
  );
  const showDestination =
    toLabel !== null && (fromLabel === null || props.toEnvironmentId !== fromEnvironmentId);
  return (
    <TimelineSystemDivider
      isRow
      icon={MonitorUpIcon}
      centerDetail
      // A read-only view has no environment of its own to name as the destination.
      label={
        onGuestPage
          ? gt`Chat moved`
          : fromLabel !== null && !showDestination
            ? gt`Thread moved from`
            : gt`Thread moved`
      }
      detail={
        <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
          {fromLabel !== null
            ? endpoint(fromMachine, fromLabel)
            : onGuestPage
              ? gt`from another computer`
              : gt`from another machine`}
          {showDestination ? (
            <>
              <ArrowRightIcon aria-hidden="true" className="size-3 shrink-0" />
              {endpoint(toMachine, toLabel)}
            </>
          ) : null}
        </span>
      }
      {...(from !== null && canOpen
        ? {
            actionLabel: gt`Open original thread`,
            onAction: () => props.onOpenThread(from.threadId, from.environmentId),
          }
        : {})}
    />
  );
}

/** Automation prompts are long, repeated runbooks; a folded bubble keeps them out of the way. */
function AutomationMessageRow({
  row,
  note,
}: {
  row: Extract<TimelineRow, { kind: "message" }>;
  note: ReactNode;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const revealRef = findRevealRef(() => setExpanded(true));
  const presentation = resolveUserMessagePresentation(row.message);
  const { text } = presentation;
  const header = useAutomationMessageHeader(
    ctx.activeThreadEnvironmentId,
    presentation,
    text,
    expanded,
  );

  const revertTurnCount = row.revertTurnCount;
  const promptLink = promptLinkFor(text);
  // Find reads the DOM, so a folded prompt stays mounted but hidden while find is open.
  const bodyMounted = expanded || ctx.findActive;

  return (
    <div className="group flex flex-col items-end gap-1" data-user-message-attribution="automation">
      <div
        className={cn(
          "min-w-0 max-w-[80%] rounded-2xl bg-message text-message-foreground [--code-block-backdrop:var(--message-surface)]",
          BUBBLE_CHIP_CLASS_NAME,
          expanded && "w-full",
        )}
        data-user-message-bubble=""
      >
        <MessageAuthorHeading>{header.label}</MessageAuthorHeading>
        <FoldedMessageHeader
          {...header}
          attachmentCount={row.message.attachments?.length ?? 0}
          expanded={expanded}
          onToggle={() => setExpanded((value) => !value)}
        />
        {bodyMounted ? (
          <div className={FOLDED_BODY_CLIP_CLASS_NAME}>
            {/* `beforematch` does not bubble, so the reveal listener sits on the hidden fold itself. */}
            <div
              ref={revealRef}
              hidden={!expanded}
              className={cn("px-3 pb-3", !ctx.findActive && "max-h-96 overflow-auto")}
              data-thread-find-text="true"
            >
              <UserMessageBody text={text} skills={ctx.skills} markdownCwd={ctx.markdownCwd} />
              {row.message.attachments?.length ? (
                <div className="mt-2">
                  <MessageFileCards attachments={row.message.attachments} />
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
      <UserMessageProjectedStatus row={row} />
      <MatterSteerReceipt row={row} />
      {note ? <div className="flex max-w-full justify-end pe-1">{note}</div> : null}
      {expanded ? (
        <div className={cn("flex w-full max-w-[80%] justify-end pe-1", ACTIONS_REVEAL_CLASS_NAME)}>
          <div className="flex shrink-0 items-center gap-2">
            {header.taskId ? (
              <Link
                to="/settings/scheduled-tasks"
                search={{ environmentId: ctx.activeThreadEnvironmentId, taskId: header.taskId }}
                className="rounded-sm text-xs text-muted-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring"
              >
                <T>Open automation</T>
              </Link>
            ) : null}
            <TimelineRowTimestamp
              createdAt={row.message.createdAt}
              timestampFormat={ctx.timestampFormat}
              alwaysVisible
            />
            <div className="flex items-center gap-0.5">
              {typeof revertTurnCount === "number" && (
                <RevertUserMessageButton turnCount={revertTurnCount} messageId={row.message.id} />
              )}
              <MessageCopyButton text={text} variant="ghost" />
              <MatterUserReplyButton
                messageId={row.message.id}
                itemId={row.projectedItem?.sourceItemId}
                rawText={text}
                threadRef={ctx.threadRef}
                onReply={ctx.onReplyToResponse}
              />
              {promptLink !== null && (
                <MessageCopyButton
                  text={promptLink}
                  label={gt`Copy prompt link`}
                  icon={LinkIcon}
                  variant="ghost"
                />
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function useAutomationMessageHeader(
  environmentId: EnvironmentId,
  presentation: ReturnType<typeof resolveUserMessagePresentation> | null,
  text: string,
  expanded: boolean,
) {
  const gt = useGT();
  const scheduledTaskId = presentation?.scheduledTaskId;
  const tasksQuery = useEnvironmentQuery(
    scheduledTaskId ? serverEnvironment.scheduledTasksLive({ environmentId, input: {} }) : null,
  );
  const task = tasksQuery.data?.tasks.find((candidate) => candidate.id === scheduledTaskId);
  return {
    icon: CalendarClockIcon,
    label: presentation?.watchRetry ? gt`Automation retry` : gt`Automation`,
    fitLabel: true,
    taskId: task?.id,
    summary: task?.title ?? (expanded ? null : (text.trim().split(/\r?\n/, 1)[0] ?? "")),
  };
}

export function FoldedMessageHeader(props: {
  icon: LucideIcon;
  label: string;
  /** A generic label (not a thread title) never truncates, whatever its length in the UI language. */
  fitLabel?: boolean;
  attachmentCount?: number;
  summary: string | null;
  expanded: boolean;
  onToggle: () => void;
  /** Opens what `label` names, which then is a link beside the toggle instead of part of it. */
  onOpenLabel?: (() => void) | undefined;
}) {
  const gt = useGT();
  const Icon = props.icon;
  const icon = <Icon aria-hidden className="size-4 shrink-0 stroke-2 text-muted-foreground" />;
  const labelClassName = cn(
    "text-muted-foreground",
    props.summary === null ? "min-w-0 flex-1 wrap-anywhere" : "shrink-0",
    props.fitLabel !== true && "max-w-1/2 truncate",
  );
  const labelDirection = props.fitLabel === true ? undefined : textDirection(props.label);
  const toggle = (
    <button
      type="button"
      aria-expanded={props.expanded}
      // A message of attachments alone has no summary, and its label is then a link beside this.
      aria-label={props.onOpenLabel && !props.summary ? props.label : undefined}
      data-scroll-anchor-ignore
      onClick={props.onToggle}
      className={cn(
        "flex min-w-0 items-center gap-1.5 rounded-2xl py-2 pr-3 text-left text-sm focus-visible:outline-2 focus-visible:outline-ring",
        // Beside a link, it still takes clicks anywhere else on the row.
        props.onOpenLabel ? "flex-1 before:absolute before:inset-0" : "w-full pl-3",
      )}
    >
      {props.onOpenLabel ? null : (
        <>
          {icon}
          <span className={labelClassName} dir={labelDirection}>
            {props.label}
          </span>
        </>
      )}
      {/* Mentioned macOS paths can be NFD; compose them like the chips in the body. */}
      {props.summary !== null ? (
        <span className="min-w-0 flex-1 truncate" dir={textDirection(props.summary)}>
          {props.summary.normalize("NFC")}
        </span>
      ) : null}
      {props.attachmentCount ? (
        <span className="flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground tabular-nums">
          <PaperclipIcon aria-hidden className="size-3.5" />
          <span className="sr-only">
            <T>Attachments</T>{" "}
          </span>
          {props.attachmentCount}
        </span>
      ) : null}
      <ChevronDownIcon
        aria-hidden
        className={cn(
          "size-3.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none",
          props.expanded && "rotate-180",
        )}
      />
    </button>
  );
  if (!props.onOpenLabel) return toggle;
  return (
    <div className="relative flex w-full min-w-0 items-center gap-1.5 pl-3 text-sm">
      {icon}
      <SharedTooltipTrigger
        render={
          <button
            type="button"
            onClick={props.onOpenLabel}
            className={cn(
              labelClassName,
              "relative z-1 cursor-pointer rounded-sm underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring",
            )}
            dir={labelDirection}
          />
        }
        label={gt`Open thread ${{ title: props.label }}`}
      >
        {props.label}
      </SharedTooltipTrigger>
      {toggle}
    </div>
  );
}

function UserMessageProjectedStatus({ row }: { row: Extract<TimelineRow, { kind: "message" }> }) {
  const gt = useGT();
  const status = row.message.unsent ? "failed" : row.projectedItem?.item.status;
  if (
    status === undefined ||
    status === "completed" ||
    status === "pending" ||
    status === "waiting" ||
    (status === "cancelled" && isSteerNotDelivered(row))
  )
    return null;
  return (
    <div className="me-1 flex items-center gap-1.5">
      <span
        className="rounded-full border border-destructive/25 bg-destructive/8 px-1.5 py-0.5 text-3xs font-medium text-destructive"
        data-matter-status={status}
      >
        {status === "failed"
          ? gt`Not sent`
          : status === "cancelled"
            ? gt({ context: "steer status" })`Cancelled`
            : status}
      </span>
    </div>
  );
}

function UserTimelineRow({
  row,
  note,
}: {
  row: Extract<TimelineRow, { kind: "message" }>;
  note: ReactNode;
}) {
  const ctx = use(TimelineRowCtx);
  const botChat = use(MatterBotChatPresentationCtx) !== null;
  const gt = useGT();
  const m = useMessages();
  const { onImageExpand, onFileOpen } = ctx;
  const coarsePointer = useMediaQuery({ pointer: "coarse" });
  const sender = messageSenderReference(row.message);
  const senderRef =
    sender === null ? null : threadReferenceRef(sender, ctx.activeThreadEnvironmentId);
  const resources = selectMessageImageResources(row.message.attachments);
  const previewUrls = useAssetUrls(ctx.activeThreadEnvironmentId, resources);
  const [projectPreviews] = useState(createMessageAttachmentPreviewProjector);
  const previewUrlsById = new Map(
    resources.flatMap((resource, index) => {
      const url = previewUrls[index];
      return url ? [[resource.attachmentId, url] as const] : [];
    }),
  );
  const messageWithPreviews = projectPreviews(row.message, (attachment) =>
    previewUrlsById.get(attachment.id),
  );
  const userImages = (messageWithPreviews.attachments ?? []).filter(isImageAttachment);
  const userFiles = (row.message.attachments ?? []).filter(isFileAttachment);
  const userVideos = userFiles.filter(isVideoAttachment);
  const userAudio = userFiles.filter(
    (file) =>
      voiceMessageDuration(file) !== null ||
      (file.downloadable !== false && filePreviewKind(file) === "audio"),
  );
  const otherUserFiles = userFiles.filter(
    (file) => !isVideoAttachment(file) && !userAudio.includes(file),
  );
  const unknownAttachments = (row.message.attachments ?? []).filter(
    (attachment) => !isImageAttachment(attachment) && !isFileAttachment(attachment),
  );
  const userMessage = resolveUserMessagePresentation(row.message);
  const ownerAuthor =
    use(OwnerMessageAuthorContext) ?? gt({ context: "author of the user's own message" })`You`;
  const author = userMessage.attribution === "t3code" ? "T3 Code" : ownerAuthor;
  // Messages from other agents fold to one line so the user's own messages stay easy to find.
  const folded = userMessage.attribution === "agent";
  const [expanded, setExpanded] = useState(false);
  const revealFoldRef = findRevealRef(() => setExpanded(true));
  const canOpenThreads = use(SideThreadsOpenContext);
  const shownTitle = useThreadTitle(
    folded && canOpenThreads ? senderRef : null,
    ctx.activeThreadEnvironmentId,
  );
  const senderTitle = userMessage.assignmentFrom ?? (shownTitle || sender?.title?.trim());
  const senderLabel =
    senderTitle || gt({ context: "sender of a message from another agent" })`Agent`;
  const resolvedContext = resolveUserMessageContext({ ...row.message, text: userMessage.text });
  const leadingReply = !folded
    ? extractLeadingReplyReference(resolvedContext.text, resolvedContext.recordsById)
    : null;
  const bubbleText = leadingReply ? leadingReply.bodyText : resolvedContext.text;
  const body = splitUserMessageFileQuotes(bubbleText, resolvedContext.records);
  const annotationImages = new Map(
    resolvedContext.records.flatMap((candidate) => {
      const record = asKnownContextRecord(candidate);
      if (record?.kind !== "preview-annotation") return [];
      const image = resolvePreviewAnnotationImage({
        record,
        recordsById: resolvedContext.recordsById,
        userImages,
        legacy: row.message.context === undefined,
      });
      return image ? [[record.contextId, image] as const] : [];
    }),
  );
  const annotationScreenshotIds = new Set(
    Array.from(annotationImages.values(), (image) => image.id),
  );
  const isAnnotationScreenshot = (image: { readonly id: string }) =>
    annotationScreenshotIds.has(image.id);
  const revertTurnCount = row.revertTurnCount;
  const attachmentReferences = collectComposerContextReferences(resolvedContext.text).flatMap(
    (occurrence) => {
      const record = asKnownContextRecord(resolvedContext.recordsById.get(occurrence.contextId));
      return record?.kind === "file" || record?.kind === "image"
        ? [
            {
              attachmentId: record.attachmentId,
              contextId: occurrence.contextId,
              source: occurrence.source,
            },
          ]
        : [];
    },
  );
  const chippedAttachmentIds = new Set(
    attachmentReferences.map((reference) => reference.attachmentId),
  );
  const regularImages = userImages.filter((image) => !isAnnotationScreenshot(image));
  const unchippedFiles = otherUserFiles.filter((file) => !chippedAttachmentIds.has(file.id));
  // Images or videos sent without words show as media, not as a bubble around them.
  const mediaOnly =
    !folded &&
    userMessage.attribution !== "guest" &&
    resolvedContext.text.trim() === "" &&
    userAudio.length === 0 &&
    unchippedFiles.length === 0 &&
    unknownAttachments.length === 0 &&
    regularImages.length + userVideos.length > 0;
  // Media sent with words sits above the bubble as its own shape, like a chat app.
  const mediaAboveText =
    !folded &&
    userMessage.attribution !== "guest" &&
    !mediaOnly &&
    regularImages.length + userVideos.length > 0;
  const standaloneMedia = mediaOnly || mediaAboveText;
  // A lone image or video keeps its own shape; a 4:3 frame letterboxes or crops wide clips.
  const loneImage = standaloneMedia && userVideos.length === 0 && regularImages.length === 1;
  const loneVideo = standaloneMedia && regularImages.length === 0 && userVideos.length === 1;
  // Several images share one rounded shape, split by hairlines.
  const collage =
    standaloneMedia &&
    userVideos.length === 0 &&
    regularImages.length > 1 &&
    regularImages.every((image) => image.source?.kind !== "snap-shot");
  // Corners that touch the bubble or a neighbouring message tighten, like the bubble's.
  const mediaCornerClassName = cn(
    row.groupedWithPrevious && "rounded-tr-md",
    (mediaAboveText || row.groupedWithNext) && "rounded-br-md",
  );
  // Files sent without words show as cards, not as a bubble around a name chip.
  const fileCardsOnly =
    !folded &&
    userMessage.attribution !== "guest" &&
    otherUserFiles.length > 0 &&
    regularImages.length + userVideos.length + userAudio.length + unknownAttachments.length === 0 &&
    replaceComposerContextReferences(resolvedContext.text, (reference) =>
      attachmentReferences.some(
        (attached) =>
          attached.contextId === reference.contextId &&
          otherUserFiles.some((file) => file.id === attached.attachmentId),
      )
        ? ""
        : reference.label,
    ).trim() === "";
  const audioOnly =
    !folded &&
    userMessage.attribution !== "guest" &&
    userAudio.length > 0 &&
    regularImages.length + userVideos.length + otherUserFiles.length + unknownAttachments.length ===
      0 &&
    replaceComposerContextReferences(resolvedContext.text, (reference) =>
      attachmentReferences.some(
        (attached) =>
          attached.contextId === reference.contextId &&
          userAudio.some((file) => file.id === attached.attachmentId),
      )
        ? ""
        : reference.label,
    ).trim() === "";
  // Files sent with words sit above the bubble as cards, as media does; the words keep their names.
  const filesAboveText =
    !folded &&
    userMessage.attribution !== "guest" &&
    !fileCardsOnly &&
    !audioOnly &&
    otherUserFiles.length > 0;
  const fileCopyMarkdown = (file: ChatFileAttachment) =>
    attachmentReferences.find((reference) => reference.attachmentId === file.id)?.source;
  const plainText = replaceComposerContextReferences(
    resolvedContext.text,
    (reference) => reference.label,
  );
  const promptLink = promptLinkFor(plainText);
  const foldSummary = folded
    ? composerFileLinksToPlainText(
        plainText
          .split(/\r?\n/)
          .find((line) => line.trim().length > 0)
          ?.trim() ?? "",
      ).trim()
    : "";
  const mediaCopyRecords = mediaOnly
    ? resolvedContext.records.flatMap((record) => {
        const known = asKnownContextRecord(record);
        return (known?.kind === "image" || known?.kind === "file") &&
          (regularImages.some((image) => image.id === known.attachmentId) ||
            userVideos.some((file) => file.id === known.attachmentId))
          ? [known]
          : [];
      })
    : [];
  const copyRecords = mediaOnly ? mediaCopyRecords : resolvedContext.records;
  const contextClipboardFragment =
    copyRecords.length === 0
      ? null
      : encodeComposerContextFragment({
          version: 1,
          source: {
            environmentId: ctx.activeThreadEnvironmentId,
            ...(ctx.threadRef ? { threadId: ctx.threadRef.threadId } : {}),
            messageId: row.message.id,
          },
          records: copyRecords,
        });
  const copyText =
    resolvedContext.text || mediaCopyRecords.map(formatComposerContextReference).join("\n");
  const copySnapshot = async (id: string) => {
    const image = userImages.find((candidate) => candidate.id === id);
    const record = resolvedContext.records
      .map(asKnownContextRecord)
      .find((candidate) => candidate?.kind === "image" && candidate.attachmentId === id);
    if (!image?.previewUrl || record?.kind !== "image")
      throw new Error(gt`Snapshot is no longer available.`);
    const fragment = encodeComposerContextFragment({
      version: 1,
      source: { environmentId: ctx.activeThreadEnvironmentId, messageId: row.message.id },
      records: [{ ...record, ...(image.source ? { source: image.source } : {}) }],
    });
    if (!fragment) throw new Error(gt`The snapshot is too large to copy.`);
    await copySnapshotToClipboard(
      image.previewUrl,
      formatComposerContextReference(record),
      fragment,
    );
  };
  const onBodyCopyCapture = (event: React.ClipboardEvent<HTMLDivElement>) => {
    if (resolvedContext.records.length === 0 || !event.clipboardData) return;
    const ownerDocument = event.currentTarget.ownerDocument;
    const selection = ownerDocument.getSelection();
    if (!selection || selection.isCollapsed) return;
    const copiedMarkdown: string[] = [];
    for (let index = 0; index < selection.rangeCount; index += 1) {
      const container = ownerDocument.createElement("div");
      container.appendChild(selection.getRangeAt(index).cloneContents());
      // Diagram source is copied text, not authority to export context records.
      for (const element of container.querySelectorAll(
        "[data-markdown-copy]:not([data-markdown-mermaid])",
      )) {
        copiedMarkdown.push(element.getAttribute("data-markdown-copy") ?? "");
      }
    }
    const fragment = selectedMessageContextFragment({
      markdown: copiedMarkdown.join("\n"),
      records: resolvedContext.records,
      environmentId: ctx.activeThreadEnvironmentId,
      ...(ctx.threadRef ? { threadId: ctx.threadRef.threadId } : {}),
      messageId: row.message.id,
    });
    if (!fragment) return;
    // Claim the copy: without preventDefault the browser default overwrites the
    // custom MIME type. The default content must then be written back explicitly.
    const payload = chatMarkdownClipboardPayload(selection);
    event.preventDefault();
    event.clipboardData.setData("text/plain", payload?.text ?? selection.toString());
    if (payload) {
      event.clipboardData.setData(
        "text/html",
        encodeComposerContextClipboardHtml(payload.text, fragment, payload.html),
      );
    }
    event.clipboardData.setData(COMPOSER_CONTEXT_CLIPBOARD_MIME, fragment);
  };
  const renderContextReference = (reference: ChatMarkdownContextReference) => {
    const record = asKnownContextRecord(resolvedContext.recordsById.get(reference.contextId));
    if (record?.kind === "file" && userAudio.some((file) => file.id === record.attachmentId))
      return null;
    const annotationImage =
      record?.kind === "preview-annotation"
        ? (annotationImages.get(record.contextId) ?? null)
        : null;
    const attachment =
      record?.kind === "image"
        ? (userImages.find((image) => image.id === record.attachmentId) ?? null)
        : record?.kind === "file"
          ? // A file record can bind a generic-MIME photo that userFiles leaves to the image grid.
            ((row.message.attachments ?? []).find(
              (candidate): candidate is ChatFileAttachment =>
                candidate.type === "file" && candidate.id === record.attachmentId,
            ) ?? null)
          : null;
    return (
      <span data-thread-find-ignore>
        <UserMessageContextReferenceChip
          reference={reference}
          record={record}
          annotationImage={annotationImage}
          attachment={attachment}
          onExpandImage={(image) => {
            const preview = buildExpandedImagePreview(userImages, image.id, copySnapshot);
            if (preview) onImageExpand(preview);
          }}
          onOpenFile={onFileOpen}
          onExpandVideo={(file) => {
            const preview = buildAttachmentVideoPreview(ctx.activeThreadEnvironmentId, file);
            if (preview) onImageExpand(preview);
          }}
        />
      </span>
    );
  };

  const mediaBlock =
    regularImages.length > 0 || userVideos.length > 0 ? (
      <div
        className={cn(
          "grid",
          !standaloneMedia
            ? "mb-2 max-w-[210px] grid-cols-2 gap-2"
            : loneImage
              ? "max-w-full"
              : loneVideo
                ? "block min-w-0 max-w-full"
                : collage
                  ? cn(
                      MEDIA_EDGE_CLASS_NAME,
                      "w-80 max-w-full gap-px overflow-hidden rounded-2xl bg-black/9 dark:bg-white/12",
                      mediaCornerClassName,
                      regularImages.length === 2
                        ? "auto-rows-[12rem] grid-cols-2"
                        : regularImages.length === 3
                          ? "auto-rows-[calc(6rem-0.5px)] grid-cols-[3fr_2fr]"
                          : "auto-rows-[6rem] grid-cols-2",
                    )
                  : "w-80 max-w-full grid-cols-2 gap-2",
        )}
      >
        {regularImages.map((image, index) => (
          <div
            key={image.id}
            data-matter-user-media=""
            className={cn(
              "bg-background/70",
              image.source?.kind === "snap-shot" && image.previewUrl
                ? cn(
                    "col-span-2",
                    standaloneMedia
                      ? cn(
                          MEDIA_EDGE_CLASS_NAME,
                          "min-h-16 justify-self-end overflow-hidden rounded-2xl",
                          loneImage && mediaCornerClassName,
                        )
                      : SNAP_SHOT_ATTACHMENT_FRAME_CLASS,
                  )
                : loneImage
                  ? cn(MEDIA_EDGE_CLASS_NAME, "overflow-hidden rounded-2xl", mediaCornerClassName)
                  : collage
                    ? cn(
                        "overflow-hidden bg-background",
                        regularImages.length === 3 && index === 0 && "row-span-2",
                        regularImages.length > 3 &&
                          regularImages.length % 2 === 1 &&
                          index === regularImages.length - 1 &&
                          "col-span-2",
                      )
                    : standaloneMedia
                      ? cn(MEDIA_EDGE_CLASS_NAME, "aspect-[4/3] overflow-hidden rounded-2xl")
                      : "aspect-[4/3] overflow-hidden rounded-lg border border-border/80",
            )}
          >
            {image.previewUrl ? (
              <button
                type="button"
                className="block h-full w-full cursor-zoom-in"
                aria-label={gt`Preview ${{ label: image.name }}`}
                onClick={() => {
                  const preview = buildExpandedImagePreview(regularImages, image.id, copySnapshot);
                  if (!preview) return;
                  ctx.onImageExpand(preview);
                }}
              >
                {/* Isolate the thumbnail raster from nearby activity repaints in Chromium. */}
                {loneImage && image.source?.kind !== "snap-shot" ? (
                  <LoneMessageImage
                    name={image.name}
                    mimeType={image.mimeType}
                    src={image.previewUrl}
                  />
                ) : (
                  <AttachmentImage
                    name={image.name}
                    mimeType={image.mimeType}
                    src={image.previewUrl}
                    alt={image.name}
                    decoding="async"
                    loading="lazy"
                    className={cn(
                      "block transform-gpu",
                      standaloneMedia && image.source?.kind === "snap-shot"
                        ? "h-auto max-h-48 w-auto min-w-24 max-w-full object-contain"
                        : "size-full object-cover",
                    )}
                  />
                )}
              </button>
            ) : (
              <div
                className={cn(
                  "flex min-h-[72px] items-center justify-center px-2 py-3 text-center text-2xs text-muted-foreground/70",
                  loneImage && "h-48 w-64 max-w-full",
                  collage && "h-full",
                )}
              >
                {image.name}
              </div>
            )}
            {image.previewUrl && image.source?.kind === "snap-shot" ? (
              <SnapShotAttachmentDetails
                source={image.source}
                onCopySnapshot={() => copySnapshot(image.id)}
              />
            ) : null}
          </div>
        ))}
        {userVideos.map((file) => (
          <UserVideoAttachment
            // The sent copy gets a new id; a lone video keeps its measured frame through that swap.
            key={loneVideo ? "lone" : file.id}
            file={file}
            standalone={standaloneMedia}
            lone={loneVideo}
            cornerClassName={loneVideo ? mediaCornerClassName : undefined}
          />
        ))}
      </div>
    ) : null;

  // Touch shows actions all the time, and narrow lanes have no room beside the
  // bubble, so both keep the actions on their own line.
  const floatActions =
    (row.groupedWithNext === true || (botChat && (!folded || expanded))) && !coarsePointer;
  const messageActions = (
    <div
      className={cn(
        "flex items-center justify-end gap-x-2 gap-y-0.5",
        floatActions ? "flex-wrap" : "shrink-0",
      )}
      data-matter-message-actions=""
    >
      <SharedTooltipTrigger
        render={
          <p className="text-muted-foreground text-xs tabular-nums" data-matter-message-time="" />
        }
        label={formatChatTimestampTooltip(row.message.createdAt, ctx.timestampFormat, m)}
      >
        {formatDayAwareTimestamp(
          row.message.createdAt,
          ctx.timestampFormat,
          undefined,
          undefined,
          m,
        )}
      </SharedTooltipTrigger>
      <div
        className={cn("flex items-center gap-0.5", floatActions && "flex-wrap justify-end")}
        data-matter-message-buttons=""
      >
        {typeof revertTurnCount === "number" && (
          <RevertUserMessageButton turnCount={revertTurnCount} messageId={row.message.id} />
        )}
        {copyText && (
          <MessageCopyButton
            text={contextClipboardFragment ? copyText : plainText}
            {...(contextClipboardFragment
              ? {
                  extraFlavors: {
                    [COMPOSER_CONTEXT_CLIPBOARD_MIME]: contextClipboardFragment,
                  },
                }
              : {})}
            variant="ghost"
          />
        )}
        <DirectReaction picker item={row.projectedItem} messageId={row.message.id} />
        <MatterUserReplyButton
          messageId={row.message.id}
          itemId={row.projectedItem?.sourceItemId}
          rawText={bubbleText}
          threadRef={ctx.threadRef}
          onReply={ctx.onReplyToResponse}
        />
        {promptLink !== null && (
          <MessageCopyButton
            text={promptLink}
            label={gt`Copy prompt link`}
            icon={LinkIcon}
            variant="ghost"
          />
        )}
      </div>
    </div>
  );
  const steerReceipt =
    !botChat && row.steer != null ? <MatterSteerReceipt row={row} inline /> : null;
  const hasInlineFooterMeta = steerReceipt !== null || note !== null;
  const footerActions =
    !folded || expanded ? (
      <div
        className={cn(
          "flex justify-end",
          hasInlineFooterMeta ? "max-w-full shrink-0" : "w-full max-w-[80%] pe-1",
          floatActions && "@min-[37rem]:hidden",
          ACTIONS_REVEAL_CLASS_NAME,
        )}
        data-matter-actions-below=""
        data-matter-actions-float={floatActions ? "" : undefined}
      >
        {messageActions}
      </div>
    ) : null;
  return (
    <div
      className="group @container flex flex-col items-end gap-1"
      data-matter-user-row=""
      data-user-message-attribution={folded ? "agent" : undefined}
    >
      {userMessage.attribution === "t3code" ? (
        <p
          className="me-1 text-2xs text-muted-foreground/70"
          data-user-message-attribution="t3code"
        >
          <T>Sent by T3 Code</T>
        </p>
      ) : null}
      {/* The row's heading already names the guest for screen readers. */}
      {userMessage.guestName !== undefined ? (
        <div aria-hidden>
          <GuestMessageName name={userMessage.guestName} />
        </div>
      ) : null}
      {leadingReply ? (
        <MatterSentReplyHeader record={leadingReply.record} currentThreadRef={ctx.threadRef} />
      ) : null}
      {mediaAboveText ? (
        <div className="flex max-w-[80%] justify-end">
          {/* The heading leads the media so screen readers reach it before the images. */}
          <MessageAuthorHeading>{author}</MessageAuthorHeading>
          {mediaBlock}
        </div>
      ) : null}
      {filesAboveText ? (
        <div
          className="flex max-w-[80%] flex-col items-end gap-1"
          onCopyCapture={onBodyCopyCapture}
        >
          {mediaAboveText ? null : <MessageAuthorHeading>{author}</MessageAuthorHeading>}
          <UserFileCards
            files={otherUserFiles}
            copyMarkdownFor={fileCopyMarkdown}
            lastCardClassName="rounded-br-md"
          />
        </div>
      ) : null}
      <div
        className={cn(
          "relative min-w-0 max-w-[80%] rounded-2xl text-message-foreground",
          (mediaAboveText || filesAboveText || row.groupedWithPrevious) && "rounded-tr-md",
          row.groupedWithNext && "rounded-br-md",
          BUBBLE_CHIP_CLASS_NAME,
          userMessage.attribution === "guest"
            ? guestBubbleClassName(false)
            : !mediaOnly &&
                !fileCardsOnly &&
                !audioOnly &&
                "bg-message [--code-block-backdrop:var(--message-surface)]",
          !folded && !mediaOnly && !fileCardsOnly && !audioOnly && "p-3",
          folded && expanded && "w-full",
        )}
        data-user-message-bubble=""
      >
        {/* Outside the fold so a collapsed message still has a heading to navigate to. */}
        {mediaAboveText || filesAboveText ? null : (
          <MessageAuthorHeading>
            {folded
              ? senderLabel
              : userMessage.guestName === undefined
                ? author
                : gt`${{ name: userMessage.guestName }} (guest)`}
          </MessageAuthorHeading>
        )}
        {folded ? (
          <FoldedMessageHeader
            icon={MessagesSquareIcon}
            label={senderLabel}
            fitLabel={!senderTitle}
            summary={foldSummary}
            expanded={expanded}
            onToggle={() => setExpanded((value) => !value)}
            onOpenLabel={
              senderRef !== null && canOpenThreads
                ? () => ctx.onOpenThread(senderRef.threadId, senderRef.environmentId)
                : undefined
            }
          />
        ) : null}
        {/* Find reads the DOM, so a folded message stays mounted but hidden while find is open. */}
        {!folded || expanded || ctx.findActive ? (
          <div className={cn(folded && FOLDED_BODY_CLIP_CLASS_NAME)}>
            <div
              ref={folded ? revealFoldRef : undefined}
              hidden={folded && !expanded}
              dir={markdownProseDirection(bubbleText)}
              className={cn(
                folded && "px-3 pb-3",
                folded && !ctx.findActive && "max-h-96 overflow-auto",
              )}
            >
              {!mediaAboveText && mediaBlock}
              {userAudio.length > 0 ? (
                <div className={cn("flex max-w-full flex-col gap-1", !audioOnly && "mb-2")}>
                  {userAudio.map((file) => (
                    <InlineAudioPreview
                      key={file.id}
                      name={file.name}
                      voiceDuration={voiceMessageDuration(file)}
                      variant={audioOnly ? "bubble" : "chip"}
                      environmentId={ctx.activeThreadEnvironmentId}
                      resource={
                        file.downloadable === false
                          ? undefined
                          : {
                              _tag: "attachment",
                              attachmentId: file.id,
                              fileName: file.name,
                              mimeType: file.mimeType,
                              disposition: "inline",
                            }
                      }
                      onOpen={file.downloadable === false ? undefined : () => ctx.onFileOpen(file)}
                    />
                  ))}
                </div>
              ) : null}
              {fileCardsOnly ? (
                <div
                  className="flex flex-col items-end gap-1"
                  onCopyCapture={onBodyCopyCapture}
                  data-matter-file-cards=""
                >
                  <UserFileCards files={otherUserFiles} copyMarkdownFor={fileCopyMarkdown} />
                </div>
              ) : null}
              {!fileCardsOnly &&
              ((!filesAboveText && unchippedFiles.length > 0) || unknownAttachments.length > 0) ? (
                <div className="mb-2 flex flex-col gap-1" data-matter-file-list="">
                  {(filesAboveText ? [] : unchippedFiles).map((file) => {
                    const pastedText = file.source?._tag === "pasted-text";
                    const label = userMessageFileLabel(file, m);
                    const fileIdentity = (
                      <>
                        <PierreEntryIcon
                          pathValue={file.name}
                          kind="file"
                          theme={ctx.resolvedTheme}
                        />
                        <span className="min-w-0 flex-1" data-matter-file-name="">
                          <span className="block truncate" dir={textDirection(label)}>
                            {label}
                          </span>
                          {file.downloadable === false || pastedText ? (
                            <span
                              className="block text-xs text-muted-foreground tabular-nums"
                              data-matter-file-meta=""
                            >
                              {file.downloadable === false ? (
                                <T>Sending…</T>
                              ) : (
                                formatBytes(file.sizeBytes)
                              )}
                            </span>
                          ) : null}
                        </span>
                      </>
                    );
                    if (file.downloadable !== false) {
                      return (
                        <div
                          key={file.id}
                          className="flex min-w-0 items-center gap-1"
                          data-matter-file-row=""
                        >
                          <button
                            type="button"
                            aria-label={gt`Preview ${{ label }}`}
                            onClick={() => ctx.onFileOpen(file)}
                            data-matter-file-open=""
                            className="focus-visible:ring-ring/70 flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md py-1 text-left text-sm hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:outline-none"
                          >
                            {fileIdentity}
                            <EyeIcon className="size-4 shrink-0" data-matter-file-eye="" />
                          </button>
                          <SharedTooltipTrigger
                            render={
                              <Button
                                size="icon-xs"
                                variant="ghost-muted"
                                aria-label={gt`Download ${{ label }}`}
                                onClick={() => ctx.onFileDownload(file)}
                              />
                            }
                            label={
                              <>
                                <T>
                                  Download <Var>{label}</Var>
                                </T>
                              </>
                            }
                          >
                            <DownloadIcon />
                          </SharedTooltipTrigger>
                        </div>
                      );
                    }

                    return (
                      <div
                        key={file.id}
                        className="flex min-w-0 items-center gap-2 py-1 text-sm"
                        data-matter-file-row=""
                      >
                        {fileIdentity}
                      </div>
                    );
                  })}
                  {unknownAttachments.map((attachment) => (
                    <div
                      key={attachment.id}
                      className="flex min-w-0 items-center gap-2 py-1 text-sm"
                      data-matter-file-row=""
                    >
                      <PierreEntryIcon
                        pathValue={attachment.name}
                        kind="file"
                        theme={ctx.resolvedTheme}
                      />
                      <span
                        className="min-w-0 flex-1 truncate"
                        dir={textDirection(attachment.name)}
                        data-matter-file-name=""
                      >
                        {attachment.name}
                      </span>
                    </div>
                  ))}
                </div>
              ) : null}
              {fileCardsOnly || audioOnly ? null : (
                <div onCopyCapture={onBodyCopyCapture}>
                  <CollapsibleUserMessageBody
                    text={body.text}
                    quotes={body.quotes}
                    renderContextReference={renderContextReference}
                    skills={ctx.skills}
                    markdownCwd={ctx.markdownCwd}
                    collapsible={!folded}
                  />
                </div>
              )}
            </div>
          </div>
        ) : null}
        {floatActions ? (
          <div
            className={cn(
              "absolute end-full top-1/2 me-2 hidden w-max max-w-[calc(20cqw-0.5rem)] -translate-y-1/2 @min-[37rem]:flex",
              ACTIONS_REVEAL_CLASS_NAME,
            )}
            data-matter-actions-overlay=""
          >
            {messageActions}
          </div>
        ) : null}
      </div>
      <DirectReaction item={row.projectedItem} messageId={row.message.id} />
      <UserMessageProjectedStatus row={row} />
      {hasInlineFooterMeta ? (
        <div
          className={cn(
            "flex w-full min-w-0 flex-wrap-reverse items-center justify-end gap-x-2 gap-y-0.5 pe-1",
            steerReceipt === null && "max-w-[80%]",
          )}
          data-matter-user-footer=""
          data-has-steer={steerReceipt !== null ? "" : undefined}
          data-grouped-next={row.groupedWithNext ? "" : undefined}
        >
          {footerActions}
          {steerReceipt}
          {note}
        </div>
      ) : (
        footerActions
      )}
    </div>
  );
}

// An open tooltip sets aria-describedby on its trigger; hovering its portaled popup ends group-hover.
const ACTIONS_REVEAL_CLASS_NAME =
  "items-center text-xs tabular-nums opacity-0 transition-opacity duration-200 pointer-coarse:opacity-100 focus-within:opacity-100 group-hover:opacity-100 has-[[aria-describedby]]:opacity-100";

function RevertUserMessageButton({
  turnCount,
  messageId,
}: {
  turnCount: number;
  messageId: MessageId;
}) {
  const ctx = use(TimelineRowCtx);
  const activity = use(TimelineRowActivityCtx);
  const gt = useGT();
  const label = useIsClaudeCloudThread(ctx.threadRef)
    ? gt`Edit from here in a new chat`
    : gt`Edit from here`;

  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="xs"
          variant="ghost"
          disabled={activity.isRevertingCheckpoint || activity.isWorking}
          onClick={() => ctx.onRevertToTurnCount(turnCount, messageId)}
          aria-label={label}
        />
      }
      label={label}
    >
      <PencilIcon className="size-3" />
    </SharedTooltipTrigger>
  );
}

const COLLAPSED_USER_MESSAGE_FADE_HEIGHT_REM = 1.75;

const COLLAPSED_USER_MESSAGE_FADE_MASK = `linear-gradient(to bottom, black calc(100% - ${COLLAPSED_USER_MESSAGE_FADE_HEIGHT_REM}rem), transparent)`;

const CollapsibleUserMessageBody = memo(function CollapsibleUserMessageBody(props: {
  text: string;
  quotes: ReturnType<typeof splitUserMessageFileQuotes>["quotes"];
  renderContextReference: (reference: ChatMarkdownContextReference) => ReactNode;
  skills: ReadonlyArray<ProviderMentionSkill>;
  markdownCwd: string | undefined;
  collapsible?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const revealForFind = () => setExpanded(true);
  const revealRef = findRevealRef(revealForFind);
  const hasVisibleBody = props.text.trim().length > 0 || props.quotes.length > 0;
  const { ref: contentRef, tallEnough: canCollapse } = useTallEnoughToFold(
    props.collapsible !== false && hasVisibleBody,
    props.text,
  );
  const isCollapsed = canCollapse && !expanded;
  const showCollapseControl = canCollapse;

  return (
    <div>
      {hasVisibleBody ? (
        <div
          ref={revealRef}
          className={cn("relative", isCollapsed && "max-h-44 overflow-hidden")}
          data-user-message-body="true"
          data-thread-find-text="true"
          data-thread-find-fold={isCollapsed ? "" : undefined}
          data-user-message-collapsed={isCollapsed ? "true" : "false"}
          data-user-message-collapsible={canCollapse ? "true" : "false"}
          data-user-message-fade={isCollapsed ? "true" : "false"}
          style={
            isCollapsed
              ? {
                  WebkitMaskImage: COLLAPSED_USER_MESSAGE_FADE_MASK,
                  maskImage: COLLAPSED_USER_MESSAGE_FADE_MASK,
                }
              : undefined
          }
        >
          <div
            ref={contentRef}
            className={props.quotes.length ? "flex min-w-0 flex-col gap-2.5" : undefined}
          >
            <UserMessageBody
              text={props.text}
              renderContextReference={props.renderContextReference}
              skills={props.skills}
              markdownCwd={props.markdownCwd}
            />
            {props.quotes.map(({ record, start }) => (
              <div key={start} className="min-w-0">
                {props.renderContextReference(record)}
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {showCollapseControl ? (
        <div className="mt-1.5 flex items-center justify-end gap-2" data-user-message-footer="true">
          {showCollapseControl ? (
            <Button
              type="button"
              size="xs"
              variant="ghost-muted"
              aria-expanded={expanded}
              data-scroll-anchor-ignore
              onClick={() => setExpanded((value) => !value)}
              className="-ml-1"
            >
              {expanded ? <T>Show less</T> : <T>Show full message</T>}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});

const USER_MESSAGE_MARKDOWN: MarkdownExtensions = { userMessage: true, leadingWhitespace: true };

const UserMessageBody = memo(function UserMessageBody(props: {
  text: string;
  renderContextReference?: (reference: ChatMarkdownContextReference) => ReactNode;
  skills: ReadonlyArray<ProviderMentionSkill>;
  markdownCwd: string | undefined;
}) {
  const ctx = use(TimelineRowCtx);
  if (props.text.length === 0) {
    return null;
  }
  // Only the display copy uses context links. The actual prompt keeps its full file references.
  const { text, secrets } = linkPastedSecretReferences(props.text);
  const renderReference = (reference: ChatMarkdownContextReference) => {
    if (reference.kind === "secret") {
      const secret = secrets[Number(reference.contextId)];
      if (secret) {
        return (
          <SavedSecretChip
            name={secret.name}
            copyMarkdown={props.text.slice(secret.start, secret.end)}
          />
        );
      }
    }
    return props.renderContextReference ? props.renderContextReference(reference) : reference.label;
  };
  return (
    <ChatMarkdown
      text={text}
      cwd={props.markdownCwd}
      threadRef={ctx.threadRef ?? undefined}
      skills={props.skills}
      className="text-message-foreground user-message-markdown"
      lineBreaks
      parseRawHtml={false}
      extensions={USER_MESSAGE_MARKDOWN}
      renderContextReference={secrets.length ? renderReference : props.renderContextReference}
      headingLevelOffset={MESSAGE_HEADING_LEVEL}
    />
  );
});
