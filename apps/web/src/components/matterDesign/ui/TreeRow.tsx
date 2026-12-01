import { ChevronRightIcon } from "lucide-react";
import { useRef, type ComponentProps, type DragEvent, type ReactNode } from "react";

import { cn } from "~/lib/utils";

import { Input } from "../../ui/input";

const TREE_ROW_BASE_INDENT_PX = 4;
const TREE_ROW_DEPTH_INDENT_PX = 14;
const TREE_ROW_DISCLOSURE_LANE_PX = 16;

/** Inline-start padding for a row at `depth`, so children sit under their parent's icon. */
export function treeRowIndent(depth: number, step = TREE_ROW_DEPTH_INDENT_PX): number {
  return TREE_ROW_BASE_INDENT_PX + depth * step;
}

const ROW_FOCUS_CLASS_NAME =
  "outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring";
const SECTION_LABEL_CLASS_NAME = "text-xs font-normal text-muted-foreground";

type TreeRowDisclosure = { open: boolean; onToggle: (deep?: boolean) => void };

function DisclosureChevron({ open, className }: { open: boolean; className?: string }) {
  return (
    <ChevronRightIcon
      aria-hidden
      className={cn(
        "transition-transform duration-200 ease-out motion-reduce:transition-none",
        open && "rotate-90",
        className,
      )}
    />
  );
}

/** A 28px tree row with fixed lanes (disclosure, icon, label) and drop lines for reordering. */
export function TreeRow({
  indent,
  selected = false,
  disclosure,
  icon,
  label,
  editor,
  drop = null,
  className,
  style,
  ...props
}: Omit<ComponentProps<"div">, "children"> & {
  indent: number;
  selected?: boolean | undefined;
  /** Omit for rows without a disclosure lane; `null` keeps the lane empty so icons align. */
  disclosure?: TreeRowDisclosure | null | undefined;
  icon?: ReactNode;
  label: ReactNode;
  /** Replaces the label while the row is being renamed. */
  editor?: ReactNode;
  drop?: "before" | "after" | null | undefined;
}) {
  return (
    <div
      {...props}
      className={cn(
        "group/tree-row relative mx-2 flex h-7 shrink-0 cursor-default select-none items-center rounded-md pe-1 text-sm",
        ROW_FOCUS_CLASS_NAME,
        selected
          ? "bg-foreground/7 font-medium text-foreground"
          : "text-foreground/90 hover:bg-foreground/4",
        className,
      )}
      style={{ ...style, paddingInlineStart: indent }}
    >
      {drop ? (
        <span
          aria-hidden
          data-tree-row-drop={drop}
          className={cn(
            "pointer-events-none absolute end-0 z-10 h-0.5 bg-foreground",
            drop === "before" ? "-top-px" : "-bottom-px",
          )}
          style={{
            insetInlineStart: indent + (disclosure === undefined ? 0 : TREE_ROW_DISCLOSURE_LANE_PX),
          }}
        />
      ) : null}
      {disclosure === undefined ? null : (
        <span className="flex h-full w-4 shrink-0 items-center justify-center">
          {disclosure ? (
            <button
              type="button"
              tabIndex={-1}
              aria-hidden
              className="flex size-4 items-center justify-center"
              onClick={(event) => {
                event.stopPropagation();
                disclosure.onToggle(event.altKey);
              }}
              onDoubleClick={(event) => event.stopPropagation()}
            >
              <DisclosureChevron open={disclosure.open} className="size-3 text-muted-foreground" />
            </button>
          ) : null}
        </span>
      )}
      <span
        data-tree-row-icon=""
        className={cn(
          "flex size-4 shrink-0 items-center justify-center",
          selected ? "text-foreground" : "text-muted-foreground",
        )}
      >
        {icon}
      </span>
      {editor ?? (
        <span data-tree-row-label="" className="ms-1.5 min-w-0 flex-1 truncate">
          {label}
        </span>
      )}
    </div>
  );
}

/**
 * Inline rename field for a {@link TreeRow}: Enter or leaving the field saves, Escape cancels.
 * `onDone` runs after Enter or Escape ended the rename, to hand the keyboard on.
 */
export function TreeRowRenameInput({
  defaultValue,
  label,
  maxLength,
  onCommit,
  onCancel,
  onDone,
}: {
  defaultValue: string;
  label: string;
  maxLength?: number | undefined;
  onCommit: (value: string) => void;
  onCancel: () => void;
  onDone?: (() => void) | undefined;
}) {
  // Set once the field has cancelled, so the blur that follows does nothing.
  const cancelled = useRef(false);
  return (
    <Input
      nativeInput
      size="compact"
      autoFocus
      defaultValue={defaultValue}
      aria-label={label}
      maxLength={maxLength}
      className="ms-0.5 min-w-0 flex-1"
      onFocus={(event) => event.currentTarget.select()}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") {
          event.currentTarget.blur();
          onDone?.();
        } else if (event.key === "Escape") {
          cancelled.current = true;
          onCancel();
          onDone?.();
        }
      }}
      onBlur={(event) => {
        if (cancelled.current) return;
        onCommit(event.currentTarget.value);
      }}
    />
  );
}

/** Title row above a group of tree rows ("Pages"), optionally folding it, with trailing actions. */
export function TreeSectionHeader({
  title,
  disclosure,
  children,
}: {
  title: string;
  disclosure?: TreeRowDisclosure | undefined;
  children?: ReactNode;
}) {
  const heading = <h2 className={cn("truncate", SECTION_LABEL_CLASS_NAME)}>{title}</h2>;
  return (
    <div className="flex h-8 shrink-0 items-center justify-between gap-2 px-3">
      {disclosure ? (
        <button
          type="button"
          aria-expanded={disclosure.open}
          className={cn(
            "-ms-1 flex h-6 min-w-0 items-center gap-1 rounded-md px-1 text-start",
            ROW_FOCUS_CLASS_NAME,
          )}
          onClick={() => disclosure.onToggle()}
        >
          {heading}
          <DisclosureChevron open={disclosure.open} className="size-3 text-muted-foreground" />
        </button>
      ) : (
        heading
      )}
      {children}
    </div>
  );
}

/** Drag image for a {@link TreeRow}: a small card with the row's icon and label. */
export function setTreeRowDragImage(event: DragEvent<HTMLElement>) {
  const row = event.currentTarget;
  const ghost = document.createElement("div");
  ghost.className =
    "pointer-events-none fixed -top-96 left-0 flex h-6 items-center gap-1.5 rounded-md border border-border bg-popover ps-1.5 pe-2 text-sm text-popover-foreground shadow-md";
  const icon = row.querySelector("[data-tree-row-icon]")?.cloneNode(true);
  if (icon instanceof HTMLElement) {
    icon.style.color = "var(--muted-foreground)";
    ghost.append(icon);
  }
  const label = document.createElement("span");
  label.className = "whitespace-pre";
  label.textContent = row.querySelector("[data-tree-row-label]")?.textContent ?? "";
  ghost.append(label);
  document.body.append(ghost);
  event.dataTransfer.setDragImage(ghost, 10, 11);
  // The browser snapshots the image when the handler returns.
  setTimeout(() => ghost.remove(), 0);
}
