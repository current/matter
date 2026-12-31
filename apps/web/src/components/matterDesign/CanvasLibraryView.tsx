import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type {
  CanvasFolder,
  CanvasListInput,
  CanvasListResult,
  CanvasResourceUpdateInput,
  CanvasWorkSummary,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages, plural, part } from "gt-react";
import {
  FolderIcon,
  LayoutGridIcon,
  MoreHorizontalIcon,
  PaletteIcon,
  PlusIcon,
  Rows3Icon,
} from "lucide-react";
import { useState, type MouseEvent } from "react";
import { matterErrorText } from "../../addons/matterErrorText";

import { environmentCatalog } from "~/connection/catalog";
import { useClientSettings } from "~/hooks/useSettings";
import { observeResize } from "~/lib/observeResize";
import { cn, randomUUID } from "~/lib/utils";
import { useConnectedEnvironmentIds, useEnvironment, useEnvironments } from "~/state/environments";
import { useDebouncedValue } from "~/state/queries";
import { useAtomCommand } from "~/state/use-atom-command";
import { formatFullTimestamp } from "~/timestampFormat";
import { formatCompactRelativeTime } from "@t3tools/client-runtime/relative-time";

import { ComputerUnavailable } from "../matter/ComputerUnavailable";
import { MatterInsetPage } from "../MatterInsetPage";
import { Button } from "../ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Skeleton } from "../ui/skeleton";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { WorkspaceBreadcrumbText } from "../WorkspaceBreadcrumb";
import { CanvasAgentIndicator } from "./editor/CanvasAgentActivity";
import { CanvasFramePreview } from "./editor/CanvasFramePreview";
import {
  CanvasResourceDialog,
  useCanvasProjects,
  type CanvasResourceFields,
} from "./CanvasResourceDialog";
import { showCanvasArchiveUndo } from "./canvasPane";
import { useCanvasPreviewContext } from "./canvasAssets";
import { canvasFolderRowIndent, canvasFolderTree } from "./canvasFolderTree";
import { useActiveAgentPages } from "./canvasStores";
import { invalidateCanvasSummaries, useCanvasCache, useCanvasQuery } from "./canvasWorkCache";
import { useCanvasLibrary } from "./useCanvasLibrary";
import { IconButton } from "./ui/icon-button";
import { RenameDialog } from "./ui/RenameDialog";
import { SearchInput } from "./ui/search-input";
import { SegmentedPicker } from "./ui/SegmentedPicker";

const PAGE_SIZE = 50;
const VIEW_KEY = "mattr:design:library-view:v1";
const SURFACE = "bg-(--canvas-backdrop)";
const TINT = "hover:bg-foreground/4";
type Section = "recent" | "files" | "archive";
type View = "grid" | "list";
type Resource = CanvasWorkSummary | CanvasFolder;
type MenuAnchor = { getBoundingClientRect: () => DOMRect };

function readView(): View {
  try {
    return localStorage.getItem(VIEW_KEY) === "list" ? "list" : "grid";
  } catch {
    return "grid";
  }
}

function writeView(view: View) {
  try {
    localStorage.setItem(VIEW_KEY, view);
  } catch {
    // Storage can be unavailable (private mode); the layout just resets next time.
  }
}

const pointAnchor = (x: number, y: number): MenuAnchor => ({
  getBoundingClientRect: () => DOMRect.fromRect({ x, y, width: 0, height: 0 }),
});

/**
 * The canvas's cover (or first) frame with the fonts and images it uses, filling its well from
 * the top: narrow and tall frames show their first screen rather than sitting between bars.
 */
