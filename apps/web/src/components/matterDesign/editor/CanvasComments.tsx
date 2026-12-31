import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  CanvasCommentChangeInput,
  CanvasCommentThread,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { useGT, useMessages } from "gt-react";
import { matterErrorText } from "../../../addons/matterErrorText";
import { Cancel01Icon, MoreHorizontalIcon, ResolveIcon, RestoreIcon, SendIcon } from "../icons";
import { cn, isMacPlatform } from "~/lib/utils";
import { ensureLocalApi } from "~/localApi";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import { Button } from "../../ui/button";
import { Checkbox } from "../../ui/checkbox";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import { IconButton } from "../ui/icon-button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuShortcut, MenuTrigger } from "../../ui/menu";
import { Textarea } from "../../ui/textarea";
import { toastManager } from "../../ui/toast";
import { useCanvasEditorStore } from "../canvasStores";
import { runCanvasWrite, useCanvasCache } from "../canvasWorkCache";
import {
  CANVAS_FLOATING_SURFACE_CLASS_NAME,
  CANVAS_POPOVER_ENTER_CLASS_NAME,
} from "./canvasChrome";
import { canvasId } from "./canvasClipboard";
import { layerLabel } from "./canvasSelection";
import { useCanvasEditor, type CanvasEditorApi } from "./CanvasEditorContext";
import { CANVAS_PIN_ANCHOR_ATTRIBUTE, scheduleCommentPinClearance } from "./canvasPinPlacement";
import { animateCanvasCamera } from "./useCanvasCamera";
import {
  COMMENT_PIN_SIZE as PIN,
  CommentAvatar,
  CommentMeta,
  CommentPin,
  commentUserInitial,
} from "./CommentPin";

type Rect = { x: number; y: number; width: number; height: number };
type Pending = { frameId: string; layerId: string | null; x: number; y: number };
type CommentOperation = CanvasCommentChangeInput["operation"];

/** Gap between a pin and the card that opens beside it. */
const CARD_GAP = 8;
/** How far inside its layer's edges a pin stays (world pixels). */
const PIN_INSET = 2;
/** Width of an open thread card (`w-68`). */
const THREAD_CARD_WIDTH = 272;

/** A world point on screen, through the camera variables the viewport keeps up to date. */
const pinStyle = (point: { x: number; y: number }): CSSProperties => ({
  left: `calc(var(--canvas-x, 0px) + ${point.x}px * var(--canvas-zoom, 1))`,
  top: `calc(var(--canvas-y, 0px) + ${point.y}px * var(--canvas-zoom, 1))`,
});

/**
 * Comment pins: anchored to a layer, so a pin follows the layer it points at.
 * Boxes are in world pixels, so pins follow a pan or zoom without a render.
 */
