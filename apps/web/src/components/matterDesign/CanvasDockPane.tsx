import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ArrowUpRightIcon, PanelRightIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { observeResize } from "../../lib/observeResize";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { CanvasPageMenu } from "./CanvasPageMenu";
import {
  askInChat,
  CanvasHeaderStatus,
  CanvasStatus,
  CanvasWorkTitle,
  useCanvasWorkArchiving,
} from "./canvasPane";
import { updateCanvasPane } from "./canvasPaneOpen";
import { useCanvasWork } from "./canvasWorkCache";
import { CanvasEditorProvider, useCanvasEditor } from "./editor/CanvasEditorContext";
import { CanvasEditorSurface } from "./editor/CanvasEditorSurface";
import { CanvasZoomMenu } from "./editor/CanvasToolbar";
import { MatterDesignScope } from "./MatterDesignScope";
import { useCanvasLibrary } from "./useCanvasLibrary";

/** Below this width the pane shows the canvas alone; Open full size has the full layout. */
export const INSPECTOR_MIN_PANE_WIDTH = 560;
/** Below this width the header drops the zoom so the title and page keep their room. */
const HEADER_ZOOM_MIN_PANE_WIDTH = 420;
/** This viewer's choice to show the inspector in the pane (closed until opened). */
export const CANVAS_DOCK_INSPECTOR_KEY = "mattr:design:dock-inspector:v1";

export function readDockInspectorOpen(): boolean {
  try {
    return localStorage.getItem(CANVAS_DOCK_INSPECTOR_KEY) === "open";
  } catch {
    return false;
  }
}

function saveDockInspectorOpen(open: boolean) {
  try {
    localStorage.setItem(CANVAS_DOCK_INSPECTOR_KEY, open ? "open" : "closed");
  } catch {
    // A remembered panel state is a convenience only.
  }
}

const viewportOf = (element: HTMLElement | null) =>
  element?.querySelector<HTMLElement>("[data-canvas-viewport]") ?? null;

/**
 * Opening or closing the inspector takes width from (or gives it back to) the canvas's right
 * edge: the camera moves half of it, so the middle of the canvas stays in the middle. Pane
 * resizes leave the camera alone.
 */
function CanvasCentreKeeper({
  inspectorShown,
  viewportElement,
}: {
  inspectorShown: boolean;
  viewportElement: () => HTMLElement | null;
}) {
  const { camera } = useCanvasEditor();
  const last = useRef<{ shown: boolean; width: number } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves the imperative canvas camera before paint when the inspector takes or returns width.
  useLayoutEffect(() => {
    const element = viewportElement();
    if (!element) return;
    const width = element.clientWidth;
    const previous = last.current;
    last.current = { shown: inspectorShown, width };
    if (!previous || previous.shown === inspectorShown || previous.width === width) return;
    const view = camera.get();
    camera.preview({ ...view, x: view.x + (width - previous.width) / 2 });
    camera.commit();
  });
  return null;
}

function usePaneWidth(element: HTMLElement | null): number | null {
  const [width, setWidth] = useState<number | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the pane, which the canvas needs before it mounts.
  useLayoutEffect(() => {
    if (!element) return;
    return observeResize(element, () => setWidth(element.clientWidth));
  }, [element]);
  return width;
}

/** The pane's 36px header row, in the side chat pane's style: title left, actions right. */
function PaneHeader({ title, actions }: { title: ReactNode; actions: ReactNode }) {
  return (
    <div
      data-matter-design-pane-header=""
      className="flex h-9 shrink-0 items-center gap-1 border-b border-border pr-1 pl-3"
    >
      <div className="flex min-w-0 flex-1 items-center gap-0.5 text-xs font-medium">{title}</div>
      <div className="flex shrink-0 items-center gap-0.5">{actions}</div>
    </div>
  );
}

function HeaderIconButton({
  label,
  pressed,
  onClick,
  children,
  ...rest
}: {
  label: string;
  pressed?: boolean;
  onClick: () => void;
  children: ReactNode;
  "data-canvas-dock-inspector-toggle"?: string;
}) {
  return (
    <SharedTooltipTrigger
      side="bottom"
      label={label}
      render={
        <Button
          variant={pressed ? "secondary" : "ghost"}
          size="icon-xs"
          aria-label={label}
          aria-pressed={pressed}
          onClick={onClick}
          {...rest}
        />
      }
    >
      {children}
    </SharedTooltipTrigger>
  );
}

/** The add-on is off here (or on the host serving the work). */
function MatterDesignOff() {
  return (
    <div className="m-auto flex flex-col items-center gap-2 p-6 text-center text-xs text-muted-foreground">
      <p>
        <T>Matter Design is off. Turn it on in Settings → Add-ons.</T>
      </p>
      <Button variant="outline" size="xs" render={<Link to="/settings/addons" />}>
        <T>Open Add-ons</T>
      </Button>
    </div>
  );
}

