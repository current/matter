/* oxlint-disable shadcn/no-unknown-classes -- the `mfs-*` classes come from the fork stylesheet matter/sidebar.css, which loads outside Tailwind. */
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { matterCloudChatActions } from "@t3tools/client-runtime/matter/cloud-chats";
import type { MatterCloudChatRef } from "@t3tools/client-runtime/matter/timeline-feed";
import {
  MATTER_MARK_READ_MENU_ID,
  MATTER_MORE_MENU_ID,
  withMatterMarkRead,
} from "@t3tools/client-runtime/matter/thread-menu";
import { AuthOrchestrationOperateScope, type ContextMenuItem } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import {
  ArchiveIcon,
  CheckIcon,
  ChevronRightIcon,
  ClockIcon,
  CloudDownloadIcon,
  CopyIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  EyeOffIcon,
  FolderIcon,
  FolderPlusIcon,
  FolderTreeIcon,
  GitBranchIcon,
  HashIcon,
  LaptopIcon,
  MailIcon,
  MailOpenIcon,
  MessageSquareIcon,
  MessageSquarePlusIcon,
  PinIcon,
  PinOffIcon,
  RefreshCwIcon,
  SettingsIcon,
  SquareIcon,
  SquarePenIcon,
  TextSearchIcon,
  TimerIcon,
  Trash2Icon,
  Undo2Icon,
  UserPlusIcon,
  type LucideIcon,
} from "lucide-react";
import {
  Fragment,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
} from "react";

import { useMatterApiConfig } from "../../../addons/matterApi";
import { contextMenuSourceOf } from "../../../contextMenuSource";
import { useCopyToClipboard } from "../../../hooks/useCopyToClipboard";
import { useProjectPin } from "../../../hooks/useProjectGroupUpdate";
import { useMarkThreadVisited } from "../../../hooks/useThreadActions";
import { useThreadActionMenu } from "../../../hooks/useThreadActionMenu";
import { readThreadShell, useProjects } from "../../../state/entities";
import { readEnvironmentScope } from "../../../state/session";
import { canShareWithGuestAtom } from "../../chat/guestShareAvailability";
import { type ThreadActionMenuId, withMatterHideMenu } from "../../threadActionMenu.logic";
import {
  markCloudChatRead,
  markCloudChatUnread,
  setCloudChatPinned,
} from "../../cloud/cloudChatMarks";
import {
  archiveCloudSession,
  bringBackCloudSession,
  stopCloudSession,
} from "../../cloud/cloudSessionCommands";
import { stackedThreadToast, toastManager } from "../../ui/toast";
import { renderClosingPositioner } from "../../ui/closing-positioner";
import type { MatterThreadItem } from "./matterSidebar.logic";
import type {
  MatterMenuAnchor,
  MatterSidebarModel,
  MatterSidebarRowModel,
  MatterSidebarProject,
} from "./useMatterSidebarModel";

// Upstream's menu builders name icons for the native menu; the popover draws the same glyphs.
const MENU_ICONS: Readonly<Record<string, LucideIcon>> = {
  archive: ArchiveIcon,
  clock: ClockIcon,
  copy: CopyIcon,
  "eye-off": EyeOffIcon,
  folder: FolderIcon,
  "folder-plus": FolderPlusIcon,
  "folder-tree": FolderTreeIcon,
  "git-branch": GitBranchIcon,
  hash: HashIcon,
  mail: MailIcon,
  "mail-open": MailOpenIcon,
  "message-square": MessageSquareIcon,
  "message-square-plus": MessageSquarePlusIcon,
  "cloud-download": CloudDownloadIcon,
  ellipsis: EllipsisIcon,
  "external-link": ExternalLinkIcon,
  "monitor-up": LaptopIcon,
  pencil: SquarePenIcon,
  pin: PinIcon,
  "pin-off": PinOffIcon,
  "refresh-cw": RefreshCwIcon,
  settings: SettingsIcon,
  square: SquareIcon,
  "square-pen": SquarePenIcon,
  "text-search": TextSearchIcon,
  timer: TimerIcon,
  trash: Trash2Icon,
  undo: Undo2Icon,
  "user-plus": UserPlusIcon,
};

type PositionerAnchor = MenuPrimitive.Positioner.Props["anchor"];

function toPositionerAnchor(anchor: MatterMenuAnchor): PositionerAnchor {
  if (anchor instanceof Element) return anchor;
  const { x, y } = anchor;
  return { getBoundingClientRect: () => DOMRect.fromRect({ x, y, width: 0, height: 0 }) };
}

