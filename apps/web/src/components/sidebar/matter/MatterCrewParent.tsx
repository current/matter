/* oxlint-disable shadcn/no-unknown-classes -- the `mfs-*` and `mcb-*` classes come from the fork stylesheets matter/sidebar.css and matterCrewSidebar.css, which load outside Tailwind. */
import { Link, useLocation } from "@tanstack/react-router";
import { useGT } from "gt-react";
import type { KeyboardEvent, MouseEvent, ReactNode } from "react";

import {
  attachPresenceMotion,
  useMatterPresence,
  type MatterPresencePhase,
} from "../../../lib/matterPresence";
import { MatterLiveText } from "../../matter/MatterLiveText";
import { CrewStatus } from "./MatterCrewBots";
import { attachSidebarRowMotion } from "./matterSidebarMotion";
import { ChevronGlyph } from "./MatterTimelineIcons";
import { useTimelineFolds } from "./matterTimelineFolds";

/** A Crew parent nests this many sessions at work; "N more" opens its page. */
export const CREW_NEST_LIMIT = 3;

/**
 * One Crew row for a whole service (Claude Cloud, Aside), on the bot rows' two lines: its mark,
 * name and status column, then what waits, runs and is new. It opens the service's list page and
 * nests only sessions at work.
 */
export function MatterCrewParent({
  id,
  to,
  kind,
  icon,
  title,
  active,
  waiting,
  running,
  unread,
  nested,
  hasTree,
  treePhases,
  more,
  foldLabel,
  onContextMenu,
  onKeyDown,
  notice,
  children,
}: {
  /** Its fold's key under the Timeline's folds. */
  id: string;
  to: "/cloud" | "/aside";
  kind: string;
  icon: ReactNode;
  title: string;
  active: boolean;
  waiting: number;
  running: number;
  unread: number;
  nested: number;
  /** Keeps the tree mounted while children animate out. */
  hasTree?: boolean;
  /** Presence phases of the child rows, so the tree's bottom margin animates with empty/first transitions. */
  treePhases?: readonly MatterPresencePhase[];
  more: number;
  foldLabel: string;
  onContextMenu?: ((event: MouseEvent) => void) | undefined;
  onKeyDown?: ((event: KeyboardEvent) => void) | undefined;
  notice?: ReactNode;
  children: ReactNode;
}) {
  const gt = useGT();
  const [folds, setFolds] = useTimelineFolds();
  const page = useLocation({ select: (location) => location.pathname === to });
  const open = folds[id] ?? true;
  const morePresence = useMatterPresence(open && more > 0 ? [more] : [], () => "more");
  const shown = (hasTree ?? (open && nested > 0)) || morePresence.entries.length > 0;
  const allTreePhases = [
    ...(treePhases ?? []),
    ...morePresence.entries.map((entry) => entry.phase),
  ];
  const treePresence: MatterPresencePhase =
    allTreePhases.length > 0 && allTreePhases.every((phase) => phase === "exit")
      ? "exit"
      : allTreePhases.some((phase) => phase === "enter") &&
          !allTreePhases.some((phase) => phase === "steady")
        ? "enter"
        : "steady";
  const needs = waiting > 0 ? gt`${{ count: waiting }} need you` : null;
  const runs = running > 0 ? gt`${{ count: running }} running` : null;
  const news = unread > 0 ? gt`${{ count: unread }} new` : null;
  // As on thread rows, only the trailing state word takes a tone; the rest stays secondary ink.
  const state = needs
    ? { word: needs, tone: "needs" as const }
    : runs
      ? { word: runs, tone: "running" as const }
      : null;
  const rest = [needs ? runs : null, news].filter((part) => part !== null).join(" · ");
  const idle = state === null && rest === "";
  const lead = idle ? gt`Nothing running` : rest;
  const line = idle
    ? gt`Nothing running`
    : [rest, state?.word].filter((part) => !!part).join(" · ");
  return (
    <li data-matter-crew-parent={kind}>
      <div
        className="mcb-row"
        data-active={active ? "" : undefined}
        data-unread={unread > 0 ? "" : undefined}
        data-fold={nested > 0 ? "" : undefined}
        onContextMenu={onContextMenu}
      >
        <Link
          to={to}
          className="mcb-hit"
          aria-label={[title, line].join(", ")}
          aria-current={page ? "page" : undefined}
          onKeyDown={onKeyDown}
        />
        {icon}
        <span className="mcb-txt">
          <span className="mcb-l1">
            <span className="mcb-n">{title}</span>
            <CrewStatus working={running > 0} needsYou={waiting > 0} unread={unread > 0} />
          </span>
          <span className="mcb-l2" data-tone={idle ? "muted" : undefined}>
            {lead ? <MatterLiveText key="lead" text={lead} live={Boolean(needs && runs)} /> : null}
            <MatterLiveText
              key="state"
              className="mlf-st"
              data-tone={state?.tone}
              data-empty={state === null ? "" : undefined}
              text={state?.word ?? ""}
              live={state?.tone === "running"}
            />
          </span>
        </span>
        {/* Over the status column on hover or focus, as in Finder's sidebar. */}
        {nested > 0 ? (
          <button
            type="button"
            className="mcb-fold"
            aria-label={foldLabel}
            aria-expanded={open}
            onClick={() => setFolds((current) => ({ ...current, [id]: !open }))}
          >
            <ChevronGlyph aria-hidden />
          </button>
        ) : null}
      </div>
      {notice}
      {shown ? (
        <ul
          ref={(element) =>
            attachPresenceMotion(
              element,
              treePresence === "enter" ? "open" : treePresence === "exit" ? "close" : null,
              treePresence === "enter" ? "mcb-tree-open" : "mcb-tree-close",
            )
          }
          className="mfs-tree"
          data-presence={treePresence === "steady" ? undefined : treePresence}
          aria-label={foldLabel}
        >
          {children}
          {morePresence.entries.map((entry) => {
            const leaving = entry.phase === "exit";
            return (
              <li
                key={entry.key}
                ref={(element) =>
                  attachSidebarRowMotion(
                    element,
                    entry.phase,
                    "mcb-row-open",
                    "mcb-row-close",
                    (phase) =>
                      phase === "exit"
                        ? morePresence.exited(entry.key)
                        : morePresence.entered(entry.key),
                  )
                }
                className="mcb-tree-item"
                data-presence={entry.phase === "steady" ? undefined : entry.phase}
                inert={leaving || undefined}
                onAnimationEnd={(event) => {
                  if (event.target !== event.currentTarget || entry.phase === "steady") return;
                  if (
                    event.animationName !==
                    (entry.phase === "enter" ? "mcb-row-open" : "mcb-row-close")
                  ) {
                    return;
                  }
                  if (entry.phase === "exit") morePresence.exited(entry.key);
                  else morePresence.entered(entry.key);
                }}
              >
                <div className="mcb-clip">
                  <Link
                    to={to}
                    className="mfs-sub"
                    aria-label={gt`${{ count: entry.item }} more at work`}
                  >
                    <MatterLiveText
                      className="mfs-t mfs-more"
                      text={gt`${{ count: entry.item }} more`}
                      hold={leaving}
                    />
                  </Link>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
    </li>
  );
}
