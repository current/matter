import { compactAge } from "@t3tools/client-runtime/matter/timeline-feed";
import { useGT } from "gt-react";
import { PlusIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useMatterPresence, type MatterPresencePhase } from "../../lib/matterPresence";
import { measureShimmer } from "../../lib/matterShimmer";
import { cn } from "../../lib/utils";
import { observeVisibleAnimation } from "../../lib/visibleAnimation";
import { MatterInsetPage } from "../MatterInsetPage";
import { MatterLiveText } from "./MatterLiveText";
import { PullRequestSearchInput } from "../pullRequest/PullRequestListFilters";
import {
  PULL_REQUEST_PAGE_ROW_CLASS,
  PULL_REQUEST_ROW_CLASS,
} from "../pullRequest/PullRequestListRow";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { MatterContentUnavailableGlyph } from "./nativeMac/MatterContentUnavailableGlyph";

export interface MatterSessionListItem {
  readonly key: string;
  readonly title: string;
  readonly state: "needs" | "running" | "failed" | "done";
  readonly stateLabel: string;
  readonly meta: string | null;
  readonly updatedAt: string;
  readonly unread: boolean;
  readonly open: () => void;
}

const DOT: Readonly<Record<MatterSessionListItem["state"], string>> = {
  needs: "bg-warning",
  running: "bg-success",
  failed: "bg-destructive",
  done: "",
};

const INK: Readonly<Record<MatterSessionListItem["state"], string>> = {
  needs: "text-warning-foreground font-medium",
  running: "text-success-foreground/70 [--matter-shimmer-glint:var(--success-foreground)]",
  failed: "text-destructive-foreground",
  done: "text-muted-foreground",
};

const OPEN_EASING = "cubic-bezier(0.32, 0.72, 0, 1)";
const POP_EASING = "cubic-bezier(0.3, 1.4, 0.6, 1)";
const LEAVE_EASING = "cubic-bezier(0.4, 0, 1, 1)";
const LEAVE_OPACITY_EASING = "cubic-bezier(0.6, 0, 0.6, 0.95)";

function foldBezierX(s: number): number {
  const u = 1 - s;
  return 3 * 0.32 * s * u * u + s * s * s;
}

function foldBezierY(s: number): number {
  const u = 1 - s;
  return 3 * 0.72 * s * u * u + 3 * s * s * u + s * s * s;
}

function solveFold(fn: (s: number) => number, target: number): number {
  if (target <= 0) return 0;
  if (target >= 1) return 1;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) * 0.5;
    if (fn(mid) < target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) * 0.5;
}

function invertEaseFold(value: number): number {
  return foldBezierX(solveFold(foldBezierY, value));
}

interface PendingSessionMotion {
  readonly phase: "enter" | "exit";
  readonly openFraction: number;
  readonly opacity: number;
  readonly scale: string;
  readonly translate: string;
}

const pendingSessionMotion = new WeakMap<Element, PendingSessionMotion>();

