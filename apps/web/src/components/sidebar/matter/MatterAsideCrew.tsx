/* oxlint-disable shadcn/no-unknown-classes -- the `mfs-*` classes come from the fork stylesheet matter/sidebar.css, which loads outside Tailwind. */
import {
  groupAsideSessions,
  isAsideUnread,
  type AsideSessionGroup,
} from "@t3tools/client-runtime/matter/aside";
import type { AsideChild, AsideSession, ContextMenuItem } from "@t3tools/contracts";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { GlobeIcon } from "lucide-react";
import { useEffect, type KeyboardEvent, type MouseEvent } from "react";

import { useMatterApiConfig } from "../../../addons/matterApi";
import { useIsAddonEnabled } from "../../../addons/useAddonRegistry";
import { contextMenuSourceOf, openContextMenuFromKeyboard } from "../../../contextMenuSource";
import {
  attachPresenceMotion,
  useMatterPresence,
  type MatterPresencePhase,
} from "../../../lib/matterPresence";
import { measureShimmer } from "../../../lib/matterShimmer";
import { observeVisibleAnimation } from "../../../lib/visibleAnimation";
import { readLocalApi } from "../../../localApi";
import { ASIDE_ACTIVITY_LABELS } from "../../aside/asideChat.logic";
import { useAsideSeen } from "../../aside/asideSeen";
import {
  refreshAsideList,
  retainAsideSessions,
  useAsideReportedChildren,
  useAsideSessionsState,
} from "../../aside/asideStore";
import { MatterLiveText } from "../../matter/MatterLiveText";
import { compactAge } from "./matterFinalSidebar.logic";
import { CREW_NEST_LIMIT, MatterCrewParent } from "./MatterCrewParent";
import { useTimelineFolds } from "./matterTimelineFolds";

const DOT_COLOR: Readonly<Record<AsideSession["activity"], string>> = {
  running: "var(--mfs-success)",
  needs_input: "var(--mfs-warning)",
  idle: "transparent",
  failed: "var(--mfs-pr-closed)",
};

/** Every Aside chat on this Mac, while the add-on is on. */
export function useAsideCrewSessions(enabled: boolean) {
  const config = useMatterApiConfig();
  const state = useAsideSessionsState();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the server's Aside chat list fresh while the rail shows it
  useEffect(() => {
    if (!enabled || config === null) return;
    return retainAsideSessions(config);
  }, [enabled, config]);
  return enabled ? state : null;
}

export interface AsideCrewSummary {
  readonly loaded: boolean;
  readonly nested: ReadonlyArray<AsideSessionGroup>;
  readonly more: number;
  readonly active: boolean;
  readonly waiting: number;
  readonly running: number;
  readonly unread: number;
  readonly error: string | null;
}

/** Summarizes Aside activity for Crew while keeping background chat polling alive. */
function useAsideCrewSummary(enabled: boolean): AsideCrewSummary | null {
  const state = useAsideCrewSessions(enabled);
  const seen = useAsideSeen();
  const pathname = useAsidePathname();
  const reportedChildren = useAsideReportedChildren();
  if (state === null) return null;
  const ranked = groupAsideSessions(state.sessions ?? [], reportedChildren);
  const working = ranked.filter(
    (group) => group.activity === "running" || group.activity === "needs_input",
  );
  const unread = ranked.filter(
    (group) =>
      group.activity !== "running" &&
      group.activity !== "needs_input" &&
      isAsideUnread({ ...group.session, activity: group.activity }, seen[group.session.id] ?? null),
  ).length;
  const waiting = working.filter((group) => group.activity === "needs_input").length;
  const running = working.length - waiting;
  const nested = working.slice(0, CREW_NEST_LIMIT);
  const more = working.length - nested.length;
  const nestedOpen = nested.some(
    (group) =>
      isAsidePage(pathname, group.session.id) ||
      group.liveChildren.some((child) => isAsidePage(pathname, child.id)),
  );
  const active =
    pathname === "/aside" ||
    (pathname.startsWith("/aside/") && pathname !== "/aside/new" && !nestedOpen);
  return {
    loaded: state.sessions !== null,
    nested,
    more,
    active,
    waiting,
    running,
    unread,
    error: state.error,
  };
}

/** Crew → Aside: one row that opens the chat list, over the chats at work and their subagents. */
function MatterAsideCrew({
  summary,
  nowMs,
  onContextMenu,
  onKeyDown,
}: {
  summary: AsideCrewSummary;
  nowMs: number;
  onContextMenu?: ((event: MouseEvent) => void) | undefined;
  onKeyDown?: ((event: KeyboardEvent) => void) | undefined;
}) {
  if (!summary.loaded && summary.nested.length === 0) {
    return (
      <MatterAsideCrewInner
        key="loading"
        summary={summary}
        nowMs={nowMs}
        onContextMenu={onContextMenu}
        onKeyDown={onKeyDown}
      />
    );
  }
  return (
    <MatterAsideCrewInner
      key="loaded"
      summary={summary}
      nowMs={nowMs}
      onContextMenu={onContextMenu}
      onKeyDown={onKeyDown}
    />
  );
}