function DockPaneBody({
  hostThreadRef,
  workId,
  pageId,
}: {
  hostThreadRef: ScopedThreadRef;
  workId: string;
  pageId: string | null;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const measured = usePaneWidth(element);
  const width = measured ?? 0;
  const [inspectorOpen, setInspectorOpen] = useState(readDockInspectorOpen);
  const inspectorFits = width >= INSPECTOR_MIN_PANE_WIDTH;
  const connection = useCanvasLibrary();
  // Agent writes land in the cache as deltas; the pane renders whatever it holds now.
  const query = useCanvasWork(workId, { enabled: connection.supported });
  const work = query.data;
  const page = work?.pages.find((item) => item.id === pageId) ?? work?.pages[0];
  const readOnly = work?.readOnly === true || (work !== undefined && work.archivedAt !== null);
  const reload = () => query.refetch();
  const setArchived = useCanvasWorkArchiving(workId, reload);
  const workTitle = work?.title;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- names the panel tab (a persisted store outside React) after the loaded work.
  useEffect(() => {
    if (workTitle) updateCanvasPane(hostThreadRef, workId, { title: workTitle });
  }, [hostThreadRef, workId, workTitle]);
  const selectPage = (next: string) => updateCanvasPane(hostThreadRef, workId, { pageId: next });
  const expandLabel = gt("Open full size");
  const openFullSize = (
    <HeaderIconButton
      label={expandLabel}
      onClick={() =>
        void navigate({
          to: "/design/$workId",
          params: { workId },
          search: {
            ...((page?.id ?? pageId) ? { page: page?.id ?? pageId! } : {}),
            chat: hostThreadRef.threadId,
            env: hostThreadRef.environmentId,
          },
        })
      }
    >
      <ArrowUpRightIcon />
    </HeaderIconButton>
  );
  if (connection.locked)
    return (
      <div ref={setElement} className="flex min-h-0 flex-1 flex-col">
        <MatterDesignOff />
      </div>
    );
  const inspectorLabel = inspectorOpen ? gt("Hide inspector") : gt("Show inspector");
  return (
    <div ref={setElement} className="flex min-h-0 flex-1 flex-col" data-matter-design-pane="">
      {!work || !page ? (
        <>
          <PaneHeader
            title={<span className="truncate">{gt("Design")}</span>}
            actions={openFullSize}
          />
          <CanvasStatus
            connection={connection}
            error={query.isError && !query.isFetching}
            onRetry={() => void reload()}
          />
        </>
      ) : (
        <CanvasEditorProvider
          work={work}
          pageId={page.id}
          readOnly={readOnly}
          threadId={hostThreadRef.threadId}
          onAskAgent={(prompt) => askInChat(hostThreadRef, prompt)}
          onSelectPage={selectPage}
          onOpenLibrary={() => void navigate({ to: "/design" })}
        >
          <PaneHeader
            title={
              <>
                <CanvasWorkTitle
                  workId={work.id}
                  title={work.title}
                  editable={!readOnly}
                  className="pe-1"
                  reload={reload}
                />
                <span aria-hidden="true" className="font-normal text-muted-foreground/60">
                  /
                </span>
                <CanvasPageMenu work={work} pageId={page.id} onSelect={selectPage} />
                <CanvasHeaderStatus
                  workId={work.id}
                  readOnly={readOnly}
                  connection={connection}
                  onRestore={work.archivedAt ? () => setArchived(false) : undefined}
                />
              </>
            }
            actions={
              <>
                {width >= HEADER_ZOOM_MIN_PANE_WIDTH && (
                  <>
                    <CanvasZoomMenu variant="header" viewportElement={() => viewportOf(element)} />
                    <span aria-hidden="true" className="mx-1 h-3.5 w-px bg-border" />
                  </>
                )}
                {inspectorFits && (
                  <HeaderIconButton
                    label={inspectorLabel}
                    pressed={inspectorOpen}
                    data-canvas-dock-inspector-toggle=""
                    onClick={() => {
                      const next = !inspectorOpen;
                      setInspectorOpen(next);
                      saveDockInspectorOpen(next);
                    }}
                  >
                    <PanelRightIcon />
                  </HeaderIconButton>
                )}
                {openFullSize}
              </>
            }
          />
          {/* Mounted once measured, so the canvas's first fit uses the width it keeps. */}
          {measured !== null ? (
            <>
              <CanvasEditorSurface
                inspector={inspectorFits && inspectorOpen && "slim"}
                zoomInHeader={width >= HEADER_ZOOM_MIN_PANE_WIDTH}
              />
              <CanvasCentreKeeper
                inspectorShown={inspectorFits && inspectorOpen}
                viewportElement={() => viewportOf(element)}
              />
            </>
          ) : null}
        </CanvasEditorProvider>
      )}
    </div>
  );
}

/** A work beside a chat, in that chat's right panel (the `design` tab). */
export default function CanvasDockPane({
  hostThreadRef,
  environmentId,
  workId,
  pageId,
}: {
  hostThreadRef: ScopedThreadRef;
  environmentId: EnvironmentId;
  workId: string;
  pageId: string | null;
}) {
  return (
    <MatterDesignScope environmentId={environmentId}>
      <DockPaneBody hostThreadRef={hostThreadRef} workId={workId} pageId={pageId} />
    </MatterDesignScope>
  );
}