export function CanvasCommentLayer({
  frameRect,
  layerRect,
  pending,
  onPendingDone,
}: {
  frameRect: (frameId: string) => Rect | null;
  layerRect: (frameId: string, layerId: string) => Rect | null;
  pending: Pending | null;
  onPendingDone: () => void;
}) {
  const editor = useCanvasEditor();
  const { page, activeCommentId, openComment } = editor;
  const userInitial = commentUserInitial();
  // ⇧C hides every comment on the canvas.
  const hidden = useCanvasEditorStore((state) => state.commentsHidden);
  // A pin stays inside its layer (a little in from the edges) when the layer shrinks.
  const pinPoint = (anchor: Pending | CanvasCommentThread) => {
    const base =
      (anchor.layerId ? layerRect(anchor.frameId, anchor.layerId) : null) ??
      frameRect(anchor.frameId);
    if (!base) return null;
    const clamp = (value: number, size: number) =>
      size <= PIN_INSET * 2 ? size / 2 : Math.min(size - PIN_INSET, Math.max(PIN_INSET, value));
    return { x: base.x + clamp(anchor.x, base.width), y: base.y + clamp(anchor.y, base.height) };
  };
  const threads = page.comments.filter(
    (thread) => thread.status === "open" || thread.id === activeCommentId,
  );
  const pendingPoint = pending ? pinPoint(pending) : null;
  // Pins that land on the selection's size badge step aside (canvasPinPlacement).
  const layer = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- nudges pins off the selection badge, which lives in the viewport's DOM
  useLayoutEffect(() => {
    scheduleCommentPinClearance(
      layer.current?.closest<HTMLElement>("[data-canvas-viewport]") ?? null,
    );
  });
  if (hidden) return null;
  const anchor = { [CANVAS_PIN_ANCHOR_ATTRIBUTE]: "" };
  return (
    <div ref={layer} className="pointer-events-none absolute inset-0" data-canvas-comments="">
      {threads.map((thread) => {
        const point = pinPoint(thread);
        if (!point) return null;
        const active = thread.id === activeCommentId;
        const first = thread.messages[0]!;
        return (
          <div
            key={thread.id}
            {...anchor}
            className={cn("absolute", active && "z-10")}
            style={pinStyle(point)}
          >
            <CommentPin
              thread={thread}
              author={first.author}
              userInitial={userInitial}
              active={active}
              unread={isCommentUnread(thread)}
              label={first.text}
              onClick={() => {
                if (pending) onPendingDone();
                openComment(active ? null : { threadId: thread.id });
              }}
            />
            {active && (
              <CommentThreadCard
                thread={thread}
                userInitial={userInitial}
                onClose={() => openComment(null)}
              />
            )}
          </div>
        );
      })}
      {/* A read-only work takes no new comments (the server refuses them). */}
      {pending && pendingPoint && !editor.readOnly && (
        <div className="absolute z-10" style={pinStyle(pendingPoint)}>
          <CommentPin author={{ kind: "user" }} userInitial={userInitial} />
          <NewCommentComposer pending={pending} onDone={onPendingDone} />
        </div>
      )}
    </div>
  );
}

/** Comment changes shared by the canvas cards and the comments list. */
export function useCanvasCommentActions() {
  const gt = useGT();
  const editor = useCanvasEditor();
  const cache = useCanvasCache();
  const fail = (cause: unknown) =>
    toastManager.add({
      type: "error",
      title: gt`Could not save the change. Retry before leaving.`,
      description: matterErrorText(cause),
    });
  /** Saves one change and publishes the new work; throws on failure. */
  const change = async (operation: CommentOperation) => {
    await runCanvasWrite(cache, editor.work.id, () =>
      cache.api.changeComments({
        workId: editor.work.id,
        pageId: editor.page.id,
        operation,
      }),
    );
  };
  /** Saves one change, reporting a failure in a toast; resolves whether it was saved. */
  const run = async (operation: CommentOperation) => {
    try {
      await change(operation);
      return true;
    } catch (cause) {
      fail(cause);
      return false;
    }
  };
  const setStatus = (thread: CanvasCommentThread, status: "open" | "resolved") =>
    run({ type: "set_status", threadId: thread.id, status });
  return {
    change,
    run,
    fail,
    editMessage: (thread: CanvasCommentThread, messageId: string, text: string) =>
      run({ type: "edit_message", threadId: thread.id, messageId, text }),
    /** Deletes one reply after a confirmation. */
    deleteMessage: async (thread: CanvasCommentThread, messageId: string) => {
      if (
        !(await ensureLocalApi().dialogs.confirm(gt`Delete this message? This cannot be undone.`))
      )
        return false;
      return run({ type: "delete_message", threadId: thread.id, messageId });
    },
    markRead: (thread: CanvasCommentThread) => run({ type: "mark_read", threadId: thread.id }),
    /** Sends the thread as it stands to the chat, writing no message. */
    askAgent: async (thread: CanvasCommentThread, chat: ThreadId) => {
      if (!(await run({ type: "ask_agent", threadId: thread.id, askChat: chat }))) return false;
      editor.onAgentAsked?.(chat);
      return true;
    },
    reopen: (thread: CanvasCommentThread) => setStatus(thread, "open"),
    /** Resolves a thread and offers an Undo for 8 seconds. */
    resolve: async (thread: CanvasCommentThread) => {
      if (!(await setStatus(thread, "resolved"))) return false;
      toastManager.add({
        title: gt`Comment resolved`,
        timeout: 8000,
        actionProps: {
          children: gt`Undo`,
          onClick: () => void setStatus(thread, "open"),
        },
      });
      return true;
    },
    /** Deletes a thread after the same native confirmation "Delete page" asks for. */
    remove: async (thread: CanvasCommentThread) => {
      if (
        !(await ensureLocalApi().dialogs.confirm(
          gt`Delete this comment thread? This cannot be undone.`,
        ))
      )
        return false;
      return run({ type: "delete", threadId: thread.id });
    },
  };
}

