/* oxlint-disable shadcn/no-unknown-classes -- the `mfs-*` and `mcb-*` classes come from the fork stylesheets matter/sidebar.css and matterCrewSidebar.css, which load outside Tailwind. */
import { Link, useLocation } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { MinusIcon } from "lucide-react";
import type { KeyboardEvent, MouseEvent, ReactNode } from "react";

import { CrewStatus } from "./MatterCrewBots";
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
  more,
  foldLabel,
  onMinimize,
  minimizeLabel,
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
  more: number;
  foldLabel: string;
  onMinimize?: (() => void) | undefined;
  minimizeLabel?: string | undefined;
  onContextMenu?: ((event: MouseEvent) => void) | undefined;
  onKeyDown?: ((event: KeyboardEvent) => void) | undefined;
  notice?: ReactNode;
  children: ReactNode;
}) {
  const gt = useGT();
  const [folds, setFolds] = useTimelineFolds();
  const page = useLocation({ select: (location) => location.pathname === to });
  const open = folds[id] ?? true;
  const shown = open && nested > 0;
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
  const line = idle
    ? gt`Nothing running`
    : [rest, state?.word].filter((part) => !!part).join(" · ");
  const fold = nested > 0 || onMinimize !== undefined;
  return (
    <li data-matter-crew-parent={kind}>
      <div
        className="mcb-row"
        data-active={active ? "" : undefined}
        data-unread={unread > 0 ? "" : undefined}
        data-fold={fold ? "" : undefined}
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
            {idle ? <span>{gt`Nothing running`}</span> : rest ? <span>{rest}</span> : null}
            {state ? (
              <span className="mlf-st" data-tone={state.tone}>
                {state.word}
              </span>
            ) : null}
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
        ) : onMinimize ? (
          <button
            type="button"
            className="mcb-fold"
            data-matter-crew-minimize={kind}
            aria-label={minimizeLabel}
            onClick={onMinimize}
          >
            <MinusIcon aria-hidden />
          </button>
        ) : null}
      </div>
      {notice}
      {shown ? (
        <ul className="mfs-tree" aria-label={foldLabel}>
          {children}
          {more > 0 ? (
            <li>
              <Link to={to} className="mfs-sub" aria-label={gt`${{ count: more }} more at work`}>
                <span className="mfs-t mfs-more">{gt`${{ count: more }} more`}</span>
              </Link>
            </li>
          ) : null}
        </ul>
      ) : null}
    </li>
  );
}
