import { extractReplyExcerpt } from "@t3tools/client-runtime/matter/message-reply";
import type { MatterChatArtifact } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { FileTextIcon, FolderOpenIcon } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { MatterApiConfig } from "../../addons/matterApi";
import { useStableCallback } from "../../hooks/useStableCallback";
import { registerChatArtifactCommand } from "./chatArtifactCommand";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { useMatterBotsQuery } from "../bots/matter/matterBotsApi";
import { Button } from "../ui/button";
import { ChatArtifactShare } from "./ChatArtifactShare";
import { chatArtifactsApi, type ChatArtifactsApi } from "./chatArtifactsApi";

const Studio = lazy(() => import("./ChatArtifactStudio"));

export interface ArtifactWorkspace {
  api: ChatArtifactsApi;
  domain: string | null;
  canShare: boolean;
}

function Card({
  workspace,
  item,
  open,
}: {
  workspace: ArtifactWorkspace;
  item: MatterChatArtifact;
  open: () => void;
}) {
  const gt = useGT();
  const detail = useMatterBotsQuery(String(item.version), (signal) =>
    workspace.api.read(item.id, signal, item.version),
  );
  const excerpt = detail.data
    ? extractReplyExcerpt(
        detail.data.content
          .slice(0, 1024)
          .replace(/<[^>]+>/g, " ")
          .replace(/^#+\s*/gm, ""),
        160,
      )
    : "";
  return (
    <div className="flex min-w-0 max-w-xl items-center gap-1 rounded-xl border bg-card pe-2 text-card-foreground shadow-xs">
      <button
        type="button"
        className="flex min-w-0 flex-1 items-center gap-3 rounded-xl p-3 text-start hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        onClick={open}
      >
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-current/10 text-(--mk-accent)">
          <FileTextIcon className="size-5" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="truncate text-sm font-medium">{item.title}</span>
          <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
            <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-2xs font-medium">
              {item.kind === "doc" ? gt`Markdown` : item.kind === "html" ? gt`HTML` : gt`React`} ·{" "}
              {gt`v${{ version: item.version }}`}
            </span>
            <span className="truncate">{excerpt}</span>
          </span>
        </span>
        <span className="text-xs font-medium text-(--mk-accent)">{gt`Open`}</span>
      </button>
      <ChatArtifactShare {...workspace} item={item} compact />
    </div>
  );
}

interface Options {
  threadKey: string | null;
  config: MatterApiConfig | null;
  threadId: string | null;
  domain: string | null;
  canShare: boolean;
  revision: string;
  panelOpen: boolean;
  closePanel: () => void;
}

export function useChatArtifacts({
  threadKey,
  config,
  threadId,
  domain,
  canShare,
  revision,
  panelOpen,
  closePanel,
}: Options) {
  const gt = useGT();
  const owner = useOwnerWindow();
  const canLeave = useRef<(() => Promise<boolean>) | null>(null);
  const [reload, setReload] = useState(0);
  const [list, setList] = useState<{
    config: MatterApiConfig;
    threadId: string;
    items: readonly MatterChatArtifact[];
    requestKey: string;
  } | null>(null);
  const [selection, setSelection] = useState<{
    config: MatterApiConfig;
    threadId: string;
    id: string | null;
  } | null>(null);
  const requestKey = JSON.stringify([revision, reload]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refresh host metadata after tool calls, completed turns and edits on another device
  useEffect(() => {
    if (!config || !threadId) return;
    const controller = new AbortController();
    const refresh = () => setReload((n) => n + 1);
    owner.addEventListener("focus", refresh);
    void chatArtifactsApi(config, threadId)
      .list(controller.signal)
      .then((items) => {
        if (!controller.signal.aborted) setList({ config, threadId, items, requestKey });
      })
      .catch(() => {
        /* Older hosts have no chat artifact route. */
      });
    return () => {
      controller.abort();
      owner.removeEventListener("focus", refresh);
    };
  }, [config, threadId, requestKey, owner]);
  const available = list?.config === config && list.threadId === threadId;
  const items = available ? list.items : [];
  const selected =
    selection?.config === config && selection.threadId === threadId ? selection : null;
  const open = async (id: string | null) => {
    if (!config || !threadId) return;
    if (selected?.id !== id && canLeave.current && !(await canLeave.current())) return;
    if (id === null) setReload((n) => n + 1);
    if (panelOpen) closePanel();
    setSelection({ config, threadId, id });
  };
  const openLibrary = useStableCallback(() => open(null));
  const enabled = available || !!selected;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- expose the same workspace command while its header is available
  useEffect(() => {
    if (enabled && threadKey) return registerChatArtifactCommand(threadKey, openLibrary);
  }, [enabled, threadKey, openLibrary]);
  if (!config || !threadId) return null;
  const workspace = { api: chatArtifactsApi(config, threadId), domain, canShare };
  return {
    header: enabled ? (
      <div className="shrink-0 [-webkit-app-region:no-drag]">
        <Button
          size="icon-sm"
          variant="ghost-muted"
          aria-busy={available && list.requestKey !== requestKey}
          title={gt`Artifacts`}
          aria-label={gt`Artifacts`}
          onClick={openLibrary}
        >
          <FolderOpenIcon />
        </Button>
      </div>
    ) : null,
    cards: items.length ? (
      <div className="messages-timeline-row-frame">
        <div className="chat-content-lane grid grid-cols-1 gap-2 py-3">
          {items.slice(0, 3).map((item) => (
            <Card
              key={JSON.stringify([threadId, item.id])}
              workspace={workspace}
              item={item}
              open={() => open(item.id)}
            />
          ))}
        </div>
      </div>
    ) : null,
    pane: selected ? (
      <aside
        aria-label={gt`Artifacts`}
        className={
          panelOpen
            ? "hidden"
            : "absolute inset-0 z-30 mt-(--workspace-topbar-height) flex min-h-0 min-w-0 flex-col rounded-xl border bg-background @min-[800px]/workspace:static @min-[800px]/workspace:z-auto @min-[800px]/workspace:w-[46%] @min-[800px]/workspace:max-w-3xl"
        }
      >
        <Suspense fallback={null}>
          <Studio
            key={JSON.stringify([threadId, selected.id])}
            canLeave={canLeave}
            workspace={workspace}
            items={items}
            id={selected.id}
            open={open}
            close={() => setSelection(null)}
            refresh={() => setReload((n) => n + 1)}
          />
        </Suspense>
      </aside>
    ) : null,
  };
}