/** What a thread is pinned to: its layer's name, else its frame's title. */
export function canvasCommentTarget(editor: CanvasEditorApi, thread: CanvasCommentThread) {
  const frameTitle = editor.frame(thread.frameId)?.title ?? "frame";
  const index = editor.layers(thread.frameId);
  return thread.layerId && index?.nodes.has(thread.layerId)
    ? layerLabel(index, thread.layerId)
    : frameTitle;
}

/** Unread state is per thread: a reply by someone else since the user last read it. */
export const isCommentUnread = (thread: CanvasCommentThread) =>
  thread.messages.some(
    (message) => message.author.kind === "agent" && message.createdAt > (thread.readAt ?? ""),
  );

/** Asks before unsent comment text is thrown away; resolves whether to go ahead. */
async function confirmDiscard(text: string, question: string) {
  if (!text.trim()) return true;
  return ensureLocalApi().dialogs.confirm(question);
}

/**
 * The chat "Ask the agent" sends to: the one beside the canvas, else the chat last used on this
 * page, else the work's last chat. Null when the work has no chat to ask.
 */
function canvasAskChat(editor: CanvasEditorApi): ThreadId | null {
  if (editor.threadId) return editor.threadId;
  const chats = editor.work.chats.toSorted((a, b) => b.usedAt.localeCompare(a.usedAt));
  return (chats.find((chat) => chat.pageId === editor.page.id) ?? chats[0])?.threadId ?? null;
}

/**
 * Opens a thread and pans the canvas when its pin is out of view, leaving room for the card
 * that opens to the right of the pin.
 */
export function revealCanvasComment(editor: CanvasEditorApi, thread: CanvasCommentThread) {
  editor.openComment({ threadId: thread.id });
  const frame = editor.frame(thread.frameId);
  // A frame away from the camera may not hold its layers yet; the pin's layer is measured.
  editor.buildFrame(thread.frameId);
  const root = editor.elementFor({ kind: "frame", frameId: thread.frameId });
  if (!frame || !root) return;
  const owner = root.getRootNode();
  const host = owner instanceof ShadowRoot ? owner.host : root;
  const element = host.closest<HTMLElement>("[data-canvas-viewport]");
  if (!element) return;
  const { x, y, zoom } = editor.camera.get();
  const layer = thread.layerId
    ? editor.elementFor({ kind: "layer", frameId: thread.frameId, layerId: thread.layerId })
    : null;
  let anchorX = frame.x + thread.x;
  let anchorY = frame.y + thread.y;
  if (layer) {
    const box = layer.getBoundingClientRect();
    const origin = root.getBoundingClientRect();
    anchorX += (box.left - origin.left) / zoom;
    anchorY += (box.top - origin.top) / zoom;
  }
  const width = element.clientWidth;
  const height = element.clientHeight;
  const screenX = x + anchorX * zoom;
  const screenY = y + anchorY * zoom;
  const cardRoom = THREAD_CARD_WIDTH + PIN + CARD_GAP;
  if (
    screenX >= PIN &&
    screenX <= width - cardRoom &&
    screenY >= PIN * 2 &&
    screenY <= height - PIN
  )
    return;
  // The camera centres on the pin; the move is animated like the other camera commands.
  animateCanvasCamera(
    editor.camera,
    {
      zoom,
      x: Math.max(PIN, (width - cardRoom) / 2) - anchorX * zoom,
      y: height / 2 - anchorY * zoom,
    },
    editor.setViewport,
  );
}

