import { useAtomValue } from "@effect/atom-react";
import { useLocation, useMatch, useRouter } from "@tanstack/react-router";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { use, useState, type ReactNode } from "react";
import { useStableCallback } from "../../hooks/useStableCallback";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import type { TimelineEntry } from "../../session-logic";
import { readThreadShell } from "../../state/entities";
import { readPrimaryEnvironmentId, usePrimaryEnvironmentId } from "../../state/environments";
import { readEnvironmentScope } from "../../state/session";
import { environmentThreadDetails } from "../../state/threads";
import type { ChatFileAttachment } from "../../types";
import { ArtifactOwnerContext } from "../bots/matter/artifactOwnerContext";
import { botDayHost, currentBotDayHost } from "../bots/matter/useBotDayHosts";
import { PdfDraftContext, type ReadPdfDraft } from "../files/pdfPageDraft";
import { matchesPdfChat, pdfAttachmentMessage } from "./ThreadTimelinePdf.logic";
import { matterBotChatTarget } from "./useMatterBotChat";

export function ThreadTimelinePdf({
  thread,
  file,
  entries,
  readDraft,
  onAdded,
  children,
}: {
  thread: ScopedThreadRef;
  file: ChatFileAttachment;
  entries: readonly TimelineEntry[];
  readDraft: ReadPdfDraft | null;
  onAdded: () => void;
  children: ReactNode;
}) {
  const { environmentId, threadId } = thread;
  const owner = use(ArtifactOwnerContext);
  const router = useRouter();
  const primary = usePrimaryEnvironmentId();
  const href = useLocation({ select: (location) => location.href });
  const route = useMatch({
    from: "/_chat/bots/matter/$botId",
    shouldThrow: false,
    select: ({ params, search }) => ({ botId: params.botId, ...search }),
  });
  const connection = useAtomValue(botDayHost(environmentId));
  // Bind the open preview to its sent row and session. A reconnect or optimistic row
  // becoming committed must never make a previous preview eligible.
  const [host] = useState(connection);
  const [source] = useState(() => {
    for (const entry of entries) {
      if (entry.kind !== "message" || !entry.message.attachments?.includes(file)) continue;
      const row = entry.projectedItem;
      if (row && pdfAttachmentMessage(threadId, row, file) === entry.message.id)
        return { itemId: row.sourceItemId, messageId: entry.message.id };
    }
    return null;
  });
  const active =
    readDraft !== null &&
    host !== null &&
    host === connection &&
    source !== null &&
    route !== undefined &&
    !route.invalidHost &&
    route.tab === undefined &&
    (route.environmentId ?? primary) === environmentId &&
    owner?.threadRef.environmentId === environmentId &&
    owner.threadRef.threadId === threadId &&
    matchesPdfChat(threadId, route.botId, route.topic);
  const read = useStableCallback(() => {
    if (
      !active ||
      router.state.isLoading ||
      router.state.location.href !== href ||
      (route.environmentId ?? readPrimaryEnvironmentId()) !== environmentId ||
      !currentBotDayHost(appAtomRegistry, host) ||
      !readEnvironmentScope(environmentId, AuthOrchestrationReadScope) ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) ||
      appAtomRegistry.get(environmentThreadDetails.statusAtom(thread)) !== "live" ||
      appAtomRegistry.get(environmentThreadDetails.errorAtom(thread))
    )
      return null;
    const shell = readThreadShell(thread);
    if (
      !shell ||
      shell.id !== threadId ||
      shell.source.id !== threadId ||
      shell.environmentId !== environmentId ||
      shell.settledOverride === "settled" ||
      shell.handoff?.state === "pending" ||
      shell.hasPendingApprovals ||
      shell.hasPendingUserInput ||
      matterBotChatTarget(shell)?.botId !== route.botId
    )
      return null;
    const row = appAtomRegistry
      .get(environmentThreadDetails.visibleTurnItemsAtom(thread))
      .find((item) => item.sourceItemId === source.itemId);
    return pdfAttachmentMessage(threadId, row, file) === source.messageId ? readDraft() : null;
  });
  return (
    <PdfDraftContext
      value={active ? { documentKey: `${environmentId}:${file.id}`, read, onAdded } : null}
    >
      {children}
    </PdfDraftContext>
  );
}