/** Where a row's context menu opens: the pointer, or the row's lower edge from the keyboard. */
export function menuAnchorOf(event: MouseEvent<Element>): MatterMenuAnchor {
  return contextMenuSourceOf(event) === "keyboard"
    ? event.currentTarget
    : { x: event.clientX, y: event.clientY };
}

function MenuEntries<Id extends string>({
  items,
  onSelect,
}: {
  items: ReadonlyArray<ContextMenuItem<Id>>;
  onSelect: (id: Id) => void;
}) {
  const withIcons = items.some((item) => item.icon !== undefined || item.checked !== undefined);
  return items.map((item, index) => {
    const Icon = item.icon === undefined ? undefined : MENU_ICONS[item.icon];
    const lead = !withIcons ? null : item.checked ? (
      <CheckIcon aria-hidden className="mk-menu-check" />
    ) : Icon !== undefined ? (
      <Icon aria-hidden />
    ) : (
      <span className="mk-menu-gap" aria-hidden />
    );
    const separator =
      item.separatorBefore && index > 0 ? (
        <MenuPrimitive.Separator className="mk-menu-sep" />
      ) : null;
    if (item.header) {
      return (
        <Fragment key={item.id}>
          {separator}
          <div className="mk-menu-label">{item.label}</div>
        </Fragment>
      );
    }
    if (item.children !== undefined) {
      return (
        <Fragment key={item.id}>
          {separator}
          <MenuPrimitive.SubmenuRoot>
            <MenuPrimitive.SubmenuTrigger className="mk-menu-item" disabled={item.disabled}>
              {lead}
              <span className="mk-menu-text">{item.label}</span>
              <ChevronRightIcon aria-hidden className="mk-menu-sub" />
            </MenuPrimitive.SubmenuTrigger>
            <MenuPrimitive.Portal>
              <MenuPrimitive.Positioner
                side="inline-end"
                align="start"
                alignOffset={-4}
                sideOffset={2}
                className="z-[130]"
              >
                <MenuPrimitive.Popup
                  data-matter-sidebar-actions=""
                  className="dropdown-glass mk-menu outline-none [-webkit-app-region:no-drag]"
                >
                  <MenuEntries items={item.children} onSelect={onSelect} />
                </MenuPrimitive.Popup>
              </MenuPrimitive.Positioner>
            </MenuPrimitive.Portal>
          </MenuPrimitive.SubmenuRoot>
        </Fragment>
      );
    }
    return (
      <Fragment key={item.id}>
        {separator}
        <MenuPrimitive.Item
          className="mk-menu-item"
          aria-label={item.detail ? item.label : undefined}
          aria-description={item.detail}
          disabled={item.disabled}
          data-destructive={item.destructive ? "" : undefined}
          onClick={() => onSelect(item.id)}
        >
          {lead}
          <span className="mk-menu-text">{item.label}</span>
          {item.detail ? <em>{item.detail}</em> : null}
        </MenuPrimitive.Item>
      </Fragment>
    );
  });
}

/** Draws a native-menu item list as the rail's frosted popover, submenus included. */
function MatterContextMenu<Id extends string>({
  open,
  anchor,
  label,
  items,
  onClose,
  onClosed,
  onSelect,
}: {
  open: boolean;
  anchor: MatterMenuAnchor;
  label: string;
  items: ReadonlyArray<ContextMenuItem<Id>>;
  onClose: () => void;
  onClosed: () => void;
  onSelect: (id: Id) => void;
}) {
  return (
    <MenuPrimitive.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      onOpenChangeComplete={(next) => {
        if (!next) onClosed();
      }}
    >
      <MenuPrimitive.Portal>
        <MenuPrimitive.Positioner
          align="start"
          side="bottom"
          anchor={toPositionerAnchor(anchor)}
          sideOffset={4}
          collisionPadding={{ top: 44, right: 8, bottom: 8, left: 8 }}
          className="z-[130]"
          render={renderClosingPositioner}
        >
          <MenuPrimitive.Popup
            aria-label={label}
            data-matter-sidebar-actions=""
            className="dropdown-glass mk-menu origin-(--transform-origin) outline-none [-webkit-app-region:no-drag]"
          >
            <MenuEntries
              items={items}
              onSelect={(id) => {
                onClose();
                onSelect(id);
              }}
            />
          </MenuPrimitive.Popup>
        </MenuPrimitive.Positioner>
      </MenuPrimitive.Portal>
    </MenuPrimitive.Root>
  );
}

type MatterThreadMenuId =
  | ThreadActionMenuId
  | typeof MATTER_MARK_READ_MENU_ID
  | typeof MATTER_MORE_MENU_ID;