/**
 * Closes a comment card on Escape, and on a press on the canvas outside it and its pin.
 * Presses in panels, menus, dialogs and toasts leave it open.
 */
function useCommentDismiss(
  ref: RefObject<HTMLElement | null>,
  { onEscape, onOutsidePress }: { onEscape: () => void; onOutsidePress: () => void },
) {
  const escape = useEffectEvent(onEscape);
  const outside = useEffectEvent(onOutsidePress);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for presses and Escape on the document to dismiss the card
  useEffect(() => {
    const within = (target: Element) =>
      ref.current?.contains(target) === true ||
      target.closest("[data-canvas-comment-pin]") !== null;
    const press = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element) || within(target)) return;
      if (target.closest("[data-canvas-viewport]")) outside();
    };
    const key = (event: globalThis.KeyboardEvent) => {
      const target = event.target;
      if (event.key !== "Escape" || event.isComposing || !(target instanceof Element)) return;
      // An open "…" menu closes first.
      if (target.closest('[role="menu"]')) return;
      if (within(target) || target.closest("[data-canvas-viewport]")) escape();
    };
    document.addEventListener("pointerdown", press, true);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", press, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [ref]);
}

/**
 * The floating surface of a comment card, positioned beside its pin. Pointer, key and wheel
 * input stays with the card instead of reaching the canvas underneath. When the card goes while
 * it holds the focus (Escape, Close, Resolve, a sent comment), the canvas takes the keyboard
 * back, so single-key shortcuts keep working; focus the user moved elsewhere stays there.
 */
function CommentSurface({
  label,
  className,
  style,
  onEscape,
  onOutsidePress,
  children,
}: {
  label: string;
  className?: string;
  style: CSSProperties;
  onEscape: () => void;
  onOutsidePress: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useCommentDismiss(ref, { onEscape, onOutsidePress });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a non-passive wheel listener so the card scrolls instead of zooming the canvas
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    // The canvas zooms on wheel; here it scrolls the card (and pinch never zooms the page).
    const wheel = (event: WheelEvent) => {
      event.stopPropagation();
      if (event.ctrlKey || event.metaKey) event.preventDefault();
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands focus back to the canvas when the card unmounts
  useLayoutEffect(() => {
    const element = ref.current;
    const viewport = element?.closest<HTMLElement>("[data-canvas-viewport]") ?? null;
    // Runs while the card is still in the document, before it takes the focus with it.
    return () => {
      const active = document.activeElement;
      if (!element || !viewport) return;
      if (active === null || active === document.body || element.contains(active))
        viewport.focus({ preventScroll: true });
    };
  }, []);
  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={label}
      data-canvas-ui=""
      className={cn(
        // The app's popover, filled solid: the card floats over the user's design, whose
        // colors would otherwise show through.
        CANVAS_FLOATING_SURFACE_CLASS_NAME,
        // It opens as the app's popovers do (reduced motion: at once).
        CANVAS_POPOVER_ENTER_CLASS_NAME,
        "pointer-events-auto absolute flex text-xs [--app-overlay-surface:var(--popover)]",
        className,
      )}
      style={style}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        // Canvas shortcuts must not fire from the card; Escape still reaches open menus.
        if (event.key !== "Escape") event.stopPropagation();
      }}
    >
      {children}
    </div>
  );
}

/** A one-line field that grows with its text, without a box of its own. */
const COMMENT_FIELD_CLASS_NAME =
  "field-sizing-content max-h-32 min-w-0 flex-1 resize-none bg-transparent py-0.5 text-xs outline-none placeholder:text-muted-foreground";

