import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ThreadId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArrowLeftIcon, MessageSquareIcon, MoreHorizontalIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { randomUUID } from "~/lib/utils";

import { MatterInsetPage } from "../MatterInsetPage";
import { Button } from "../ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { toastManager } from "../ui/toast";
import {
  askInChat,
  CanvasHeaderStatus,
  CanvasStatus,
  CanvasWorkTitle,
  useCanvasWorkArchiving,
} from "./canvasPane";
import { openCanvasPane } from "./canvasPaneOpen";
import { CanvasChatPanel } from "./CanvasChatPanel";
import { CanvasPageMenu } from "./CanvasPageMenu";
import { CanvasPagesSection } from "./CanvasPagesSection";
import { CanvasResourceDialog } from "./CanvasResourceDialog";
import { CANVAS_SIDE_TABS, CanvasSidePanel, type CanvasSideTab } from "./CanvasSidePanel";
import { loadCanvasAssets } from "./canvasAssets";
import { useCanvasEditorStore } from "./canvasStores";
import { useCanvasCache, useCanvasQuery, useCanvasWork } from "./canvasWorkCache";
import { CanvasCommentsPanel, canvasCommentCount } from "./editor/CanvasCommentsPanel";
import { CanvasEditorProvider } from "./editor/CanvasEditorContext";
import { CanvasEditorSurface } from "./editor/CanvasEditorSurface";
import { CanvasLayersPanel } from "./editor/CanvasLayersPanel";
import { CanvasZoomMenu } from "./editor/CanvasToolbar";
import { runCanvasJob } from "./editor/canvasToasts";
import { downloadBlob } from "./lib/downloadBlob";
import type { MatterDesignRpcApi } from "./rpc/matterDesignRpcApi";
import { useCanvasLibrary } from "./useCanvasLibrary";
import { IconButton } from "./ui/icon-button";

const LEFT_TAB_KEY = "mattr:design:left-tab:v1";
const pageKey = (workId: string) => `mattr:design:page:v1:${workId}`;

function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // A remembered tab or page is a convenience; the server document stays authoritative.
  }
}

const fileName = (title: string) => title.replace(/[/\\]/g, "-");

/** Renders the page as PNG or the work as PDF in this window and downloads it. */
async function exportCanvasFile(
  api: MatterDesignRpcApi,
  workId: string,
  format: "png" | "pdf",
  pageId: string | undefined,
  missingPage: string,
) {
  const snapshot = await api.get({ workId });
  const assets = await loadCanvasAssets(workId, snapshot.assets, api);
  // Loaded on export only: the renderer and the PDF writer stay out of the page's chunk.
  const { exportCanvasPagePng, exportCanvasWorkPdf } = await import("./lib/canvasExport");
  if (format === "pdf") {
    downloadBlob(await exportCanvasWorkPdf(snapshot, assets), `${fileName(snapshot.title)}.pdf`);
    return;
  }
  const selected = snapshot.pages.find((candidate) => candidate.id === pageId);
  if (!selected) throw new Error(missingPage);
  downloadBlob(
    await exportCanvasPagePng(selected, assets),
    `${fileName(snapshot.title)}-${fileName(selected.title)}.png`,
  );
}

/**
 * The full-size canvas in the page card: back, title and page switcher in the header with the
 * zoom menu, Back to chat and the work's menu at its end; below, the left panel (Chat, Layers,
 * Comments), the canvas with its toolbar, and the inspector.
 */