function MatterAsideCrewInner({
  summary,
  nowMs,
  onContextMenu,
  onKeyDown,
}: {
  summary: AsideCrewSummary;
  nowMs: number;
  onContextMenu?: ((event: MouseEvent) => void) | undefined;
  onKeyDown?: ((event: KeyboardEvent) => void) | undefined;
}) {
  const gt = useGT();
  const [folds] = useTimelineFolds();
  const { nested, more, active, waiting, running, unread, error } = summary;
  const open = folds["crew:aside"] ?? true;
  const presence = useMatterPresence(open ? nested : [], (group) => group.session.id);
  return (
    <MatterCrewParent
      id="crew:aside"
      to="/aside"
      kind="aside"
      icon={
        <span className="mcb-tile" data-aside="" aria-hidden>
          <GlobeIcon aria-hidden />
        </span>
      }
      title={gt`Aside`}
      active={active}
      waiting={waiting}
      running={running}
      unread={unread}
      nested={nested.length}
      hasTree={presence.entries.length > 0}
      more={more}
      foldLabel={gt`Aside chats at work`}
      onContextMenu={onContextMenu}
      onKeyDown={onKeyDown}
      notice={
        error !== null ? (
          <div className="mfs-sub">
            <button
              type="button"
              className="mfs-hit"
              aria-label={gt`Retry`}
              onClick={() => void refreshAsideList()}
            />
            <span className="mfs-t">{error}</span>
            <span className="mfs-st" data-tone="needs">{gt`Retry`}</span>
          </div>
        ) : null
      }
    >
      {presence.entries.map((entry) => (
        <AsideSessionRow
          key={entry.key}
          group={entry.item}
          nowMs={nowMs}
          presence={entry.phase}
          onPresenceEnd={(phase) =>
            phase === "exit" ? presence.exited(entry.key) : presence.entered(entry.key)
          }
        />
      ))}
    </MatterCrewParent>
  );
}

/** Aside as the Timeline list's last row, below every thread section; under Needs you only while a chat waits. */
export function MatterAsideFoot({ needsOnly, nowMs }: { needsOnly: boolean; nowMs: number }) {
  const gt = useGT();
  const navigate = useNavigate();
  const summary = useAsideCrewSummary(useIsAddonEnabled("aside"));
  if (summary === null || (needsOnly && summary.waiting === 0)) return null;
  const showMenu = async (event: MouseEvent) => {
    const api = readLocalApi();
    if (!api) return;
    event.preventDefault();
    event.stopPropagation();
    const target = event.currentTarget;
    const items: ContextMenuItem<"open" | "new">[] = [
      { id: "open", label: gt`Open Aside` },
      { id: "new", label: gt`New Aside chat`, icon: "plus" },
    ];
    const action = await api.contextMenu.show(
      items,
      { x: event.clientX, y: event.clientY },
      contextMenuSourceOf(event),
    );
    if (!action || !target.isConnected) return;
    void navigate({ to: action === "open" ? "/aside" : "/aside/new" });
  };
  return (
    <section className="mfs-crew mlf-aside" aria-label={gt`Aside`}>
      <ul>
        <MatterAsideCrew
          summary={summary}
          nowMs={nowMs}
          onContextMenu={(event) => void showMenu(event)}
          onKeyDown={openContextMenuFromKeyboard}
        />
      </ul>
    </section>
  );
}

const useAsidePathname = () => useLocation({ select: (location) => location.pathname });
const isAsidePage = (pathname: string, sessionId: string) =>
  pathname === `/aside/${encodeURIComponent(sessionId)}`;