function ThreadMenu({
  model,
  item,
  anchor,
  open,
  onClosed,
}: {
  model: MatterSidebarModel;
  item: MatterThreadItem;
  anchor: MatterMenuAnchor;
  open: boolean;
  onClosed: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const projects = useProjects();
  const markThreadRead = useMarkThreadVisited();
  const canShareWithGuest = useAtomValue(canShareWithGuestAtom(item.ref.environmentId));
  const shell = readThreadShell(item.ref);
  const projectCwd =
    projects.find(
      (project) =>
        project.environmentId === item.ref.environmentId && project.id === shell?.projectId,
    )?.workspaceRoot ?? null;
  const { readMenu } = useThreadActionMenu({
    threadRef: item.ref,
    projectCwd,
    onStartRename: () => model.actions.startRename(item),
    canShareWithGuest,
  });
  const menu = readMenu();
  if (menu === null) return null;
  const upstream: ReadonlyArray<ContextMenuItem<MatterThreadMenuId>> = withMatterHideMenu(
    menu.items,
    m,
  );
  const items = withMatterMarkRead(upstream, item.unread, {
    id: MATTER_MARK_READ_MENU_ID,
    label: gt`Mark as read`,
    icon: "mail",
  });
  return (
    <MatterContextMenu
      open={open}
      anchor={anchor}
      label={gt`Actions for ${{ title: item.title }}`}
      items={items}
      onClose={model.actions.closeMenu}
      onClosed={onClosed}
      onSelect={(id) => {
        if (id === MATTER_MARK_READ_MENU_ID) {
          markThreadRead(item.ref, new Date().toISOString());
          return;
        }
        if (id !== MATTER_MORE_MENU_ID) void menu.run(id);
      }}
    />
  );
}

type CloudMenuId =
  | "rename"
  | "pin"
  | "unpin"
  | "mark-read"
  | "mark-unread"
  | "stop"
  | "bring-back"
  | "open-web"
  | "copy-link"
  | "archive"
  | "unarchive";

/** A cloud chat's menu: what Claude's sessions API and this device can do with it, nothing more. */
function CloudThreadMenu({
  model,
  item,
  cloud,
  anchor,
  open,
  onClosed,
}: {
  model: MatterSidebarModel;
  item: MatterThreadItem;
  cloud: MatterCloudChatRef;
  anchor: MatterMenuAnchor;
  open: boolean;
  onClosed: () => void;
}) {
  const gt = useGT();
  const config = useMatterApiConfig();
  const { copyToClipboard } = useCopyToClipboard<undefined>({
    onCopy: () => toastManager.add({ type: "success", title: gt`Link copied` }),
  });
  const can = matterCloudChatActions(cloud.state);
  const target = { sessionId: cloud.sessionId, instanceId: cloud.instanceId };
  const items: Array<ContextMenuItem<CloudMenuId>> = [];
  if (can.archive) {
    items.push(
      item.pinned
        ? { id: "unpin", label: gt`Unpin`, icon: "pin-off" }
        : { id: "pin", label: gt`Pin`, icon: "pin" },
    );
  }
  items.push(
    item.unread
      ? { id: "mark-read", label: gt`Mark as read`, icon: "mail" }
      : { id: "mark-unread", label: gt`Mark unread`, icon: "mail-open" },
    { id: "rename", label: gt`Rename…`, icon: "pencil" },
  );
  if (can.stop) {
    items.push({
      id: "stop",
      label: gt({ context: "verb, stops the running agent" })`Stop`,
      icon: "square",
      separatorBefore: true,
    });
  }
  if (can.bringBack) {
    items.push({
      id: "bring-back",
      label: gt`Bring it back`,
      icon: "cloud-download",
      separatorBefore: !can.stop,
    });
  }
  items.push(
    {
      id: "open-web",
      label: gt`Open in claude.ai`,
      icon: "external-link",
      separatorBefore: true,
    },
    { id: "copy-link", label: gt`Copy link`, icon: "copy" },
    can.unarchive
      ? {
          id: "unarchive",
          label: gt({ context: "verb, brings back an archived cloud session" })`Unarchive`,
          icon: "undo",
          separatorBefore: true,
        }
      : {
          id: "archive",
          label: gt({ context: "verb, archives a cloud session" })`Archive`,
          icon: "archive",
          separatorBefore: true,
        },
  );
  const archiveCopy = {
    archived: gt`Session archived`,
    unarchived: gt`Session restored`,
    archiveFailed: gt`Couldn't archive the session`,
    unarchiveFailed: gt`Couldn't restore the session`,
  };
  return (
    <MatterContextMenu
      open={open}
      anchor={anchor}
      label={gt`Actions for ${{ title: item.title }}`}
      items={items}
      onClose={model.actions.closeMenu}
      onClosed={onClosed}
      onSelect={(id) => {
        switch (id) {
          case "rename":
            model.actions.startRename(item);
            return;
          case "pin":
          case "unpin":
            setCloudChatPinned(cloud.sessionId, id === "pin");
            return;
          case "mark-read":
            markCloudChatRead(cloud.sessionId, item.activityAt);
            return;
          case "mark-unread":
            markCloudChatUnread(cloud.sessionId);
            return;
          case "stop":
            if (config === null) return;
            void stopCloudSession(config, target, {
              stopFailed: gt`Couldn't stop the session`,
            });
            return;
          case "bring-back":
            bringBackCloudSession({ ...target, projectId: cloud.projectId });
            return;
          case "open-web":
            window.open(cloud.url, "_blank", "noopener,noreferrer");
            return;
          case "copy-link":
            copyToClipboard(cloud.url, undefined);
            return;
          case "archive":
          case "unarchive":
            if (config === null) return;
            void archiveCloudSession(config, target, id === "archive", archiveCopy);
            return;
        }
      }}
    />
  );
}

type ProjectMenuId = "new-thread" | "copy-path" | "pin" | "unpin" | "project-settings";

function ProjectMenu({
  model,
  project,
  anchor,
  open,
  onClosed,
}: {
  model: MatterSidebarModel;
  project: MatterSidebarProject;
  anchor: MatterMenuAnchor;
  open: boolean;
  onClosed: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { canPinProjectGroup, setProjectGroupPinned } = useProjectPin();
  const { copyToClipboard } = useCopyToClipboard<{ path: string }>({
    onError: () =>
      toastManager.add(stackedThreadToast({ type: "error", title: gt`Failed to copy path` })),
  });
  const { group } = project;
  const items: ReadonlyArray<ContextMenuItem<ProjectMenuId>> = [
    { id: "new-thread", label: gt`New thread`, icon: "square-pen" },
    { id: "copy-path", label: gt`Copy path`, icon: "copy" },
    ...(canPinProjectGroup(group)
      ? [
          group.pinned
            ? { id: "unpin" as const, label: gt`Unpin project`, icon: "pin-off" }
            : { id: "pin" as const, label: gt`Pin project`, icon: "pin" },
        ]
      : []),
    {
      id: "project-settings",
      label: gt`Project settings`,
      icon: "settings",
      separatorBefore: true,
    },
  ];
  return (
    <MatterContextMenu
      open={open}
      anchor={anchor}
      label={gt`Actions for ${{ project: project.name }}`}
      items={items}
      onClose={model.actions.closeMenu}
      onClosed={onClosed}
      onSelect={(id) => {
        switch (id) {
          case "new-thread":
            model.actions.newThread(project.key);
            return;
          case "copy-path":
            copyToClipboard(group.workspaceRoot, { path: group.workspaceRoot });
            return;
          case "pin":
          case "unpin":
            setProjectGroupPinned(group, id === "pin");
            return;
          case "project-settings":
            void navigate({ to: "/projects/$projectKey", params: { projectKey: project.key } });
            return;
        }
      }}
    />
  );
}

/**
 * The one thread or project menu every Matter layout opens. It keeps the last menu drawn while
 * the popover plays its exit, then unmounts it so no menu hooks run while nothing is open.
 */
export function MatterSidebarMenus({ model }: { model: MatterSidebarModel }) {
  const [shown, setShown] = useState(model.menu);
  if (model.menu !== null && model.menu !== shown) setShown(model.menu);
  if (shown === null) return null;
  const open = model.menu !== null;
  const onClosed = () => setShown(null);
  if (shown.kind === "thread" && shown.item.cloud != null) {
    return (
      <CloudThreadMenu
        key={shown.item.key}
        model={model}
        item={shown.item}
        cloud={shown.item.cloud}
        anchor={shown.anchor}
        open={open}
        onClosed={onClosed}
      />
    );
  }
  return shown.kind === "thread" ? (
    <ThreadMenu
      key={shown.item.key}
      model={model}
      item={shown.item}
      anchor={shown.anchor}
      open={open}
      onClosed={onClosed}
    />
  ) : (
    <ProjectMenu
      key={shown.project.key}
      model={model}
      project={shown.project}
      anchor={shown.anchor}
      open={open}
      onClosed={onClosed}
    />
  );
}

function canOperate(item: MatterThreadItem) {
  return readEnvironmentScope(item.ref.environmentId, AuthOrchestrationOperateScope);
}

/** F2 or a double-click on a row starts renaming it in place, as in upstream's sidebar. */
export function renameTriggers(model: MatterSidebarRowModel, item: MatterThreadItem) {
  if (item.cloud != null) return {};
  return {
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key !== "F2" || event.target !== event.currentTarget || !canOperate(item)) return;
      event.preventDefault();
      model.actions.startRename(item);
    },
    onDoubleClick: (event: MouseEvent) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (!canOperate(item)) return;
      event.preventDefault();
      model.actions.startRename(item);
    },
  };
}