function CanvasPreview({ work, height }: { work: CanvasWorkSummary; height: number }) {
  const context = useCanvasPreviewContext(work.id, work.previewAssets);
  const [well, setWell] = useState({ width: 0, height: 0 });
  const observe = (element: HTMLDivElement | null) => {
    if (!element) return;
    return observeResize(element, (entries) => {
      const entry = entries.at(-1);
      if (entry) setWell({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
  };
  const preview = work.preview;
  const width = well.width;
  const scale = preview
    ? Math.max(width / preview.width, (well.height || height) / preview.height)
    : 1;
  return (
    <div
      ref={observe}
      className={cn(
        "relative flex size-full justify-center overflow-hidden",
        preview && width > 0 ? "items-start" : "items-center",
        SURFACE,
      )}
      aria-hidden="true"
    >
      {preview && width > 0 ? (
        <div
          className="shrink-0"
          style={{ width: preview.width * scale, height: preview.height * scale }}
        >
          <div className="origin-top-left" style={{ transform: `scale(${scale})` }}>
            <CanvasFramePreview frame={preview} context={context} />
          </div>
        </div>
      ) : (
        <PaletteIcon
          className={cn("text-muted-foreground/60", height > 100 ? "size-8" : "size-4")}
        />
      )}
    </div>
  );
}

/** After a work's title while an agent works on any of its pages. */
function WorkAgentIndicator({ workId }: { workId: string }) {
  return <CanvasAgentIndicator active={useActiveAgentPages(workId).size > 0} scope="work" />;
}

function CanvasLibrarySkeleton({ view, label }: { view: View; label: string }) {
  const placeholders = ["1", "2", "3", "4", "5", "6"];
  return (
    <div role="status" aria-label={label} data-canvas-library-loading="">
      {view === "grid" ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(232px,1fr))] gap-5">
          {placeholders.map((key) => (
            <div key={key} className="rounded-xl border border-border/70 p-1">
              <Skeleton shape="card" className="aspect-[256/168] w-full" />
              <div className="flex flex-col gap-1.5 px-2 pt-2.5 pb-2">
                <Skeleton className="h-3 w-2/3" />
                <Skeleton className="h-2.5 w-1/3" />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="flex flex-col">
          {placeholders.map((key) => (
            <div key={key} className="flex items-center gap-3 px-2 py-1.5">
              <Skeleton shape="card" className="aspect-[256/168] w-16 shrink-0" />
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <Skeleton className="h-3 w-1/3" />
                <Skeleton className="h-2.5 w-1/5" />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Folders inside `folderId`, at any depth (a folder cannot move into one of them). */
function descendantsOf(folderId: string, folders: readonly CanvasFolder[]) {
  const found = new Set([folderId]);
  for (let grew = true; grew;) {
    grew = false;
    for (const folder of folders)
      if (folder.folderId && found.has(folder.folderId) && !found.has(folder.id)) {
        found.add(folder.id);
        grew = true;
      }
  }
  return found;
}

/** Picks which connected environment's library shows; hidden while there is only one. */
function EnvironmentPicker({ environmentId }: { environmentId: EnvironmentId | null }) {
  const gt = useGT();
  const navigate = useNavigate();
  const connected = new Set(useConnectedEnvironmentIds());
  const environments = useEnvironments().environments.filter((environment) =>
    connected.has(environment.environmentId),
  );
  if (environments.length < 2 || !environmentId) return null;
  return (
    <Select
      value={environmentId}
      onValueChange={(value) => {
        if (value) void navigate({ to: "/design", search: { env: value } });
      }}
      items={environments.map((environment) => ({
        value: environment.environmentId,
        label: environment.label,
      }))}
    >
      <SelectTrigger size="sm" variant="ghost" aria-label={gt`Environment`} className="w-auto">
        <SelectValue />
      </SelectTrigger>
      <SelectPopup alignItemWithTrigger={false}>
        {environments.map((environment) => (
          <SelectItem key={environment.environmentId} value={environment.environmentId}>
            {environment.label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

/** Creating a work or a folder (renaming has its own dialog). */
type DialogState = { kind: "work" | "folder"; id: string };

/**
 * The library: Recent, Files (with folders) and Archive, in a grid or a list, with search, each
 * work's or folder's menu (Open, Rename, Duplicate, Move to, Associated project, Archive or
 * Restore) on its "…" button and on right-click.
 */
export default function CanvasLibraryView() {
  const gt = useGT();
  const retryNow = useAtomCommand(environmentCatalog.retryNow);
  const messages = useMessages();
  const navigate = useNavigate();
  const cache = useCanvasCache();
  const environment = useEnvironment(cache.environmentId);
  const connection = useCanvasLibrary();
  const projects = useCanvasProjects();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const [section, setSection] = useState<Section>("recent");
  const [view, setView] = useState<View>(readView);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search.trim(), 180);
  const [offset, setOffset] = useState(0);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [renaming, setRenaming] = useState<Resource | null>(null);
  const [renameOpen, setRenameOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<{
    resource: Resource;
    anchor: MenuAnchor;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [searched, setSearched] = useState(debouncedSearch);
  if (searched !== debouncedSearch) {
    setSearched(debouncedSearch);
    setOffset(0);
  }
  const archived = section === "archive";
  const searching = debouncedSearch !== "";
  // Recent lists every work by its last change; Files one folder (a search looks everywhere).
  const input: CanvasListInput = {
    archived,
    search: debouncedSearch,
    offset,
    limit: PAGE_SIZE,
    ...(section === "files" && !searching ? { folderId } : {}),
    ...(section === "archive" && folderId ? { folderId } : {}),
  };
  const query = useCanvasQuery(["list", input], (api) => api.list(input), {
    enabled: connection.supported,
  });
  // A search, page or section change keeps the shown works until the next list arrives.
  const [previous, setPrevious] = useState<CanvasListResult | undefined>(undefined);
  if (query.data !== undefined && query.data !== previous) setPrevious(query.data);
  const data = query.data ?? previous;
  const firstLoad = connection.supported && data === undefined && !query.isError;
  const folders = data?.folders ?? [];
  const works = data?.works ?? [];
  const folderById = new Map(folders.map((folder) => [folder.id, folder]));
  const trail: CanvasFolder[] = [];
  for (let at = folderId ? folderById.get(folderId) : undefined; at;) {
    if (trail.includes(at)) break;
    trail.unshift(at);
    at = at.folderId ? folderById.get(at.folderId) : undefined;
  }
  const shownFolders =
    section === "recent" || searching
      ? []
      : folders.filter((folder) => folder.folderId === folderId || (archived && folderId === null));
  const writable = !archived && connection.supported && !connection.disconnected;
  const filesLabel = gt({ context: "root of the design canvas library, its folders" })`Folders`;
  const archiveLabel = gt({ context: "section of archived design canvases" })`Archive`;

  const goTo = (next: Section | null, folder: string | null = null) => {
    if (next) setSection(next);
    setFolderId(folder);
    setOffset(0);
  };
  const open = (resource: Resource) => {
    if (resource.kind === "folder") return goTo(null, resource.id);
    void navigate({
      to: "/design/$workId",
      params: { workId: resource.id },
      search: cache.environmentId ? { env: cache.environmentId } : {},
    });
  };
  const refreshList = () => invalidateCanvasSummaries(cache);
  const reportFailure = (failedTitle: string, cause: unknown) =>
    toastManager.add({
      type: "error",
      title: failedTitle,
      description: matterErrorText(cause),
    });
  const action = async (failedTitle: string, run: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    try {
      await run();
      await refreshList();
    } catch (cause) {
      reportFailure(failedTitle, cause);
    }
    setBusy(false);
  };
  const update = (
    resource: Resource,
    failedTitle: string,
    fields: Omit<CanvasResourceUpdateInput, "id">,
  ) => void action(failedTitle, () => cache.api.update({ ...fields, id: resource.id }));
  const archive = (resource: Resource) =>
    void action(gt`Could not archive ${{ title: resource.title }}`, async () => {
      await cache.api.update({ id: resource.id, archived: true });
      showCanvasArchiveUndo(cache, {
        id: resource.id,
        message: resource.kind === "folder" ? gt`Folder archived` : gt`Canvas archived`,
        failedTitle: gt`Could not save the change. Retry before leaving.`,
      });
    });

  /** A work's or folder's menu: behind its "…" button, or at the pointer after a right-click. */
  const resourceMenu = (resource: Resource, anchor?: MenuAnchor) => {
    const label = gt`Actions for ${{ title: resource.title }}`;
    const moveFailed = gt`Could not move ${{ title: resource.title }}`;
    const blockedByFolder = archived && !resource.archivedAt;
    const blocked = resource.kind === "folder" ? descendantsOf(resource.id, folders) : new Set();
    const destinations = canvasFolderTree(
      folders.filter((folder) => !folder.archivedAt && !blocked.has(folder.id)),
    );
    return (
      <Menu
        {...(anchor
          ? { open: true, onOpenChange: (next: boolean) => !next && setContextMenu(null) }
          : {})}
      >
        {anchor ? null : (
          <MenuTrigger
            render={
              <IconButton label={label} tooltip={label}>
                <MoreHorizontalIcon />
              </IconButton>
            }
          />
        )}
        <MenuPopup {...(anchor ? { anchor, align: "start", side: "bottom", sideOffset: 0 } : {})}>
          <MenuItem onClick={() => open(resource)}>
            {gt({ context: "verb, opens a design canvas or folder" })`Open`}
          </MenuItem>
          {!archived && (
            <MenuItem
              disabled={busy}
              onClick={() => {
                setRenaming(resource);
                setRenameOpen(true);
              }}
            >
              {gt`Rename`}
            </MenuItem>
          )}
          {resource.kind === "work" && (
            <MenuItem
              disabled={busy}
              onClick={() =>
                void action(gt`Could not duplicate ${{ title: resource.title }}`, () =>
                  cache.api.duplicate({
                    workId: resource.id,
                    id: randomUUID(),
                    title: gt`${{ title: resource.title.slice(0, 105) }} (copy)`,
                  }),
                )
              }
            >
              {gt`Duplicate`}
            </MenuItem>
          )}
          {!archived && (
            <MenuSub>
              <MenuSubTrigger disabled={busy}>{gt`Move to`}</MenuSubTrigger>
              <MenuSubPopup>
                <MenuItem
                  disabled={resource.folderId === null}
                  onClick={() => update(resource, moveFailed, { folderId: null })}
                >
                  <PaletteIcon className="size-3.5 opacity-70" />
                  {gt`No folder`}
                </MenuItem>
                {destinations.length > 0 && <MenuSeparator />}
                {destinations.map(({ folder, depth }) => (
                  <MenuItem
                    key={folder.id}
                    data-folder-depth={depth}
                    disabled={resource.folderId === folder.id}
                    style={canvasFolderRowIndent(depth, "calc(var(--spacing) * 2)")}
                    onClick={() => update(resource, moveFailed, { folderId: folder.id })}
                  >
                    <FolderIcon className="size-3.5 opacity-70" />
                    <span className="truncate">{folder.title}</span>
                  </MenuItem>
                ))}
              </MenuSubPopup>
            </MenuSub>
          )}
          {!archived && resource.kind === "work" && (
            <MenuSub>
              <MenuSubTrigger disabled={busy}>{gt`Associated project`}</MenuSubTrigger>
              <MenuSubPopup>
                <MenuRadioGroup
                  value={resource.projectId ?? ""}
                  onValueChange={(value: string) =>
                    update(
                      resource,
                      gt`Could not change the associated project of ${{ title: resource.title }}`,
                      { projectId: (value || null) as ProjectId | null },
                    )
                  }
                >
                  <MenuRadioItem value="">{gt`No project`}</MenuRadioItem>
                  {projects.map((project) => (
                    <MenuRadioItem key={project.id} value={project.id}>
                      <span className="truncate">{project.title}</span>
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuSubPopup>
            </MenuSub>
          )}
          <MenuSeparator />
          <MenuItem
            disabled={busy || blockedByFolder}
            onClick={() =>
              resource.archivedAt
                ? update(resource, gt`Could not restore ${{ title: resource.title }}`, {
                    archived: false,
                  })
                : archive(resource)
            }
          >
            {blockedByFolder
              ? gt`Restore the parent folder first`
              : resource.archivedAt
                ? gt({ context: "unarchive a design canvas" })`Restore`
                : gt({ context: "verb, archive a design canvas" })`Archive`}
          </MenuItem>
        </MenuPopup>
      </Menu>
    );
  };
  const openContextMenu = (resource: Resource) => (event: MouseEvent) => {
    event.preventDefault();
    setContextMenu({ resource, anchor: pointAnchor(event.clientX, event.clientY) });
  };
  /** A work's last change, as the sidebar says it; the full date in a tooltip. */
  const updatedAt = (work: CanvasWorkSummary) => (
    <Tooltip>
      <TooltipTrigger
        render={
          <time
            dateTime={work.updatedAt}
            data-canvas-work-updated=""
            className={cn("tabular-nums", view === "grid" && "relative")}
            onClick={view === "grid" ? () => open(work) : undefined}
          />
        }
      >
        {formatCompactRelativeTime(work.updatedAt, messages)}
      </TooltipTrigger>
      <TooltipPopup side="bottom">
        {formatFullTimestamp(work.updatedAt, timestampFormat)}
      </TooltipPopup>
    </Tooltip>
  );
  const subtitle = (work: CanvasWorkSummary) => (
    <>
      {gt`${plural(
        { count: work.pageCount },
        {
          one: part`${{ count: work.pageCount }} page`,
          other: part`${{ count: work.pageCount }} pages`,
        },
      )}`}
      {" · "}
      {updatedAt(work)}
    </>
  );
  const saveResource = async (fields: CanvasResourceFields) => {
    if (!dialog) return;
    if (dialog.kind === "folder")
      await cache.api.createFolder({
        id: dialog.id,
        title: fields.title,
        folderId: fields.folderId,
      });
    else {
      const work = await cache.api.create({ id: dialog.id, ...fields });
      await navigate({
        to: "/design/$workId",
        params: { workId: work.id },
        search: {
          page: work.pages[0]!.id,
          ...(cache.environmentId ? { env: cache.environmentId } : {}),
        },
      });
    }
    await refreshList();
  };
  const empty = data !== undefined && works.length === 0 && shownFolders.length === 0;
  const emptyTitle = searching
    ? gt`Nothing matches “${{ query: debouncedSearch }}”`
    : archived
      ? gt`Your archive is empty`
      : section === "files" && folderId
        ? gt`This folder is empty`
        : gt`A place for your ideas`;
  const emptyHint = searching
    ? null
    : section === "files" && folderId
      ? gt`Move a canvas here with Move to in its menu.`
      : archived
        ? null
        : gt`Create a canvas, or ask an agent to use Matter Design. Your designs stay here across chats.`;
  const rootLabel = archived ? archiveLabel : filesLabel;
  const title = gt({ context: "sidebar link to Matter Design, the design canvas" })`Design`;

  return (
    <MatterInsetPage
      label={title}
      breadcrumb={
        <div className="flex min-w-0 items-center gap-2">
          <WorkspaceBreadcrumbText className="font-medium">{title}</WorkspaceBreadcrumbText>
          <EnvironmentPicker environmentId={cache.environmentId} />
        </div>
      }
      actions={
        <Button
          size="compact"
          variant="ghost"
          disabled={!connection.supported || connection.disconnected}
          onClick={() => setDialog({ kind: "work", id: randomUUID() })}
        >
          <PlusIcon />
          {gt`New canvas`}
        </Button>
      }
    >
      <div
        className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-stable text-foreground"
        data-canvas-library=""
      >
        {/* Starts at the header's gutter, so the title, tabs and grid share one left edge. */}
        <div className="flex w-full flex-col gap-5 px-(--workspace-gutter-start) pt-6 pb-16">
          <div className="flex flex-wrap items-center gap-3">
            <SegmentedPicker<Section>
              variant="tabs"
              ariaLabel={gt`Library sections`}
              value={section}
              disabled={!connection.supported}
              onValueChange={(next) => goTo(next)}
              options={[
                { value: "recent", label: gt({ context: "recently changed canvases" })`Recent` },
                { value: "files", label: filesLabel },
                { value: "archive", label: archiveLabel },
              ]}
            />
            <div className="ms-auto flex min-w-0 items-center gap-2">
              <div className="w-56 min-w-40 max-w-full">
                <SearchInput
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder={gt({ context: "search field for design canvases" })`Search`}
                  aria-label={gt`Search canvases`}
                />
              </div>
              <SegmentedPicker<View>
                iconOnly
                className="w-fit [&>button]:px-2"
                ariaLabel={gt`Library layout`}
                value={view}
                onValueChange={(next) => {
                  setView(next);
                  writeView(next);
                }}
                options={[
                  {
                    value: "grid",
                    label: gt({ context: "library layout" })`Grid`,
                    icon: <LayoutGridIcon className="size-3.5" />,
                  },
                  {
                    value: "list",
                    label: gt({ context: "library layout" })`List`,
                    icon: <Rows3Icon className="size-3.5" />,
                  },
                ]}
              />
            </div>
          </div>
          {section !== "recent" && !searching && (
            <div className="-mt-1 flex min-h-7 flex-wrap items-center gap-1">
              <nav aria-label={gt`Folder`} className="flex min-w-0 items-center gap-0.5">
                {[null, ...trail].map((folder, index) => {
                  const current = index === trail.length;
                  return (
                    <span key={folder?.id ?? "root"} className="flex min-w-0 items-center gap-0.5">
                      {index > 0 && (
                        <span className="px-0.5 text-xs text-muted-foreground/60">/</span>
                      )}
                      <Button
                        variant={current ? "ghost" : "ghost-muted"}
                        size="compact"
                        aria-current={current ? "page" : undefined}
                        onClick={() => goTo(null, folder?.id ?? null)}
                      >
                        {folder?.title ?? rootLabel}
                      </Button>
                    </span>
                  );
                })}
              </nav>
              {trail.at(-1) && resourceMenu(trail.at(-1)!)}
              {section === "files" && (
                <Button
                  variant="ghost"
                  size="compact"
                  className="ms-auto"
                  disabled={!writable}
                  onClick={() => setDialog({ kind: "folder", id: randomUUID() })}
                >
                  <PlusIcon />
                  {gt`New folder`}
                </Button>
              )}
            </div>
          )}
          {connection.disconnected && data === undefined ? (
            <ComputerUnavailable
              environment={environment}
              offline={gt`It may be asleep. Your designs are safe there.`}
            />
          ) : query.isError || connection.disconnected ? (
            <div
              className="flex items-center gap-3 text-sm text-destructive-foreground"
              role="alert"
            >
              {connection.disconnected
                ? gt`This machine is offline. These are the designs it last sent.`
                : gt`Could not load this canvas.`}
              <Button
                variant="outline"
                size="compact"
                onClick={() =>
                  connection.disconnected && cache.environmentId
                    ? void retryNow(cache.environmentId)
                    : void query.refetch()
                }
              >
                {connection.disconnected ? gt`Try again` : gt`Retry`}
              </Button>
            </div>
          ) : null}
          {!connection.supported && !connection.disconnected && (
            <p className="py-12 text-center text-sm text-muted-foreground" role="status">
              {connection.negotiating
                ? gt`Loading canvas…`
                : gt`Update this machine’s Matter server to use Matter Design.`}
            </p>
          )}
          {data?.unavailableIds.length ? (
            <p className="text-sm text-destructive-foreground" role="alert">
              {gt`${plural({ count: data.unavailableIds.length }, { one: part`Could not read ${{ count: data.unavailableIds.length }} saved resource. Its files have been preserved.`, other: part`Could not read ${{ count: data.unavailableIds.length }} saved resources. Their files have been preserved.` })}`}
            </p>
          ) : null}
          {firstLoad ? (
            <CanvasLibrarySkeleton view={view} label={gt`Loading canvas…`} />
          ) : empty ? (
            <div className="flex flex-col items-center gap-2 py-24 text-center" role="status">
              <PaletteIcon className="mb-1 size-8 text-muted-foreground/50" />
              <h2 className="text-base font-medium">{emptyTitle}</h2>
              {emptyHint && <p className="max-w-sm text-sm text-muted-foreground">{emptyHint}</p>}
            </div>
          ) : view === "grid" ? (
            <>
              {shownFolders.length > 0 && (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(232px,1fr))] gap-5">
                  {shownFolders.map((folder) => (
                    <div
                      key={folder.id}
                      data-canvas-folder={folder.id}
                      className="group/folder-card h-11 rounded-xl border border-border/70 p-1"
                      onContextMenu={openContextMenu(folder)}
                    >
                      <div
                        className={cn(
                          "flex h-full items-center gap-1 rounded-lg pe-1 transition-colors",
                          "group-hover/folder-card:bg-foreground/4",
                        )}
                      >
                        <button
                          type="button"
                          className="flex h-full min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2.5 text-start text-sm font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
                          onClick={() => open(folder)}
                        >
                          <FolderIcon className="size-4 shrink-0 text-muted-foreground" />
                          <span className="truncate">{folder.title}</span>
                        </button>
                        {resourceMenu(folder)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <div className="grid grid-cols-[repeat(auto-fill,minmax(232px,1fr))] gap-5">
                {works.map((work) => (
                  // The thumbnail's button reaches over the whole card; the menu stays its own.
                  <article
                    key={work.id}
                    className="group/work-card relative overflow-hidden rounded-xl border border-border/70 p-1"
                    data-canvas-work={work.id}
                    onContextMenu={openContextMenu(work)}
                  >
                    <button
                      type="button"
                      className="block aspect-[256/168] w-full overflow-hidden rounded-lg text-start outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-1 focus-visible:after:ring-ring focus-visible:after:ring-inset"
                      onClick={() => open(work)}
                      aria-label={gt`Open ${{ title: work.title }}`}
                    >
                      <CanvasPreview work={work} height={168} />
                    </button>
                    <div className="mt-1 flex items-center gap-2 rounded-lg ps-2 pe-1 py-1.5 transition-colors group-hover/work-card:bg-foreground/4">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <h2 className="min-w-0 truncate text-sm font-medium">{work.title}</h2>
                          <WorkAgentIndicator workId={work.id} />
                        </div>
                        <p className="mt-0.5 truncate text-xs text-muted-foreground">
                          {subtitle(work)}
                        </p>
                      </div>
                      <div className="relative">{resourceMenu(work)}</div>
                    </div>
                  </article>
                ))}
              </div>
            </>
          ) : (
            <ul className="-mx-2 flex flex-col" aria-label={title}>
              {[...shownFolders, ...works].map((resource) => (
                <li
                  key={resource.id}
                  {...(resource.kind === "work"
                    ? { "data-canvas-work": resource.id }
                    : { "data-canvas-folder": resource.id })}
                  className={cn("flex items-center gap-3 rounded-lg px-2 py-1.5", TINT)}
                  onContextMenu={openContextMenu(resource)}
                >
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-3 rounded-md text-start outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
                    onClick={() => open(resource)}
                    aria-label={
                      resource.kind === "work" ? gt`Open ${{ title: resource.title }}` : undefined
                    }
                  >
                    <span
                      className={cn(
                        "flex aspect-[256/168] w-16 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border/60",
                        SURFACE,
                      )}
                    >
                      {resource.kind === "work" ? (
                        <CanvasPreview work={resource} height={42} />
                      ) : (
                        <FolderIcon className="size-4 text-muted-foreground" />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="min-w-0 truncate text-sm font-medium">
                          {resource.title}
                        </span>
                        {resource.kind === "work" && <WorkAgentIndicator workId={resource.id} />}
                      </span>
                      {resource.kind === "work" && (
                        <span className="block text-xs text-muted-foreground">
                          {subtitle(resource)}
                        </span>
                      )}
                    </span>
                  </button>
                  {resourceMenu(resource)}
                </li>
              ))}
            </ul>
          )}
          {data && data.total > PAGE_SIZE && (
            <div className="flex items-center justify-center gap-3">
              <Button
                variant="outline"
                size="compact"
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
              >
                {gt`Previous`}
              </Button>
              <span className="text-xs text-muted-foreground tabular-nums">
                {gt`${{ start: offset + 1 }}–${{ end: Math.min(offset + PAGE_SIZE, data.total) }} of ${{ total: data.total }}`}
              </span>
              <Button
                variant="outline"
                size="compact"
                disabled={offset + PAGE_SIZE >= data.total}
                onClick={() => setOffset(offset + PAGE_SIZE)}
              >
                {gt`Next`}
              </Button>
            </div>
          )}
        </div>
      </div>
      {dialog && (
        <CanvasResourceDialog
          key={dialog.id}
          title={dialog.kind === "folder" ? gt`New folder` : gt`New canvas`}
          initial={{
            title: "",
            folderId: section === "files" && !searching ? folderId : null,
            projectId: null,
          }}
          folders={folders.filter((folder) => !folder.archivedAt)}
          work={dialog.kind === "work"}
          onClose={() => setDialog(null)}
          onSave={saveResource}
        />
      )}
      {contextMenu ? resourceMenu(contextMenu.resource, contextMenu.anchor) : null}
      <RenameDialog
        open={renameOpen}
        title={renaming?.kind === "folder" ? gt`Rename folder` : gt`Rename canvas`}
        initialValue={renaming?.title ?? ""}
        maxLength={120}
        onOpenChange={setRenameOpen}
        onSave={async (next) => {
          const resource = renaming;
          if (!resource || next === resource.title) return;
          try {
            await cache.api.update({ id: resource.id, title: next });
          } catch (cause) {
            reportFailure(gt`Could not rename ${{ title: resource.title }}`, cause);
            throw cause;
          }
          await refreshList();
        }}
      />
    </MatterInsetPage>
  );
}