/** Enter sends, Mod+Enter sends and asks the agent, Shift+Enter breaks the line. */
function onCommentFieldKeyDown(
  event: KeyboardEvent<HTMLTextAreaElement>,
  submit: (ask: boolean) => void,
) {
  if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
  event.preventDefault();
  submit(isMacPlatform(navigator.platform) ? event.metaKey : event.ctrlKey);
}

/** Send, as the chat composer draws it (colours in matter/design-editor.css). */
function SendButton({
  label,
  disabled,
  onClick,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={label}
            data-canvas-comment-send=""
            disabled={disabled}
            onClick={onClick}
            className="flex size-6 shrink-0 items-center justify-center rounded-full outline-none transition-[background-color,transform] duration-120 ease-out focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:scale-92 disabled:pointer-events-none"
          />
        }
      >
        <SendIcon aria-hidden="true" className="size-3.5 shrink-0" />
      </TooltipTrigger>
      <TooltipPopup side="top">{label}</TooltipPopup>
    </Tooltip>
  );
}

/** "Ask the agent": the comment also goes to the linked chat, which runs on it. */
function AskAgentToggle({
  checked,
  disabled,
  onChange,
}: {
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  const gt = useGT();
  return (
    <label className="flex shrink-0 cursor-default items-center gap-1.5 text-xs text-muted-foreground select-none">
      <Checkbox
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => onChange(next === true)}
      />
      {gt`Ask the agent`}
    </label>
  );
}

/** The comment bubble: one line beside the pending pin, with Ask agent and send. */
function NewCommentComposer({ pending, onDone }: { pending: Pending; onDone: () => void }) {
  const gt = useGT();
  const editor = useCanvasEditor();
  const { change, fail } = useCanvasCommentActions();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const chat = canvasAskChat(editor);
  const [asking, setAsking] = useState(false);
  const submit = async (ask: boolean) => {
    const value = text.trim();
    if (!value || busy || (ask && !chat)) return;
    setBusy(true);
    const threadId = canvasId("comment");
    try {
      await change({
        type: "create",
        threadId,
        messageId: canvasId("message"),
        frameId: pending.frameId,
        layerId: pending.layerId,
        x: Math.round(pending.x),
        y: Math.round(pending.y),
        text: value,
        ...(ask && chat ? { askChat: chat } : {}),
      });
      if (ask && chat) editor.onAgentAsked?.(chat);
      editor.openComment({ threadId });
      onDone();
    } catch (cause) {
      fail(cause);
    }
    setBusy(false);
  };
  const empty = !text.trim();
  return (
    <CommentSurface
      label={gt`Comment`}
      // As wide as the text, so a short comment stays one line.
      className="min-h-9 w-max max-w-104 min-w-72 origin-left items-center gap-1.5 rounded-bl-sm py-1.25 ps-3 pe-1.25"
      // Vertically centred on the pin.
      style={{ left: PIN + CARD_GAP, top: -PIN - 5 }}
      // Unsent text asks first ("Discard changes?").
      onEscape={() =>
        void confirmDiscard(text, gt`Discard changes?`).then((discard) => {
          if (discard) onDone();
        })
      }
      // A click away drops an empty comment; a written one stays until Escape or a new spot.
      onOutsidePress={() => {
        if (!text.trim()) onDone();
      }}
    >
      <textarea
        autoFocus
        rows={1}
        value={text}
        placeholder={gt`Add a comment`}
        className={COMMENT_FIELD_CLASS_NAME}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => onCommentFieldKeyDown(event, (ask) => void submit(ask || asking))}
      />
      {chat && <AskAgentToggle checked={asking} disabled={busy} onChange={setAsking} />}
      <SendButton label={gt`Post`} disabled={empty || busy} onClick={() => void submit(asking)} />
    </CommentSurface>
  );
}