function readOpenFraction(animation: Animation, phase: "enter" | "exit"): number {
  if (animation.playState !== "running") return phase === "enter" ? 1 : 0;
  const timing = animation.effect?.getComputedTiming();
  if (timing === undefined) return phase === "enter" ? 1 : 0;
  if (typeof timing.progress === "number") {
    // KeyframeEffect applies OPEN_EASING on the effect itself, so computed progress is already eased.
    const eased = Math.min(1, Math.max(0, timing.progress));
    return phase === "enter" ? eased : 1 - eased;
  }
  return phase === "enter" ? 0 : 1;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** Animates a session row in/out with the shared presence timings without requiring a stylesheet. */
function animateSessionRowPresence(
  row: HTMLDivElement,
  phase: "enter" | "exit",
  onDone: () => void,
): () => void {
  const pending = pendingSessionMotion.get(row);
  pendingSessionMotion.delete(row);
  const height = row.offsetHeight;
  if (prefersReducedMotion() || typeof row.animate !== "function" || height <= 0) {
    onDone();
    return () => {};
  }
  const style = getComputedStyle(row);
  const button = row.firstElementChild instanceof HTMLElement ? row.firstElementChild : null;
  const animations: Animation[] = [];
  let containerAnim: Animation | null = null;
  let cancelled = false;
  let finished = false;
  const reversed = pending !== undefined && pending.phase !== phase;

  const cleanup = () => {
    cancelled = true;
    if (!finished && containerAnim !== null) {
      const btnStyle = button ? getComputedStyle(button) : null;
      pendingSessionMotion.set(row, {
        phase,
        openFraction: readOpenFraction(containerAnim, phase),
        opacity: btnStyle ? Number(btnStyle.opacity) : 1,
        scale: btnStyle && btnStyle.scale !== "none" ? btnStyle.scale : "1",
        translate: btnStyle && btnStyle.translate !== "none" ? btnStyle.translate : "0px 0px",
      });
    }
    for (const animation of animations) animation.cancel();
    row.style.overflow = "";
    row.style.pointerEvents = "";
    if (button) button.style.transformOrigin = "";
  };

  if (button) button.style.transformOrigin = "left center";

  if (phase === "enter") {
    const marginBottom = Number.parseFloat(style.marginBottom) || 0;
    const open = row.animate(
      [
        {
          marginTop: "0px",
          marginBottom: `${marginBottom - height}px`,
          clipPath: `inset(0 0 ${height}px 0)`,
        },
        {
          marginTop: style.marginTop,
          marginBottom: style.marginBottom,
          clipPath: "inset(0 0 0px 0)",
        },
      ],
      { duration: 280, easing: OPEN_EASING, fill: "backwards" },
    );
    if (reversed) {
      open.currentTime = invertEaseFold(pending.openFraction) * 280;
    }
    containerAnim = open;
    animations.push(open);
    let settle: Animation = open;
    if (button) {
      const fromOpacity = reversed ? pending.opacity : 0;
      const fadeDuration = reversed ? Math.max(16, Math.round(160 * (1 - fromOpacity))) : 160;
      const fade = button.animate([{ opacity: fromOpacity }, { opacity: 1 }], {
        duration: fadeDuration,
        delay: reversed ? 0 : 40,
        easing: "linear",
        fill: "backwards",
      });
      const pop = button.animate(
        [
          {
            scale: reversed ? pending.scale : "0.9",
            translate: reversed ? pending.translate : "0 3px",
          },
          { scale: "1", translate: "0 0" },
        ],
        { duration: 380, delay: reversed ? 0 : 40, easing: POP_EASING, fill: "backwards" },
      );
      animations.push(fade, pop);
      settle = pop;
    }
    settle.onfinish = () => {
      if (cancelled) return;
      finished = true;
      if (button) button.style.transformOrigin = "";
      onDone();
    };
    return cleanup;
  }

  row.style.overflow = "clip";
  row.style.pointerEvents = "none";
  if (button) {
    const fromOpacity = reversed ? pending.opacity : 1;
    const fadeDuration = reversed ? Math.max(16, Math.round(140 * fromOpacity)) : 140;
    animations.push(
      button.animate([{ opacity: fromOpacity }, { opacity: 0 }], {
        duration: fadeDuration,
        easing: LEAVE_OPACITY_EASING,
        fill: "forwards",
      }),
      button.animate(
        [
          {
            scale: reversed ? pending.scale : "1",
            translate: reversed ? pending.translate : "0 0",
          },
          { scale: "0.94", translate: "0 0" },
        ],
        { duration: 160, easing: LEAVE_EASING, fill: "forwards" },
      ),
    );
  }
  const close = row.animate(
    [
      {
        height: `${height}px`,
        paddingTop: style.paddingTop,
        paddingBottom: style.paddingBottom,
        marginTop: style.marginTop,
        marginBottom: style.marginBottom,
      },
      {
        height: "0px",
        paddingTop: "0px",
        paddingBottom: "0px",
        marginTop: "0px",
        marginBottom: "0px",
      },
    ],
    { duration: 240, delay: 60, easing: OPEN_EASING, fill: "forwards" },
  );
  if (reversed) {
    close.currentTime = 60 + invertEaseFold(1 - pending.openFraction) * 240;
  }
  containerAnim = close;
  animations.push(close);
  close.onfinish = () => {
    if (cancelled) return;
    finished = true;
    onDone();
  };
  return cleanup;
}

function animateSectionHeader(
  header: HTMLDivElement,
  section: HTMLElement,
  phase: "enter" | "exit",
): () => void {
  const pending = pendingSessionMotion.get(header);
  pendingSessionMotion.delete(header);
  const height = header.offsetHeight;
  if (prefersReducedMotion() || typeof header.animate !== "function" || height <= 0) {
    return () => {};
  }
  const style = getComputedStyle(header);
  const sectionStyle = getComputedStyle(section);
  header.style.overflow = "clip";
  const animations: Animation[] = [];
  let containerAnim: Animation | null = null;
  let finished = false;
  const reversed = pending !== undefined && pending.phase !== phase;

  if (phase === "enter") {
    const headerOpen = header.animate(
      [
        { height: "0px", paddingTop: "0px", paddingBottom: "0px" },
        { height: `${height}px`, paddingTop: style.paddingTop, paddingBottom: style.paddingBottom },
      ],
      { duration: 280, easing: OPEN_EASING, fill: "backwards" },
    );
    const marginOpen = section.animate(
      [{ marginBottom: "0px" }, { marginBottom: sectionStyle.marginBottom }],
      { duration: 280, easing: OPEN_EASING, fill: "backwards" },
    );
    const fromOpacity = reversed ? pending.opacity : 0;
    const opacityOpen = header.animate([{ opacity: fromOpacity }, { opacity: 1 }], {
      duration: reversed ? Math.max(16, Math.round(280 * (1 - fromOpacity))) : 280,
      easing: OPEN_EASING,
      fill: "backwards",
    });
    if (reversed) {
      const seek = invertEaseFold(pending.openFraction) * 280;
      headerOpen.currentTime = seek;
      marginOpen.currentTime = seek;
    }
    headerOpen.onfinish = () => {
      finished = true;
      header.style.overflow = "";
    };
    containerAnim = headerOpen;
    animations.push(headerOpen, marginOpen, opacityOpen);
  } else {
    const fromOpacity = reversed ? pending.opacity : 1;
    const opacityClose = header.animate([{ opacity: fromOpacity }, { opacity: 0 }], {
      duration: reversed ? Math.max(16, Math.round(160 * fromOpacity)) : 160,
      easing: LEAVE_EASING,
      fill: "forwards",
    });
    const headerClose = header.animate(
      [
        {
          height: `${height}px`,
          paddingTop: style.paddingTop,
          paddingBottom: style.paddingBottom,
        },
        { height: "0px", paddingTop: "0px", paddingBottom: "0px" },
      ],
      { duration: 240, delay: 60, easing: OPEN_EASING, fill: "forwards" },
    );
    const marginClose = section.animate(
      [{ marginBottom: sectionStyle.marginBottom }, { marginBottom: "0px" }],
      { duration: 240, delay: 60, easing: OPEN_EASING, fill: "forwards" },
    );
    if (reversed) {
      const seek = 60 + invertEaseFold(1 - pending.openFraction) * 240;
      headerClose.currentTime = seek;
      marginClose.currentTime = seek;
    }
    headerClose.onfinish = () => {
      finished = true;
    };
    containerAnim = headerClose;
    animations.push(opacityClose, headerClose, marginClose);
  }
  return () => {
    if (!finished && containerAnim !== null) {
      pendingSessionMotion.set(header, {
        phase,
        openFraction: readOpenFraction(containerAnim, phase),
        opacity: Number(getComputedStyle(header).opacity),
        scale: "1",
        translate: "0px 0px",
      });
    }
    for (const animation of animations) animation.cancel();
    header.style.overflow = "";
  };
}

/**
 * A service's sessions as the work pages list them (Claude Cloud, Aside): what waits on the user,
 * then what runs, then the rest, newest first. Crew opens it from the service's row.
 */
export function MatterSessionListPage({
  label,
  newLabel,
  onNew,
  items,
  error,
  onRetry,
  searchLabel,
  emptyTitle,
  emptyDescription,
}: {
  label: string;
  newLabel: string;
  onNew: () => void;
  /** null while the first list loads. */
  items: ReadonlyArray<MatterSessionListItem> | null;
  error: string | null;
  onRetry: () => void;
  searchLabel: string;
  emptyTitle: string;
  emptyDescription: ReactNode;
}) {
  const gt = useGT();
  const nowMs = Date.parse(`${useNowMinute()}:00Z`);
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const matching = (items ?? []).filter(
    (item) =>
      needle === "" ||
      item.title.toLowerCase().includes(needle) ||
      (item.meta?.toLowerCase().includes(needle) ?? false),
  );
  const groups = [
    { key: "needs", label: gt`Needs you`, rows: matching.filter((item) => item.state === "needs") },
    {
      key: "running",
      label: gt({ context: "sessions that are running" })`Working`,
      rows: matching.filter((item) => item.state === "running"),
    },
    {
      key: "recent",
      label: gt`Recent`,
      rows: matching.filter((item) => item.state === "done" || item.state === "failed"),
    },
  ];
  return (
    <MatterInsetPage
      label={label}
      breadcrumb={label}
      actions={
        <Button size="sm" variant="outline" onClick={onNew}>
          <PlusIcon aria-hidden />
          {newLabel}
        </Button>
      }
    >
      <div className="min-h-0 flex-1 overflow-y-auto">
        <WorkspacePageContainer className="min-h-full gap-4">
          {items !== null && items.length > 0 ? (
            <div data-matter-work-toolbar="" className="flex items-center gap-2">
              <div data-matter-work-search="" className="min-w-0 flex-1">
                <PullRequestSearchInput
                  value={query}
                  label={searchLabel}
                  placeholder={searchLabel}
                  onChange={setQuery}
                  onSubmit={setQuery}
                />
              </div>
            </div>
          ) : null}
          {error !== null ? (
            <div className="flex items-center gap-3 rounded-lg border border-destructive/30 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 text-destructive-foreground">{error}</span>
              <Button size="sm" variant="outline" onClick={onRetry}>
                {gt`Retry`}
              </Button>
            </div>
          ) : null}
          {items === null && error === null ? (
            <p ref={observeVisibleAnimation} className="px-3 text-sm text-muted-foreground">
              <span ref={measureShimmer} className="inline-block" data-matter-shimmer="">
                {gt`Loading…`}
              </span>
            </p>
          ) : items !== null && items.length === 0 && error === null ? (
            <Empty data-matter-content-unavailable="" className="flex-1">
              <MatterContentUnavailableGlyph kind="threads" />
              <EmptyHeader>
                <EmptyTitle>{emptyTitle}</EmptyTitle>
                <EmptyDescription>{emptyDescription}</EmptyDescription>
              </EmptyHeader>
              <Button size="sm" onClick={onNew}>
                {newLabel}
              </Button>
            </Empty>
          ) : items !== null && matching.length === 0 ? (
            <p className="px-3 text-sm text-muted-foreground">{gt`No matches`}</p>
          ) : null}
          {items !== null ? (
            <div className="-mb-4 flex flex-col">
              {groups.map((group) => (
                <SessionGroup key={group.key} label={group.label} rows={group.rows} nowMs={nowMs} />
              ))}
            </div>
          ) : null}
        </WorkspacePageContainer>
      </div>
    </MatterInsetPage>
  );
}

function SessionGroup({
  label,
  rows,
  nowMs,
}: {
  label: string;
  rows: ReadonlyArray<MatterSessionListItem>;
  nowMs: number;
}) {
  const presence = useMatterPresence(rows, (item) => item.key);
  const sectionRef = useRef<HTMLElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const [keptCount, setKeptCount] = useState(rows.length);
  if (rows.length > 0 && rows.length !== keptCount) {
    setKeptCount(rows.length);
  }
  const shownCount = rows.length > 0 ? rows.length : keptCount;
  const headerPhase =
    presence.entries.length === 0
      ? "steady"
      : rows.length === 0
        ? "exit"
        : presence.entries.every((entry) => entry.phase === "enter")
          ? "enter"
          : "steady";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives the group header's Web Animation once per presence phase
  useLayoutEffect(() => {
    const header = headerRef.current;
    const section = sectionRef.current;
    if (header === null || section === null || headerPhase === "steady") return;
    return animateSectionHeader(header, section, headerPhase);
  }, [headerPhase]);

  if (presence.entries.length === 0) return null;
  return (
    <section ref={sectionRef} data-matter-work-group="" aria-label={label} className="mb-4">
      <div
        ref={headerRef}
        data-matter-work-section=""
        className="flex items-center gap-2 px-3 pb-1 text-xs font-medium text-muted-foreground"
      >
        <h2 className="shrink-0">{label}</h2>
        <span className="shrink-0 tabular-nums">{shownCount}</span>
      </div>
      {presence.entries.map((entry) => (
        <SessionRow
          key={entry.key}
          item={entry.item}
          nowMs={nowMs}
          phase={entry.phase}
          onPresenceEnd={(phase) =>
            phase === "exit" ? presence.exited(entry.key) : presence.entered(entry.key)
          }
        />
      ))}
    </section>
  );
}

function SessionRow({
  item,
  nowMs,
  phase,
  onPresenceEnd,
}: {
  item: MatterSessionListItem;
  nowMs: number;
  phase: MatterPresencePhase;
  onPresenceEnd: (phase: "enter" | "exit") => void;
}) {
  const gt = useGT();
  const rowRef = useRef<HTMLDivElement>(null);
  const leaving = phase === "exit";
  const [kept, setKept] = useState(item);
  if (!leaving && kept !== item) setKept(item);
  const shown = leaving ? kept : item;
  const finish = useStableCallback(() => {
    if (phase === "enter" || phase === "exit") onPresenceEnd(phase);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives the row's Web Animation once per presence phase
  useLayoutEffect(() => {
    const element = rowRef.current;
    if (element === null || (phase !== "enter" && phase !== "exit")) return;
    return animateSessionRowPresence(element, phase, finish);
  }, [phase, finish]);

  const age = compactAge(shown.updatedAt, nowMs);
  const dot = shown.state === "done" && shown.unread ? "bg-info" : DOT[shown.state];
  return (
    <div
      ref={rowRef}
      data-matter-work-row=""
      data-presence={phase === "steady" ? undefined : phase}
      inert={leaving || undefined}
      aria-hidden={leaving || undefined}
      className="mt-0.5 flex items-center rounded-md hover:bg-accent/60"
    >
      <button
        type="button"
        onClick={shown.open}
        aria-label={[
          shown.title,
          shown.state === "done" ? null : shown.stateLabel,
          shown.unread ? gt`Unread` : null,
        ]
          .filter(Boolean)
          .join(", ")}
        className={cn(PULL_REQUEST_ROW_CLASS, PULL_REQUEST_PAGE_ROW_CLASS)}
      >
        <span aria-hidden className="flex size-4 shrink-0 items-center justify-center">
          {dot ? <span className={cn("size-2 rounded-full", dot)} /> : null}
        </span>
        <span className="min-w-0 flex-1">
          <span
            data-matter-work-title=""
            className={cn("block truncate text-sm", shown.unread && "font-semibold")}
          >
            {shown.title}
          </span>
          {shown.meta ? (
            <span data-matter-work-meta="" className="block truncate text-xs text-muted-foreground">
              {shown.meta}
            </span>
          ) : null}
        </span>
        {shown.state === "done" ? (
          <span className={cn("shrink-0 text-xs tabular-nums", INK[shown.state])}>{age}</span>
        ) : (
          <MatterLiveText
            className={cn("shrink-0 text-xs tabular-nums", INK[shown.state])}
            text={shown.stateLabel}
            live={shown.state === "running" && !leaving}
            hold={leaving}
          />
        )}
      </button>
    </div>
  );
}
