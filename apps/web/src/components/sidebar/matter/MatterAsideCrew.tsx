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
import { readLocalApi } from "../../../localApi";
import { ASIDE_ACTIVITY_LABELS } from "../../aside/asideChat.logic";
import { useAsideSeen } from "../../aside/asideSeen";
import {
  refreshAsideList,
  retainAsideSessions,
  useAsideReportedChildren,
  useAsideSessionsState,
} from "../../aside/asideStore";
import type { CrewServicePresence } from "./matterCrewServices.logic";
import { compactAge } from "./matterFinalSidebar.logic";
import { CREW_NEST_LIMIT, MatterCrewParent } from "./MatterCrewParent";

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
  readonly nested: ReadonlyArray<AsideSessionGroup>;
  readonly more: number;
  readonly active: boolean;
  readonly waiting: number;
  readonly running: number;
  readonly unread: number;
  readonly error: string | null;
  readonly presence: CrewServicePresence;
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
  const viewingAside = pathname === "/aside" || pathname.startsWith("/aside/");
  return {
    nested,
    more,
    active,
    waiting,
    running,
    unread,
    error: state.error,
    presence: {
      waiting,
      running,
      unread,
      active: viewingAside,
      hasError: state.error !== null,
    },
  };
}

/** Crew → Aside: one row that opens the chat list, over the chats at work and their subagents. */
function MatterAsideCrew({
  summary,
  nowMs,
  onMinimize,
  onContextMenu,
  onKeyDown,
}: {
  summary: AsideCrewSummary;
  nowMs: number;
  onMinimize?: (() => void) | undefined;
  onContextMenu?: ((event: MouseEvent) => void) | undefined;
  onKeyDown?: ((event: KeyboardEvent) => void) | undefined;
}) {
  const gt = useGT();
  const { nested, more, active, waiting, running, unread, error } = summary;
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
      more={more}
      foldLabel={gt`Aside chats at work`}
      onMinimize={onMinimize}
      minimizeLabel={gt`Hide Aside when idle`}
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
      {nested.map((group) => (
        <AsideSessionRow key={group.session.id} group={group} nowMs={nowMs} />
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

function AsideSessionRow({ group, nowMs }: { group: AsideSessionGroup; nowMs: number }) {
  const gt = useGT();
  const m = useMessages();
  const pathname = useAsidePathname();
  const { session, activity, liveChildren } = group;
  const active = isAsidePage(pathname, session.id);
  const needsYou = activity === "needs_input";
  const label = m(ASIDE_ACTIVITY_LABELS[activity]);
  const title = session.title || gt`Untitled Aside chat`;
  const unread = isAsideUnread({ ...session, activity }, useAsideSeen()[session.id] ?? null);
  const trailing = needsYou ? (
    <span className="mfs-st" data-tone="needs">
      {label}
    </span>
  ) : activity === "failed" ? (
    <span className="mfs-st" data-tone="failed">
      {label}
    </span>
  ) : (
    <span className="mfs-st" data-tone={activity === "running" ? "running" : "done"}>
      {compactAge(session.updatedAt, nowMs)}
    </span>
  );
  return (
    <li data-aside-session={session.id} data-state={activity}>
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
      {liveChildren.length > 0 ? (
        <ul className="mfs-tree" aria-label={gt`Subagents of ${{ title }}`}>
          {liveChildren.map((child) => (
            <AsideChildRow key={child.id} child={child} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function AsideChildRow({ child }: { child: AsideChild }) {
  const gt = useGT();
  const m = useMessages();
  const active = isAsidePage(useAsidePathname(), child.id);
  const label = m(ASIDE_ACTIVITY_LABELS[child.activity]);
  const title = child.title || gt`Subagent`;
  return (
    <li data-aside-subagent={child.id} data-state={child.activity}>
      <Link
        to="/aside/$sessionId"
        params={{ sessionId: child.id }}
        className="mfs-sub"
        data-active={active ? "" : undefined}
        aria-current={active ? "page" : undefined}
        aria-label={`${title}, ${label}`}
      >
        <span className="mfs-pm">
          <span aria-hidden className="mfs-dot" style={{ background: DOT_COLOR[child.activity] }} />
        </span>
        <span className="mfs-t">{title}</span>
        <span className="mfs-st" data-tone={child.activity === "needs_input" ? "needs" : "running"}>
          {label}
        </span>
      </Link>
    </li>
  );
}
