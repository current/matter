import { useGT } from "gt-react";
import { useRef, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";

import { requestConfirmDialog } from "../../../../confirmDialog";
import { Button } from "../../../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../../ui/dialog";

/** A card narrower than this edits in the large editor from the start. */
const NARROW_CARD_PX = 480;

export interface FieldFocus<F extends string = string> {
  readonly field: F;
  /** A text offset, or the end of the field. */
  readonly caret: number | "end";
}

const cardOf = (inside: Element | null) => inside?.closest("[data-matter-bot-card]") ?? null;

export const isNarrowCard = (inside: Element | null) =>
  (cardOf(inside)?.getBoundingClientRect().width ?? Number.POSITIVE_INFINITY) < NARROW_CARD_PX;

/**
 * A click that should start editing: the main button with no modifier, and not the end of a
 * drag that selected text to copy.
 */
export function isEditClick(event: MouseEvent<HTMLElement>): boolean {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
    return false;
  const selection = event.currentTarget.ownerDocument.getSelection();
  return (
    !selection ||
    selection.isCollapsed ||
    !selection.anchorNode ||
    !event.currentTarget.contains(selection.anchorNode)
  );
}

/** The offset in `element`'s text under the pointer, for the caret of the field that replaces it. */
export function caretOffsetAt(event: MouseEvent<HTMLElement>): number | "end" {
  const element = event.currentTarget;
  const doc = element.ownerDocument;
  let node: Node | null = null;
  let offset = 0;
  if (typeof doc.caretPositionFromPoint === "function") {
    const position = doc.caretPositionFromPoint(event.clientX, event.clientY);
    node = position?.offsetNode ?? null;
    offset = position?.offset ?? 0;
  } else if (typeof doc.caretRangeFromPoint === "function") {
    const range = doc.caretRangeFromPoint(event.clientX, event.clientY);
    node = range?.startContainer ?? null;
    offset = range?.startOffset ?? 0;
  }
  if (!node || !element.contains(node)) return "end";
  const range = doc.createRange();
  range.selectNodeContents(element);
  range.setEnd(node, offset);
  return range.toString().length;
}

type EditableField = HTMLInputElement | HTMLTextAreaElement;

const fieldIn = (scope: ParentNode | null | undefined, field: string) =>
  scope?.querySelector<EditableField>(`[data-mbc-edit-field="${field}"]`) ?? null;

function placeCaret(element: EditableField, caret: number | "end") {
  const at = caret === "end" ? element.value.length : Math.min(caret, element.value.length);
  element.setSelectionRange(at, at);
}

/** Focuses `focus.field` inside `scope` with its caret placed; false when it isn't there. */
export function focusField(scope: ParentNode | null | undefined, focus: FieldFocus): boolean {
  const element = fieldIn(scope, focus.field);
  if (!element) return false;
  element.focus();
  placeCaret(element, focus.caret);
  return true;
}

/** The field `scope` holds focus in, with its caret, so another editor can take over there. */
export function focusedField(scope: Element | null | undefined): FieldFocus | null {
  const active = scope?.ownerDocument.activeElement;
  if (!scope || !active || !scope.contains(active)) return null;
  const field = active.getAttribute("data-mbc-edit-field");
  if (!field || !(active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement))
    return null;
  return { field, caret: active.selectionStart ?? "end" };
}

/** The card's own way back after an edit ends: its Edit button, else nothing in particular. */
export function focusEditStart(inside: Element | null): boolean {
  const start = cardOf(inside)?.querySelector<HTMLElement>("[data-mbc-edit-start]");
  start?.focus();
  return start !== null && start !== undefined;
}

/** Brings the card's footer (Save, Send) into view once editing has grown the card. */
export function revealCardFooter(inside: Element | null) {
  const footer = cardOf(inside)?.querySelector("[data-mbc-footer]");
  if (!footer) return;
  footer.scrollIntoView({ block: "nearest" });
  // The chat's scroller runs under the floating composer and its Scroll to end pill, which
  // would still cover the buttons.
  const composer = footer.ownerDocument.querySelector("[data-chat-composer-form]");
  let scroller = footer.parentElement;
  const scrolls = (element: HTMLElement) =>
    /auto|scroll/.test(getComputedStyle(element).overflowY) &&
    element.scrollHeight > element.clientHeight;
  while (scroller && !scrolls(scroller)) scroller = scroller.parentElement;
  if (!composer || !scroller) return;
  const overlap = footer.getBoundingClientRect().bottom + 48 - composer.getBoundingClientRect().top;
  if (overlap > 0) scroller.scrollBy({ top: overlap });
}

/** Asks before an unsaved edit is thrown away; true when it may go. */
export function confirmDiscardEdit(question: string, discardLabel: string): Promise<boolean> {
  return (
    requestConfirmDialog(question, { variant: "destructive", confirmLabel: discardLabel }) ??
    Promise.resolve(window.confirm(question))
  );
}

/** ⌘↩ or Ctrl+↩ saves; Esc cancels where `cancel` is given (the dialog handles its own Esc). */
export function onDraftEditKey(
  event: KeyboardEvent<HTMLElement>,
  save: () => void,
  cancel?: () => void,
) {
  if (event.nativeEvent.isComposing) return;
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
    event.preventDefault();
    event.stopPropagation();
    save();
  } else if (event.key === "Escape" && cancel) {
    event.preventDefault();
    event.stopPropagation();
    cancel();
  }
}

