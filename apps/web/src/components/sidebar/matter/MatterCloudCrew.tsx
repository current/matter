/* oxlint-disable shadcn/no-unknown-classes -- the `mfs-*` classes come from the fork stylesheet matter/sidebar.css, which loads outside Tailwind. */
import {
  type MatterCloudRunChatLookup,
  matterCloudRunNeedsUser,
  matterCloudRunWaitsOn,
} from "@t3tools/client-runtime/matter/cloud-runs";
import type { ClaudeCloudRemoteSession } from "@t3tools/contracts";
import { Link, useLocation } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { useEffect, type KeyboardEvent, type MouseEvent } from "react";

import { useMatterApiConfig } from "../../../addons/matterApi";
import { CLAUDE_CLOUD_STATE_LABELS } from "../../cloud/claudeCloudCopy";
import {
  retainClaudeCloudSessions,
  useClaudeCloudSessionsState,
} from "../../cloud/claudeCloudStore";
import { rankCloudSessions } from "../../cloud/claudeCloudTranscript.logic";
import { useCloudRunChats } from "../../cloud/useMatterCloudRuns.matter";
import { ClaudeAI } from "../../Icons";
import type { CrewServicePresence } from "./matterCrewServices.logic";
import { compactAge } from "./matterFinalSidebar.logic";
import { CREW_NEST_LIMIT, MatterCrewParent } from "./MatterCrewParent";

const DOT_COLOR: Readonly<Record<ClaudeCloudRemoteSession["state"], string>> = {
  running: "var(--mfs-success)",
  needs_input: "var(--mfs-warning)",
  idle: "transparent",
  failed: "var(--mfs-pr-closed)",
  archived: "transparent",
};

/**
 * Every cloud session on the user's claude.ai accounts, while the add-on is on. The rail reads at
 * the background pace; the list page (`background` false) at a page's.
 */
export function useClaudeCloudCrewSessions(enabled: boolean, background = true) {
  const config = useMatterApiConfig();
  const state = useClaudeCloudSessionsState();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the server's cloud session list fresh while the rail shows it
  useEffect(() => {
    if (!enabled || config === null) return;
    return retainClaudeCloudSessions(config, { background });
  }, [enabled, config, background]);
  return enabled ? state : null;
}

export interface ClaudeCloudCrewSummary {
  readonly nested: ReadonlyArray<ClaudeCloudRemoteSession>;
  readonly more: number;
  readonly active: boolean;
  readonly waiting: number;
  readonly running: number;
  readonly unread: number;
  readonly chatFor: MatterCloudRunChatLookup;
  readonly presence: CrewServicePresence;
}

/** Summarizes Claude Cloud activity for Crew while keeping background session polling alive. */
export function useClaudeCloudCrewSummary(enabled: boolean): ClaudeCloudCrewSummary | null {
  const state = useClaudeCloudCrewSessions(enabled);
  const pathname = useLocation({ select: (location) => location.pathname });
  const chatFor = useCloudRunChats();
  if (state === null) return null;
  const ranked = rankCloudSessions(state.sessions ?? []);
  const working = ranked.filter(
    (session) => session.state === "running" || session.state === "needs_input",
  );
  const unread = ranked.filter(
    (session) => session.unread && (session.state === "idle" || session.state === "failed"),
  ).length;
  // A run a live chat launched waits on that chat's agent, like a subagent: never on the user.
  const waiting = working.filter((session) => matterCloudRunNeedsUser(session, chatFor)).length;
  const running = working.length - waiting;
  const nested = working.slice(0, CREW_NEST_LIMIT);
  const more = working.length - nested.length;
  const openSession = (id: string) => pathname === `/cloud/${encodeURIComponent(id)}`;
  const active =
    pathname === "/cloud" ||
    (pathname.startsWith("/cloud/") && !nested.some((session) => openSession(session.id)));
  const viewingCloud = pathname === "/cloud" || pathname.startsWith("/cloud/");
  return {
    nested,
    more,
    active,
    waiting,
    running,
    unread,
    chatFor,
    presence: {
      waiting,
      running,
      unread,
      active: viewingCloud,
    },
  };
}

/** Crew → Claude Cloud: one row that opens the session list, over the sessions at work. */
export function MatterCloudCrew({
  summary,
  nowMs,
  onMinimize,
  onContextMenu,
  onKeyDown,
}: {
  summary: ClaudeCloudCrewSummary;
  nowMs: number;
  onMinimize?: (() => void) | undefined;
  onContextMenu?: ((event: MouseEvent) => void) | undefined;
  onKeyDown?: ((event: KeyboardEvent) => void) | undefined;
}) {
  const gt = useGT();
  const { nested, more, active, waiting, running, unread, chatFor } = summary;
  return (
    <MatterCrewParent
      id="crew:cloud"
      to="/cloud"
      kind="cloud"
      icon={
        <span className="mcb-tile" data-cloud="" aria-hidden>
          <ClaudeAI aria-hidden />
        </span>
      }
      title={gt`Claude Cloud`}
      active={active}
      waiting={waiting}
      running={running}
      unread={unread}
      nested={nested.length}
      more={more}
      foldLabel={gt`Claude Cloud sessions at work`}
      onMinimize={onMinimize}
      minimizeLabel={gt`Hide Claude Cloud when idle`}
      onContextMenu={onContextMenu}
      onKeyDown={onKeyDown}
    >
      {nested.map((session) => (
        <CloudSessionRow key={session.id} session={session} nowMs={nowMs} chatFor={chatFor} />
      ))}
    </MatterCrewParent>
  );
}

function CloudSessionRow({
  session,
  nowMs,
  chatFor,
}: {
  session: ClaudeCloudRemoteSession;
  nowMs: number;
  chatFor: MatterCloudRunChatLookup;
}) {
  const gt = useGT();
  const m = useMessages();
  const pathname = useLocation({ select: (location) => location.pathname });
  const active = pathname === `/cloud/${encodeURIComponent(session.id)}`;
  const waitsOn = matterCloudRunWaitsOn(session, chatFor);
  const needsYou = waitsOn === "user";
  const label =
    waitsOn === "agent" ? gt`Waiting on its chat` : m(CLAUDE_CLOUD_STATE_LABELS[session.state]);
  const trailing = needsYou ? (
    <span className="mfs-st" data-tone="needs">
      {gt`Needs you`}
    </span>
  ) : waitsOn === "agent" ? (
    <span className="mfs-st" data-tone="running">
      {gt`Waiting`}
    </span>
  ) : session.state === "failed" ? (
    <span className="mfs-st" data-tone="failed">
      {label}
    </span>
  ) : (
    <span className="mfs-st" data-tone={session.state === "running" ? "running" : "done"}>
      {compactAge(session.updatedAt, nowMs)}
    </span>
  );
  return (
    <li data-claude-cloud-session={session.id} data-state={session.state}>
      <Link
        to="/cloud/$sessionId"
        params={{ sessionId: session.id }}
        search={{ instanceId: session.instanceId }}
        className="mfs-sub"
        data-active={active ? "" : undefined}
        data-unread={session.unread || needsYou ? "" : undefined}
        aria-current={active ? "page" : undefined}
        aria-label={`${session.title}, ${label}`}
      >
        <span className="mfs-pm">
          <span
            aria-hidden
            className="mfs-dot"
            style={{
              background: DOT_COLOR[waitsOn === "agent" ? "running" : session.state],
            }}
          />
        </span>
        <span className="mfs-t">{session.title}</span>
        {trailing}
      </Link>
    </li>
  );
}
