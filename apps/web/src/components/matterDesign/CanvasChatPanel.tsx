import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { CanvasWork } from "@t3tools/contracts/matterDesign/canvasLibrary";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, PlusIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { matterErrorText } from "../../addons/matterErrorText";

import { openCommandPalette } from "../../commandPaletteBus";
import { ComposerHandleContext } from "../../composerHandleContext";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import type { SideChatParentPanel } from "../../lib/sideChatPane";
import { useProjects, useQuietThreadShells } from "../../state/entities";
import ChatView from "../ChatView";
import { BackgroundThreadContext } from "../chat/backgroundThread";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useOpenThreadPage } from "../workflows/WorkflowThreadPane";
import { openCanvasPane } from "./canvasPaneOpen";
import { useCanvasCache } from "./canvasWorkCache";

/**
 * The full-size design's Chat tab: one of the chats linked to the work, as the same embedded
 * chat a workflow step or side chat shows, with a switcher and New chat. A new chat opens as a
 * normal chat with the design beside it, since a draft lives on its own route.
 */
export function CanvasChatPanel({
  work,
  pageId,
  readOnly,
  environmentId,
  preferredThreadId,
  onActiveThreadChange,
}: {
  work: CanvasWork;
  pageId: string;
  readOnly: boolean;
  environmentId: EnvironmentId;
  preferredThreadId: ThreadId | undefined;
  onActiveThreadChange?: (threadId: ThreadId | null) => void;
}) {
  const gt = useGT();
  const { api } = useCanvasCache();
  const shells = useQuietThreadShells();
  const projects = useProjects();
  const handleNewThread = useNewThreadHandler();
  const openThreadPage = useOpenThreadPage();
  const titles = new Map(
    shells
      .filter((shell) => shell.environmentId === environmentId)
      .map((shell) => [shell.id as string, shell.title]),
  );
  const linked = work.chats
    .filter((chat) => titles.has(chat.threadId))
    .toSorted((a, b) => b.usedAt.localeCompare(a.usedAt));
  const [picked, setPicked] = useState<ThreadId | null>(null);
  // A chat opened beside this design from elsewhere, such as a new one, replaces the pick.
  const [seenPreferred, setSeenPreferred] = useState(preferredThreadId);
  if (preferredThreadId !== seenPreferred) {
    setSeenPreferred(preferredThreadId);
    setPicked(null);
  }
  const active =
    (picked && titles.has(picked) ? picked : null) ??
    (preferredThreadId && titles.has(preferredThreadId) ? preferredThreadId : null) ??
    linked[0]?.threadId ??
    null;
  const [retry, setRetry] = useState(0);
  // A failed bind belongs to the attempt that made it: another chat, page or Retry clears it.
  const attempt = `${active}:${pageId}:${retry}`;
  const [failure, setFailure] = useState<{ attempt: string; message: string | null } | null>(null);
  const error =
    failure?.attempt === attempt
      ? (failure.message ??
        gt`Could not open a chat for this design. Retry when the machine is connected.`)
      : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the layout which chat the tab shows, for its status and the composer chip.
  useEffect(() => onActiveThreadChange?.(active), [active, onActiveThreadChange]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- links the shown chat to this work and page on the server; agent edits to the work must not rebind.
  useEffect(() => {
    if (!active || readOnly) return;
    let stale = false;
    api.bindChat({ workId: work.id, pageId, threadId: active }).catch((cause: unknown) => {
      if (!stale) setFailure({ attempt, message: matterErrorText(cause) });
    });
    return () => {
      stale = true;
    };
  }, [active, api, attempt, pageId, readOnly, work.id]);

  const project =
    projects.find(
      (candidate) => candidate.environmentId === environmentId && candidate.id === work.projectId,
    ) ?? projects.find((candidate) => candidate.environmentId === environmentId);
  const createChat = async () => {
    if (!project) return;
    const created = await handleNewThread(scopeProjectRef(environmentId, project.id as ProjectId));
    if (created) openCanvasPane(scopeThreadRef(environmentId, created.threadId), work.id, pageId);
  };

  if (readOnly)
    return (
      <p className="m-auto p-6 text-center text-xs text-muted-foreground">
        <T>Restore this design from Archive to chat about it.</T>
      </p>
    );
  const threadRef = active ? scopeThreadRef(environmentId, active) : null;
  const openFull = () => {
    if (threadRef) openThreadPage(threadRef);
  };
  // The diff panel and the terminal drawer belong to the full thread view, so both lead there.
  const panel: SideChatParentPanel | null = threadRef
    ? { hostRef: threadRef, openToolDiff: openFull, runShellCommand: openFull }
    : null;
  const newChatLabel = gt`New chat`;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-8 shrink-0 items-center gap-1 border-b border-border ps-1.5 pe-1">
        <Menu>
          <MenuTrigger render={<Button variant="ghost" size="xs" className="min-w-0" />}>
            <span className="truncate">
              {active ? (titles.get(active) ?? newChatLabel) : gt`Chats`}
            </span>
            <ChevronDownIcon />
          </MenuTrigger>
          <MenuPopup align="start">
            {linked.length === 0 && <MenuItem disabled>{gt`No linked chats yet`}</MenuItem>}
            {linked.map((chat) => (
              <MenuItem key={chat.threadId} onClick={() => setPicked(chat.threadId)}>
                {titles.get(chat.threadId)}
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
        <SharedTooltipTrigger
          label={newChatLabel}
          render={
            <Button
              variant="ghost"
              size="icon-xs"
              className="ms-auto"
              aria-label={newChatLabel}
              disabled={!project}
              onClick={() => void createChat()}
            />
          }
        >
          <PlusIcon />
        </SharedTooltipTrigger>
      </div>
      {error ? (
        <div className="space-y-3 p-4 text-xs text-destructive" role="alert">
          <p>{error}</p>
          <Button variant="outline" size="xs" onClick={() => setRetry((value) => value + 1)}>
            {gt`Retry`}
          </Button>
        </div>
      ) : threadRef && panel ? (
        // The attribute is how the embedded chat knows the keyboard is meant for it.
        <div data-side-chat-pane className="flex min-h-0 flex-1 flex-col">
          <BackgroundThreadContext value>
            <ComposerHandleContext value={null}>
              <ChatView
                key={active}
                environmentId={environmentId}
                threadId={threadRef.threadId}
                routeKind="server"
                embedded={panel}
              />
            </ComposerHandleContext>
          </BackgroundThreadContext>
        </div>
      ) : (
        <div className="m-auto flex flex-col items-center gap-2 p-6 text-center text-xs text-muted-foreground">
          <p>
            {project ? (
              <T>Start a chat to work on this design with an agent.</T>
            ) : (
              gt`Add a project to chat about this design with an agent.`
            )}
          </p>
          {project ? null : (
            <Button
              variant="outline"
              size="xs"
              onClick={() => openCommandPalette({ open: "add-project" })}
            >
              {gt`Add project`}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