/**
 * The large editor: the same draft state as the card's inline editor, in a dialog. Closing it
 * (Esc, ×) keeps the edit in the card; Cancel drops it.
 */
export function DraftEditorDialog({
  open,
  title,
  description,
  focus,
  onClose,
  afterClose,
  onCancel,
  onSave,
  onSend,
  problem,
  canSave,
  busy,
  sendLabel,
  children,
}: {
  readonly open: boolean;
  readonly title: string;
  readonly description: string | null;
  /** Where the caret goes when the dialog opens. */
  readonly focus: () => FieldFocus;
  /** Back to the card's inline editor, with the field the dialog had focus in. */
  readonly onClose: (focus: FieldFocus | null) => void;
  /** Moves focus once the dialog has closed; false leaves it to the dialog. */
  readonly afterClose: () => boolean;
  readonly onCancel: () => void;
  readonly onSave: () => void;
  readonly onSend: (() => void) | null;
  readonly problem: string | null;
  readonly canSave: boolean;
  readonly busy: "save" | "send" | null;
  readonly sendLabel: string;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const fields = useRef<HTMLDivElement>(null);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) return;
        onClose(focusedField(fields.current));
      }}
    >
      <DialogPopup
        className="max-w-2xl"
        data-mbc-editor-dialog=""
        initialFocus={() => {
          const wanted = focus();
          const element = fieldIn(fields.current, wanted.field);
          if (!element) return true;
          placeCaret(element, wanted.caret);
          return element;
        }}
        finalFocus={() => !afterClose()}
        onKeyDown={(event) =>
          onDraftEditKey(event, () => {
            if (canSave) onSave();
          })
        }
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        <DialogPanel>
          <div ref={fields} data-mbc-editor="dialog">
            {children}
          </div>
        </DialogPanel>
        <DialogFooter>
          {problem ? (
            <p data-mbc-hint="" data-mbc-dialog-problem="" role="status">
              {problem}
            </p>
          ) : null}
          <Button variant="outline" data-mns-cancel="" disabled={busy !== null} onClick={onCancel}>
            {gt({ context: "button that stops editing a draft" })`Cancel`}
          </Button>
          <Button
            variant={onSend ? "outline" : "default"}
            data-mns-cancel={onSend ? "" : undefined}
            disabled={busy !== null || !canSave}
            aria-busy={busy === "save" || undefined}
            onClick={onSave}
          >
            {gt({ context: "button that saves an edited draft" })`Save`}
          </Button>
          {onSend ? (
            <Button
              disabled={busy !== null || !canSave}
              aria-busy={busy === "send" || undefined}
              onClick={onSend}
            >
              {sendLabel}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