function RenameInput({ model, item }: { model: MatterSidebarRowModel; item: MatterThreadItem }) {
  const gt = useGT();
  const [title, setTitle] = useState(item.title);
  // Enter and Escape blur the input as it unmounts; that blur must not commit again.
  const settled = useRef(false);
  const finish = (commit: boolean) => {
    if (settled.current) return;
    settled.current = true;
    if (commit) model.actions.commitRename(item, title);
    else model.actions.cancelRename();
  };
  return (
    <input
      autoFocus
      className="mfs-rename"
      value={title}
      dir="auto"
      aria-label={gt`Thread title`}
      onChange={(event) => setTitle(event.currentTarget.value)}
      onFocus={(event) => event.currentTarget.select()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === "Enter") {
          event.preventDefault();
          finish(true);
        } else if (event.key === "Escape") {
          event.preventDefault();
          finish(false);
        }
      }}
      onBlur={() => finish(true)}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.stopPropagation()}
    />
  );
}

/** A row's title, or the field that edits it while the row is being renamed. */
export function MatterRowTitle({
  model,
  item,
  className,
  labelled = true,
  displayTitle,
}: {
  model: MatterSidebarRowModel;
  item: MatterThreadItem;
  className: string;
  /** False when the title is the row's accessible name rather than a copy of its label. */
  labelled?: boolean;
  /** Condensed sidebar label while keeping the full `item.title` for rename and accessibility. */
  displayTitle?: string;
}) {
  if (model.renamingKey === item.key) return <RenameInput model={model} item={item} />;
  return (
    <span className={className} aria-hidden={labelled ? true : undefined}>
      {displayTitle ?? item.title}
    </span>
  );
}

