/* oxlint-disable shadcn/no-unknown-classes -- the `mfs-*` classes come from the fork stylesheet matter/sidebar.css, which loads outside Tailwind. */
import {
  groupAsideSessions,
  isAsideUnread,
  type AsideSessionGroup,
} from "@t3tools/client-runtime/matter/aside";
import type { AsideChild, AsideSession } from "@t3tools/contracts";
import { Link, useLocation } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { GlobeIcon, PlusIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { useMatterApiConfig } from "../../../addons/matterApi";
import { ASIDE_ACTIVITY_LABELS } from "../../aside/asideChat.logic";
import { useAsideSeen } from "../../aside/asideSeen";
import {
  refreshAsideList,
  retainAsideSessions,
  useAsideReportedChildren,
  useAsideSessionsState,
} from "../../aside/asideStore";
import { compactAge } from "./matterFinalSidebar.logic";

const PREVIEW_LIMIT = 4;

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

/** Crew → Aside: a row that starts a chat, then the most recent chats with their live subagents. */
export function MatterAsideCrew({
  sessions,
  nowMs,
}: {
  sessions: ReadonlyArray<AsideSession>;
  nowMs: number;
}) {
  const gt = useGT();
  const { error } = useAsideSessionsState();
  const [showAll, setShowAll] = useState(false);
  const ranked = groupAsideSessions(sessions, useAsideReportedChildren());
  const waiting = ranked.filter((group) => group.activity === "needs_input").length;
  const live = ranked.filter((group) => group.activity === "running").length;
  const pathname = useAsidePathname();
  // The open chat keeps its row when the list is folded, as an older chat opened from elsewhere.
  const open = ranked.findIndex(
    (group) =>
      isAsidePage(pathname, group.session.id) ||
      group.liveChildren.some((child) => isAsidePage(pathname, child.id)),
  );
  const visible = showAll
    ? ranked
    : open >= PREVIEW_LIMIT
      ? [...ranked.slice(0, PREVIEW_LIMIT), ranked[open]!]
      : ranked.slice(0, PREVIEW_LIMIT);
  const hidden = ranked.length - visible.length;
  const expanded = showAll && ranked.length > PREVIEW_LIMIT;
  return (
    <li data-matter-aside-crew="">
      <Link to="/aside/new" className="mfs-row" aria-label={gt`New Aside chat`}>
        <span className="mfs-av">
          <GlobeIcon aria-hidden className="size-3.5" />
        </span>
        <span className="mfs-t">{gt`Aside`}</span>
        {waiting > 0 ? (
          <span className="mfs-a" data-tone="needs">
            {gt`${{ count: waiting }} need you`}
          </span>
        ) : live > 0 ? (
          <span className="mfs-a" data-tone="running">
            {gt`${{ count: live }} live`}
          </span>
        ) : null}
        <PlusIcon aria-hidden className="size-3.5 text-(--mfs-muted)" />
      </Link>
      {error !== null ? (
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
      ) : null}
      {ranked.length > 0 ? (
        <ul className="mfs-tree" aria-label={gt`Aside chats`}>
          {expanded ? <AsideFoldRow onFold={() => setShowAll(false)} /> : null}
          {visible.map((group) => (
            <AsideSessionRow key={group.session.id} group={group} nowMs={nowMs} />
          ))}
          {hidden > 0 ? (
            <li>
              <div className="mfs-sub">
                <button
                  type="button"
                  className="mfs-hit"
                  aria-label={gt`Show ${{ count: hidden }} more Aside chats`}
                  aria-expanded={false}
                  onClick={() => setShowAll(true)}
                />
                <span className="mfs-t mfs-more">{gt`${{ count: hidden }} more`}</span>
              </div>
            </li>
          ) : null}
          {expanded ? <AsideFoldRow onFold={() => setShowAll(false)} /> : null}
        </ul>
      ) : null}
    </li>
  );
}

/** Folds an expanded list back to its most recent chats; it leads and ends the expanded group. */
function AsideFoldRow({ onFold }: { onFold: () => void }) {
  const gt = useGT();
  return (
    <li data-aside-show-fewer="">
      <div className="mfs-sub">
        <button
          type="button"
          className="mfs-hit"
          aria-label={gt`Show fewer Aside chats`}
          aria-expanded
          onClick={onFold}
        />
        <span className="mfs-t mfs-more">{gt`Show fewer`}</span>
      </div>
    </li>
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