export default function CanvasWorkView({
  workId,
  pageId,
  chatThreadId,
}: {
  workId: string;
  pageId: string | undefined;
  chatThreadId: ThreadId | undefined;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const cache = useCanvasCache();
  const environmentId = cache.environmentId;
  const connection = useCanvasLibrary();
  const query = useCanvasWork(workId, { enabled: connection.supported });
  const work = query.data;
  const [organizing, setOrganizing] = useState(false);
  const [activeChat, setActiveChat] = useState<ThreadId | null>(null);
  const [tab, setTab] = useState<CanvasSideTab>(
    () => CANVAS_SIDE_TABS.find((value) => value === readStored(LEFT_TAB_KEY)) ?? "chat",
  );
  const chooseTab = (next: CanvasSideTab) => {
    setTab(next);
    writeStored(LEFT_TAB_KEY, next);
  };
  const folders = useCanvasQuery("folders", (api) => api.list({ limit: 1 }), {
    enabled: organizing && connection.supported,
  });
  const [rememberedPage] = useState(() => readStored(pageKey(workId)));
  const page =
    work?.pages.find((candidate) => candidate.id === (pageId ?? rememberedPage)) ?? work?.pages[0];
  const openPageId = page?.id;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- remembers the open page in localStorage so the work reopens on it.
  useEffect(() => {
    if (openPageId) writeStored(pageKey(workId), openPageId);
  }, [workId, openPageId]);
  const readOnly = work?.readOnly === true || !!work?.archivedAt;
  const designSearch = (page: string | undefined, chat: ThreadId | null) => ({
    ...(page ? { page } : {}),
    ...(chat ? { chat } : {}),
    ...(environmentId ? { env: environmentId } : {}),
  });
  const selectPage = (id: string) =>
    void navigate({
      to: "/design/$workId",
      params: { workId },
      search: designSearch(id, activeChat),
    });
  const openLibrary = () =>
    void navigate({ to: "/design", search: environmentId ? { env: environmentId } : {} });
  // `.` hides the panels; ⌥1 and ⌘R on a layer bring the Layers tab up.
  const uiHidden = useCanvasEditorStore((state) => state.uiHidden);
  const panelRequest = useCanvasEditorStore((state) => state.panelRequest);
  const [seenRequest, setSeenRequest] = useState(panelRequest);
  if (panelRequest !== seenRequest) {
    setSeenRequest(panelRequest);
    if (panelRequest?.kind === "layers" || panelRequest?.kind === "rename") setTab("layers");
  }
  // The header's zoom menu drives the canvas in the body below it.
  const body = useRef<HTMLDivElement>(null);
  const viewportElement = () =>
    body.current?.querySelector<HTMLElement>("[data-canvas-viewport]") ?? null;
  const setArchived = useCanvasWorkArchiving(workId, () => query.refetch());
  const failed = (cause: unknown) =>
    toastManager.add({
      type: "error",
      title: gt("Could not save the change. Retry before leaving."),
      description: cause instanceof Error ? cause.message : undefined,
    });
  const exportJson = async () => {
    try {
      const snapshot = await cache.api.get({ workId });
      downloadBlob(
        new Blob([JSON.stringify(snapshot, null, 2)], { type: "application/json" }),
        `${fileName(snapshot.title)}.matter-canvas.json`,
      );
    } catch (cause) {
      failed(cause);
    }
  };
  /** The page as PNG or the work as PDF, rendered in this window under a progress toast. */
  const exportWork = (format: "png" | "pdf") =>
    runCanvasJob(
      gt("Exporting…"),
      async () => {
        await exportCanvasFile(
          cache.api,
          workId,
          format,
          page?.id,
          gt("Could not load this canvas."),
        );
        return 1;
      },
      {
        success: (files) =>
          gt("{count, plural, one {Exported {count} file} other {Exported {count} files}}", {
            count: files,
          }),
        failure: (cause) => ({
          title: gt("Export failed"),
          description: cause instanceof Error ? cause.message : undefined,
        }),
      },
    );

  const actionsLabel = work ? gt("Actions for {title}", { title: work.title }) : "";
  const actions = work ? (
    <>
      {activeChat && environmentId && (
        <Button
          variant="ghost"
          size="compact"
          onClick={() => {
            openCanvasPane(scopeThreadRef(environmentId, activeChat), work.id, page?.id);
            void navigate({
              to: "/$environmentId/$threadId",
              params: { environmentId, threadId: activeChat },
            });
          }}
        >
          <MessageSquareIcon />
          {gt("Back to chat")}
        </Button>
      )}
      <Menu>
        <MenuTrigger
          render={
            <IconButton
              label={actionsLabel}
              tooltip={actionsLabel}
              tooltipSide="bottom"
              size="icon-sm"
            >
              <MoreHorizontalIcon />
            </IconButton>
          }
        />
        <MenuPopup align="end">
          <MenuItem onClick={() => setOrganizing(true)}>{gt("Rename and organize")}</MenuItem>
          <MenuSub>
            <MenuSubTrigger>
              {gt("Export", { $context: "submenu of export formats" })}
            </MenuSubTrigger>
            <MenuSubPopup>
              <MenuItem onClick={() => void exportWork("png")}>
                {gt("Current page as PNG")}
              </MenuItem>
              <MenuItem onClick={() => void exportWork("pdf")}>{gt("All pages as PDF")}</MenuItem>
              <MenuItem onClick={() => void exportJson()}>{gt("Export editable canvas")}</MenuItem>
            </MenuSubPopup>
          </MenuSub>
          <MenuItem
            onClick={async () => {
              try {
                const copy = await cache.api.duplicate({
                  workId,
                  id: randomUUID(),
                  title: gt("{title} (copy)", { title: work.title.slice(0, 105) }),
                });
                await navigate({
                  to: "/design/$workId",
                  params: { workId: copy.id },
                  search: designSearch(undefined, null),
                });
              } catch (cause) {
                failed(cause);
              }
            }}
          >
            {gt("Duplicate")}
          </MenuItem>
          <MenuItem
            disabled={readOnly && !work.archivedAt}
            onClick={() => void setArchived(!work.archivedAt)}
          >
            {readOnly && !work.archivedAt
              ? gt("Restore the parent folder first")
              : work.archivedAt
                ? gt("Restore", { $context: "unarchive a design canvas" })
                : gt("Archive", { $context: "verb, archive a design canvas" })}
          </MenuItem>
        </MenuPopup>
      </Menu>
    </>
  ) : null;

  const title = gt("Design", { $context: "sidebar link to Matter Design, the design canvas" });
  const breadcrumb = (
    <div className="flex min-w-0 flex-1 items-center gap-1">
      <IconButton
        size="icon-sm"
        label={gt("All canvases")}
        tooltip={gt("All canvases")}
        tooltipSide="bottom"
        onClick={openLibrary}
      >
        <ArrowLeftIcon />
      </IconButton>
      {work ? (
        <CanvasWorkTitle
          heading
          workId={work.id}
          title={work.title}
          editable={!readOnly}
          className="px-1 text-sm font-medium"
          reload={() => query.refetch()}
        />
      ) : (
        <h1 className="truncate px-1 text-sm font-medium">{title}</h1>
      )}
      {work && page && <CanvasPageMenu work={work} pageId={page.id} onSelect={selectPage} />}
      {work && (
        <CanvasHeaderStatus
          workId={work.id}
          readOnly={readOnly}
          connection={connection}
          onRestore={work.archivedAt ? () => setArchived(false) : undefined}
        />
      )}
    </div>
  );
  const organize =
    organizing && work ? (
      <CanvasResourceDialog
        title={gt("Rename and organize")}
        initial={{ title: work.title, folderId: work.folderId, projectId: work.projectId }}
        folders={folders.data?.folders ?? []}
        work
        onClose={() => setOrganizing(false)}
        onSave={async (fields) => {
          await cache.api.update({ id: workId, ...fields });
          await query.refetch();
        }}
      />
    ) : null;
  const pageShell = (trailing: ReactNode, children: ReactNode) => (
    <MatterInsetPage
      label={work?.title ?? title}
      breadcrumb={breadcrumb}
      actions={<div className="flex items-center gap-1">{trailing}</div>}
    >
      {children}
      {organize}
    </MatterInsetPage>
  );

  if (!work || !page)
    return pageShell(
      actions,
      <CanvasStatus
        connection={connection}
        error={query.isError && !query.isFetching}
        onRetry={() => void query.refetch()}
      />,
    );

  return (
    <CanvasEditorProvider
      work={work}
      pageId={page.id}
      readOnly={readOnly}
      threadId={activeChat}
      onAskAgent={
        activeChat && environmentId
          ? (prompt) => {
              chooseTab("chat");
              askInChat(scopeThreadRef(environmentId, activeChat), prompt);
            }
          : null
      }
      onSelectPage={selectPage}
      onOpenLibrary={openLibrary}
    >
      {pageShell(
        <>
          <CanvasZoomMenu variant="topbar" viewportElement={viewportElement} />
          {actions}
        </>,
        <div
          ref={body}
          data-canvas-work-view=""
          className="flex min-h-0 flex-1 overflow-hidden text-foreground"
        >
          <CanvasSidePanel
            tab={tab}
            onTab={chooseTab}
            chatThreadRef={
              activeChat && environmentId ? scopeThreadRef(environmentId, activeChat) : null
            }
            commentCount={canvasCommentCount(work)}
            hidden={uiHidden}
            panels={{
              chat: environmentId ? (
                <CanvasChatPanel
                  work={work}
                  pageId={page.id}
                  readOnly={readOnly}
                  environmentId={environmentId}
                  preferredThreadId={chatThreadId}
                  onActiveThreadChange={setActiveChat}
                />
              ) : null,
              layers: (
                <>
                  <CanvasPagesSection
                    work={work}
                    pageId={page.id}
                    onSelect={selectPage}
                    onRenameDone={() => viewportElement()?.focus({ preventScroll: true })}
                  />
                  <CanvasLayersPanel className="flex-1" />
                </>
              ),
              comments: <CanvasCommentsPanel className="flex-1" />,
            }}
          />
          <CanvasEditorSurface inspector zoomInHeader />
        </div>,
      )}
    </CanvasEditorProvider>
  );
}