function CommentThreadCard({
  thread,
  userInitial,
  onClose,
}: {
  thread: CanvasCommentThread;
  userInitial: string | null;
  onClose: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const editor = useCanvasEditor();
  const actions = useCanvasCommentActions();
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const open = thread.status === "open";
  // Opening a thread reads it.
  const unread = isCommentUnread(thread);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- marks the thread read on the server when it opens with unread replies
  useEffect(() => {
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- once per opening, and again only when a new reply arrives
    if (unread && !editor.readOnly) void actions.markRead(thread);
  }, [thread.id, unread]);
  const close = () =>
    void confirmDiscard(editing ? editing.text : reply, gt`Discard changes?`).then((discard) => {
      if (discard) onClose();
    });
  // An archived work is read only: the thread can be read, not changed (the server refuses).
  const writable = !editor.readOnly;
  const chat = canvasAskChat(editor);
  const canAsk = chat !== null && open && writable;
  const [asking, setAsking] = useState(false);
  const title = canvasCommentTarget(editor, thread);
  const send = async (withAgent: boolean) => {
    const text = reply.trim();
    if (busy || (withAgent ? !canAsk : !text)) return;
    const post = async () => {
      if (!text) {
        if (chat) await actions.askAgent(thread, chat);
        return;
      }
      const saved = await actions.run({
        type: "reply",
        threadId: thread.id,
        messageId: canvasId("message"),
        text,
        ...(withAgent && chat ? { askChat: chat } : {}),
      });
      if (!saved) return;
      setReply("");
      if (withAgent && chat) editor.onAgentAsked?.(chat);
    };
    setBusy(true);
    await post().finally(() => setBusy(false));
  };
  const mac = isMacPlatform(navigator.platform);
  return (
    <CommentSurface
      label={title}
      className="w-68 origin-top-left flex-col"
      style={{ left: PIN + CARD_GAP, top: -PIN }}
      onEscape={close}
      onOutsidePress={close}
    >
      <div className="flex h-8 shrink-0 items-center gap-0.5 border-b border-border ps-3 pe-1">
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">{title}</span>
        {!writable ? null : open ? (
          <IconButton
            label={gt`Resolve`}
            tooltip={gt`Resolve`}
            onClick={() =>
              void actions.resolve(thread).then((resolved) => {
                if (resolved) onClose();
              })
            }
          >
            <ResolveIcon className="size-3.5" />
          </IconButton>
        ) : (
          <IconButton
            label={gt`Reopen`}
            tooltip={gt`Reopen`}
            onClick={() => void actions.reopen(thread)}
          >
            <RestoreIcon className="size-3.5" />
          </IconButton>
        )}
        {writable && (
          <Menu>
            <MenuTrigger
              render={
                <IconButton label={gt`More`} tooltip={gt`More`}>
                  <MoreHorizontalIcon className="size-3.5" />
                </IconButton>
              }
            >
              <MoreHorizontalIcon className="size-3.5" />
            </MenuTrigger>
            <MenuPopup align="start">
              {canAsk && (
                <>
                  <MenuItem onClick={() => void send(true)}>
                    {gt`Ask agent`}
                    <MenuShortcut>{mac ? "⌘↵" : "Ctrl ↵"}</MenuShortcut>
                  </MenuItem>
                  <MenuSeparator />
                </>
              )}
              <MenuItem
                variant="destructive"
                onClick={() =>
                  void actions.remove(thread).then((removed) => {
                    if (removed) onClose();
                  })
                }
              >
                {gt`Delete`}
              </MenuItem>
            </MenuPopup>
          </Menu>
        )}
        <IconButton label={gt`Close`} tooltip={gt`Close`} onClick={close}>
          <Cancel01Icon className="size-3.5" />
        </IconButton>
      </div>
      <ol className="flex max-h-64 flex-col gap-3 overflow-y-auto p-3">
        {thread.messages.map((message, at) => (
          <li key={message.id} className="group/message flex gap-2">
            <CommentAvatar author={message.author} userInitial={userInitial} shape="circle" />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <div className="flex min-w-0 items-center gap-1">
                <span className="min-w-0 flex-1">
                  <CommentMeta author={message.author} createdAt={message.createdAt} />
                </span>
                {/* Each message has Edit and Delete, for its author. */}
                {message.author.kind === "user" && writable && editing?.id !== message.id && (
                  <span className="flex opacity-0 group-hover/message:opacity-100 focus-within:opacity-100 has-data-popup-open:opacity-100">
                    <Menu>
                      <MenuTrigger
                        render={
                          <IconButton label={gt`Message actions`} tooltip={gt`Message actions`}>
                            <MoreHorizontalIcon className="size-3" strokeWidth={2} />
                          </IconButton>
                        }
                      >
                        <MoreHorizontalIcon className="size-3" strokeWidth={2} />
                      </MenuTrigger>
                      <MenuPopup align="end">
                        <MenuItem
                          onClick={() => setEditing({ id: message.id, text: message.text })}
                        >
                          {gt`Edit`}
                        </MenuItem>
                        <MenuItem
                          variant="destructive"
                          onClick={() =>
                            void (at === 0
                              ? actions.remove(thread).then((removed) => {
                                  if (removed) onClose();
                                })
                              : actions.deleteMessage(thread, message.id))
                          }
                        >
                          {gt`Delete`}
                        </MenuItem>
                      </MenuPopup>
                    </Menu>
                  </span>
                )}
              </div>
              {editing?.id === message.id ? (
                <div className="flex flex-col gap-1.5">
                  <Textarea
                    autoFocus
                    rows={2}
                    value={editing.text}
                    aria-label={gt`Edit`}
                    onChange={(event) => setEditing({ id: message.id, text: event.target.value })}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        event.stopPropagation();
                        setEditing(null);
                      }
                    }}
                  />
                  <div className="flex justify-end gap-1">
                    <Button variant="ghost" size="xs" onClick={() => setEditing(null)}>
                      {gt`Cancel`}
                    </Button>
                    <Button
                      size="xs"
                      disabled={!editing.text.trim() || editing.text.trim() === message.text}
                      onClick={() =>
                        void actions
                          .editMessage(thread, message.id, editing.text.trim())
                          .then((saved) => {
                            if (saved) setEditing(null);
                          })
                      }
                    >
                      {gt`Save`}
                    </Button>
                  </div>
                </div>
              ) : (
                <p className="text-xs break-words whitespace-pre-wrap text-foreground">
                  {message.text}
                </p>
              )}
            </div>
          </li>
        ))}
      </ol>
      {thread.askedAt && (
        <p className="px-3 pb-2 text-2xs text-muted-foreground">
          {gt`Sent to the agent`}
          {` · ${formatRelativeTimeLabel(thread.askedAt, messages)}`}
        </p>
      )}
      {writable && (
        <div className="border-t border-border p-2">
          {/* A boxed field like the app's inputs, holding Ask the agent and send. */}
          <div className="flex items-center gap-1.5 rounded-lg border border-input bg-background py-1 ps-2.5 pe-1 shadow-xs/5 transition-colors focus-within:border-ring dark:bg-input/32">
            <textarea
              rows={1}
              value={reply}
              placeholder={gt`Reply`}
              className={COMMENT_FIELD_CLASS_NAME}
              onChange={(event) => setReply(event.target.value)}
              onKeyDown={(event) =>
                onCommentFieldKeyDown(event, (withAgent) => void send(withAgent || asking))
              }
            />
            {canAsk && <AskAgentToggle checked={asking} disabled={busy} onChange={setAsking} />}
            {/* Ticked with nothing written, it sends the thread as it stands, as ⌘↵ does. */}
            <SendButton
              label={asking && canAsk && !reply.trim() ? gt`Ask agent` : gt`Reply`}
              disabled={busy || (asking && canAsk ? false : !reply.trim())}
              onClick={() => void send(asking)}
            />
          </div>
        </div>
      )}
    </CommentSurface>
  );
}
