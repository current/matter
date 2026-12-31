import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { filePreviewKind } from "@t3tools/shared/filePreview";
import { type ComponentProps, useLayoutEffect, useState } from "react";
import { useIncrementalTimelineEntries } from "../../hooks/useIncrementalTimelineEntries";
import type { TimelineEntriesInput, TimelineEntry } from "../../session-logic";
import { useThreadNodes, useTimelineVisibleTurnItems } from "../../state/entities";
import {
  peekRememberedThreadTimeline,
  rememberReadyThreadTimeline,
  resolveThreadSwitchTimeline,
  timelineHasEphemeralPreviewUrls,
} from "../ChatView.logic";
import { useEnvironmentScope } from "../../state/session";
import type { ChatFileAttachment } from "../../types";
import { AttachmentFilePreview } from "../files/AttachmentFilePreview";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { MatterDirectReactions } from "./MatterDirectReactions.matter";
import { useWithoutQueuedSideAnswers } from "./MatterSideAnswer.matter";
import { FileLinkOpenerContext } from "../files/fileLinkOpener";
import { openFileLinkFromChat } from "../files/FilePreviewDialog";
import { MessagesTimeline } from "./MessagesTimeline";
import { ThreadTimelinePdf } from "./ThreadTimelinePdf.matter";
import type { ReadPdfDraft } from "../files/pdfPageDraft";

/**
 * The timeline with the streamed text. ChatView reads the thread through its quiet
 * atoms, which hold through text deltas; this reads the live turn items, so a
 * reasoning delta re-renders the timeline without re-rendering ChatView. Streamed
 * assistant text reaches only its own row, through useAssistantMessageText.
 */
export function ThreadTimeline({
  embedded,
  readPdfDraft,
  threadDetailRef,
  entriesInput,
  draftEntries,
  activeThreadKey,
  syncing,
  detailLoading,
  ...timelineProps
}: Omit<ComponentProps<typeof MessagesTimeline>, "timelineEntries"> & {
  embedded: boolean;
  readPdfDraft?: ReadPdfDraft | null;
  /** Null until the thread's detail may load; see resolveThreadDetailRef. */
  threadDetailRef: ScopedThreadRef | null;
  /** Without the nodes: every tool call replaces them, so the timeline reads them itself. */
  entriesInput: Omit<TimelineEntriesInput, "visibleTurnItems" | "nodes">;
  /** A local draft's optimistic rows; null for a server thread. */
  draftEntries: ReadonlyArray<TimelineEntry> | null;
  activeThreadKey: string | null;
  syncing: boolean;
  detailLoading: boolean;
}) {
  const visibleTurnItems = useTimelineVisibleTurnItems(threadDetailRef);
  const nodes = useThreadNodes(threadDetailRef);
  const remembered = peekRememberedThreadTimeline<ReadonlyArray<TimelineEntry>>(activeThreadKey);
  const serverEntries = useIncrementalTimelineEntries(
    activeThreadKey,
    {
      ...entriesInput,
      nodes,
      visibleTurnItems,
    },
    remembered,
  );
  const entries = draftEntries ?? serverEntries;
  const displayedEntries = resolveThreadSwitchTimeline({
    loading: entries.length === 0 && syncing,
    activeThreadKey,
    nextEntries: entries,
    rememberedForActive: remembered,
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stores the committed ready timeline in the module-level cache used during thread switches
  useLayoutEffect(() => {
    if (detailLoading || entries.length === 0 || timelineHasEphemeralPreviewUrls(entries)) {
      return;
    }
    rememberReadyThreadTimeline({ threadKey: activeThreadKey, entries });
  }, [activeThreadKey, detailLoading, entries]);
  const timelineEntries = useWithoutQueuedSideAnswers(threadDetailRef, displayedEntries);
  const props = { ...timelineProps, syncing, timelineEntries };
  const timeline = embedded ? (
    <EmbeddedTimeline
      key={props.routeThreadKey}
      {...props}
      thread={threadDetailRef}
      readDraft={!syncing && !detailLoading && !draftEntries ? (readPdfDraft ?? null) : null}
    />
  ) : (
    <MessagesTimeline {...props} />
  );
  const linked = (
    <FileLinkOpenerContext value={openFileLinkFromChat}>{timeline}</FileLinkOpenerContext>
  );
  if (
    draftEntries ||
    !threadDetailRef ||
    !(
      threadDetailRef.threadId.startsWith("matter-bot-") ||
      threadDetailRef.threadId.startsWith("matter-topic-")
    ) ||
    scopedThreadKey(threadDetailRef) !== props.routeThreadKey
  )
    return linked;
  return (
    <MatterDirectReactions
      thread={threadDetailRef}
      items={visibleTurnItems}
      syncing={syncing || detailLoading}
    >
      {linked}
    </MatterDirectReactions>
  );
}

// Embedded chats have no right panel. Keep the preview mounted if its row scrolls out of view.
function EmbeddedTimeline({
  thread,
  readDraft,
  ...props
}: ComponentProps<typeof MessagesTimeline> & {
  thread: ScopedThreadRef | null;
  readDraft: ReadPdfDraft | null;
}) {
  const [file, setFile] = useState<ChatFileAttachment | null>(null);
  const environmentId = props.activeThreadEnvironmentId;
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  if (file && !canRead) setFile(null);
  const kind = file && filePreviewKind(file);
  const close = () => setFile(null);
  const preview = file && (
    <AttachmentFilePreview
      key={file.id}
      name={file.name}
      sizeBytes={file.sizeBytes}
      mimeType={file.mimeType}
      asset={{ environmentId, attachmentId: file.id }}
      sourceOnly={kind === "markdown" || kind === "html"}
      onClose={close}
    />
  );
  return (
    <>
      <MessagesTimeline {...props} onFileOpen={setFile} />
      {file && canRead ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) close();
          }}
        >
          <DialogPopup
            className="h-[min(85vh,52rem)] max-w-4xl overflow-hidden"
            showCloseButton={false}
          >
            <DialogTitle className="sr-only">{file.name}</DialogTitle>
            {kind === "pdf" && thread && thread.environmentId === environmentId ? (
              <ThreadTimelinePdf
                key={file.id}
                entries={props.timelineEntries}
                thread={thread}
                file={file}
                readDraft={readDraft}
                onAdded={close}
              >
                {preview}
              </ThreadTimelinePdf>
            ) : (
              preview
            )}
          </DialogPopup>
        </Dialog>
      ) : null}
    </>
  );
}
