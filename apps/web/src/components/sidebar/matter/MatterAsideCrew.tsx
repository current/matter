/* oxlint-disable shadcn/no-unknown-classes -- the `mfs-*` classes come from the fork stylesheet matter/sidebar.css, which loads outside Tailwind. */
import type { AsideSession } from "@t3tools/contracts";
import { Link, useLocation } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { GlobeIcon, PlusIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { useMatterApiConfig } from "../../../addons/matterApi";
import { ASIDE_ACTIVITY_LABELS, rankAsideSessions } from "../../aside/asideChat.logic";
import { retainAsideSessions, useAsideSessionsState } from "../../aside/asideStore";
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

/** Crew → Aside: a row that starts a chat, then the most recent chats. */
export function MatterAsideCrew({
  sessions,
  nowMs,
}: {
  sessions: ReadonlyArray<AsideSession>;
  nowMs: number;
}) {
  const gt = useGT();
  const [showAll, setShowAll] = useState(false);
  const ranked = rankAsideSessions(sessions);
  const waiting = ranked.filter((session) => session.activity === "needs_input").length;
  const live = ranked.filter((session) => session.activity === "running").length;
  const visible = showAll ? ranked : ranked.slice(0, PREVIEW_LIMIT);
  const hidden = ranked.length - visible.length;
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
      {ranked.length > 0 ? (
        <ul className="mfs-tree" aria-label={gt`Aside chats`}>
          {visible.map((session) => (
            <AsideSessionRow key={session.id} session={session} nowMs={nowMs} />
          ))}
          {hidden > 0 ? (
            <li>
              <div className="mfs-sub">
                <button
                  type="button"
                  className="mfs-hit"
                  aria-label={gt`Show ${{ count: hidden }} more Aside chats`}
                  onClick={() => setShowAll(true)}
                />
                <span className="mfs-t mfs-more">{gt`${{ count: hidden }} more`}</span>
              </div>
            </li>
          ) : null}
        </ul>
      ) : null}
    </li>
  );
}

function AsideSessionRow({ session, nowMs }: { session: AsideSession; nowMs: number }) {
  const gt = useGT();
  const m = useMessages();
  const pathname = useLocation({ select: (location) => location.pathname });
  const active = pathname === `/aside/${encodeURIComponent(session.id)}`;
  const needsYou = session.activity === "needs_input";
  const label = m(ASIDE_ACTIVITY_LABELS[session.activity]);
  const title = session.title || gt`Untitled Aside chat`;
  const unread = needsYou || (session.readAt !== null && session.updatedAt > session.readAt);
  const trailing = needsYou ? (
    <span className="mfs-st" data-tone="needs">
      {label}
    </span>
  ) : session.activity === "failed" ? (
    <span className="mfs-st" data-tone="failed">
      {label}
    </span>
  ) : (
    <span className="mfs-st" data-tone={session.activity === "running" ? "running" : "done"}>
      {compactAge(session.updatedAt, nowMs)}
    </span>
  );
  return (
    <li data-aside-session={session.id} data-state={session.activity}>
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
          <span
            aria-hidden
            className="mfs-dot"
            style={{ background: DOT_COLOR[session.activity] }}
          />
        </span>
        <span className="mfs-t">{title}</span>
        {trailing}
      </Link>
    </li>
  );
}