const PINNED_DRAG_TYPE = "application/x-matter-pinned-thread";

/**
 * Drag to reorder inside a Pinned section, written through upstream's pin order keys. Rows from
 * a connection that can't change threads don't drag, and a drop that changes nothing writes
 * nothing.
 */
export function useMatterPinnedDrag(
  model: MatterSidebarModel,
  pinned: ReadonlyArray<MatterThreadItem>,
) {
  const [drag, setDrag] = useState<{
    readonly key: string;
    readonly over: string | null;
    readonly edge: "before" | "after";
  } | null>(null);
  // Cloud chats have no pin order to write.
  const reorderable = pinned.filter((entry) => entry.cloud == null).length;
  return (item: MatterThreadItem) => {
    if (reorderable < 2 || model.renamingKey === item.key) return {};
    if (!pinned.some((entry) => entry.key === item.key)) return {};
    const draggable = item.cloud == null && canOperate(item);
    const dropping = drag !== null && drag.over === item.key && drag.key !== item.key;
    return {
      draggable,
      "data-matter-pinned-drag": "",
      "data-dragging": drag?.key === item.key ? "" : undefined,
      "data-drop": dropping ? drag.edge : undefined,
      onDragStart: (event: DragEvent) => {
        if (!draggable) return;
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData(PINNED_DRAG_TYPE, item.key);
        setDrag({ key: item.key, over: null, edge: "before" });
      },
      onDragOver: (event: DragEvent) => {
        if (drag === null || !event.dataTransfer.types.includes(PINNED_DRAG_TYPE)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        const bounds = event.currentTarget.getBoundingClientRect();
        const edge = event.clientY < bounds.top + bounds.height / 2 ? "before" : "after";
        if (drag.over !== item.key || drag.edge !== edge) {
          setDrag({ ...drag, over: item.key, edge });
        }
      },
      onDrop: (event: DragEvent) => {
        if (drag === null || !event.dataTransfer.types.includes(PINNED_DRAG_TYPE)) return;
        event.preventDefault();
        setDrag(null);
        const current = pinned.map((entry) => entry.key);
        const next = current.filter((key) => key !== drag.key);
        const at = next.indexOf(item.key);
        if (at === -1) return;
        next.splice(drag.edge === "after" ? at + 1 : at, 0, drag.key);
        if (next.every((key, index) => key === current[index])) return;
        model.actions.reorderPinned(next, drag.key);
      },
      onDragEnd: () => setDrag(null),
    };
  };
}