function AsideSessionRow({
  group,
  nowMs,
  presence,
  onPresenceEnd,
}: {
  group: AsideSessionGroup;
  nowMs: number;
  presence: MatterPresencePhase;
  onPresenceEnd: (phase: "enter" | "exit") => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const pathname = useAsidePathname();
  const { session, activity, liveChildren } = group;
  const active = isAsidePage(pathname, session.id);
  const needsYou = activity === "needs_input";
  const label = m(ASIDE_ACTIVITY_LABELS[activity]);
  const title = session.title || gt`Untitled Aside chat`;
  const unread = isAsideUnread({ ...session, activity }, useAsideSeen()[session.id] ?? null);
  const leaving = presence === "exit";
  const childPresence = useMatterPresence(liveChildren, (child) => child.id);
  const age = compactAge(session.updatedAt, nowMs);
  const trailing = needsYou ? (
    <MatterLiveText className="mfs-st" data-tone="needs" text={label} />
  ) : activity === "failed" ? (
    <MatterLiveText className="mfs-st" data-tone="failed" text={label} />
  ) : activity === "running" ? (
    <span className="mfs-st" data-tone="running">
      <span ref={leaving ? undefined : observeVisibleAnimation}>
        <span
          ref={leaving ? undefined : measureShimmer}
          className="inline-block"
          data-matter-shimmer={!leaving || undefined}
        >
          {age}
        </span>
      </span>
    </span>
  ) : (
    <span className="mfs-st" data-tone="done">
      {age}
    </span>
  );
  return (
    <li
      ref={(element) =>
        attachPresenceMotion(
          element,
          presence === "enter" ? "open" : presence === "exit" ? "close" : null,
          presence === "enter" ? "mcb-row-open" : "mcb-row-close",
          presence === "enter" || presence === "exit" ? () => onPresenceEnd(presence) : undefined,
          presence === "enter" ? { activeSpan: 2 / 3 } : undefined,
        )
      }
      className="mcb-tree-item"
      data-aside-session={session.id}
      data-state={activity}
      data-presence={presence === "steady" ? undefined : presence}
      inert={leaving || undefined}
      onAnimationEnd={(event) => {
        if (
          event.target === event.currentTarget &&
          (presence === "enter" || presence === "exit") &&
          event.animationName === (presence === "enter" ? "mcb-row-open" : "mcb-row-close")
        ) {
          onPresenceEnd(presence);
        }
      }}
    >
      <div className="mcb-clip">
        <Link
          to="/aside/$sessionId"
          params={{ sessionId: session.id }}
          className="mfs-sub"
          data-active={active ? "" : undefined}
          data-unread={unread ? "" : undefined}
          aria-current={active ? "page" : undefined}
          aria-label={`${title}, ${label}`}
        >
          <span className="mfs-pm">
            <span aria-hidden className="mfs-dot" style={{ background: DOT_COLOR[activity] }} />
          </span>
          <span className="mfs-t">{title}</span>
          {trailing}
        </Link>
        {childPresence.entries.length > 0 ? (
          <ul className="mfs-tree" aria-label={gt`Subagents of ${{ title }}`}>
            {childPresence.entries.map((entry) => (
              <AsideChildRow
                key={entry.key}
                child={entry.item}
                presence={entry.phase}
                parentLeaving={leaving}
                onPresenceEnd={(phase) =>
                  phase === "exit"
                    ? childPresence.exited(entry.key)
                    : childPresence.entered(entry.key)
                }
              />
            ))}
          </ul>
        ) : null}
      </div>
    </li>
  );
}

function AsideChildRow({
  child,
  presence,
  parentLeaving,
  onPresenceEnd,
}: {
  child: AsideChild;
  presence: MatterPresencePhase;
  parentLeaving: boolean;
  onPresenceEnd: (phase: "enter" | "exit") => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const active = isAsidePage(useAsidePathname(), child.id);
  const label = m(ASIDE_ACTIVITY_LABELS[child.activity]);
  const title = child.title || gt`Subagent`;
  const leaving = presence === "exit";
  return (
    <li
      ref={(element) =>
        attachPresenceMotion(
          element,
          presence === "enter" ? "open" : presence === "exit" ? "close" : null,
          presence === "enter" ? "mcb-row-open" : "mcb-row-close",
          presence === "enter" || presence === "exit" ? () => onPresenceEnd(presence) : undefined,
          presence === "enter" ? { activeSpan: 2 / 3 } : undefined,
        )
      }
      className="mcb-tree-item"
      data-aside-subagent={child.id}
      data-state={child.activity}
      data-presence={presence === "steady" ? undefined : presence}
      inert={leaving || undefined}
      onAnimationEnd={(event) => {
        if (
          event.target === event.currentTarget &&
          (presence === "enter" || presence === "exit") &&
          event.animationName === (presence === "enter" ? "mcb-row-open" : "mcb-row-close")
        ) {
          onPresenceEnd(presence);
        }
      }}
    >
      <div className="mcb-clip">
        <Link
          to="/aside/$sessionId"
          params={{ sessionId: child.id }}
          className="mfs-sub"
          data-active={active ? "" : undefined}
          aria-current={active ? "page" : undefined}
          aria-label={`${title}, ${label}`}
        >
          <span className="mfs-pm">
            <span
              aria-hidden
              className="mfs-dot"
              style={{ background: DOT_COLOR[child.activity] }}
            />
          </span>
          <span className="mfs-t">{title}</span>
          <MatterLiveText
            className="mfs-st"
            data-tone={child.activity === "needs_input" ? "needs" : "running"}
            text={label}
            live={child.activity === "running" && !leaving && !parentLeaving}
          />
        </Link>
      </div>
    </li>
  );
}
