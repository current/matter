/* oxlint-disable shadcn/no-unknown-classes -- the `mfs-*` classes come from the fork stylesheet matter/sidebar.css, which loads outside Tailwind. */
import { Link, useLocation } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ChevronRightIcon, MinusIcon } from "lucide-react";
import type { KeyboardEvent, MouseEvent, ReactNode } from "react";

import { useTimelineFolds } from "./matterTimelineFolds";

/** A Crew parent nests this many sessions at work; "N more" opens its page. */
export const CREW_NEST_LIMIT = 3;

/**
 * One Crew row for a whole service (Claude Cloud, Aside): it opens the service's list page and
 * nests only sessions at work. Finished ones the user hasn't read are a count on the row.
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
  // Open, the nested rows say what waits or runs; folded, the row says it beside what's new.
  const status = shown ? null : waiting > 0 ? (
    <span className="mfs-need">{gt`${{ count: waiting }} need you`}</span>
  ) : running > 0 ? (
    <span className="mfs-st" data-tone="running">
      <span aria-hidden className="mfs-dot bg-success" />
      {gt`${{ count: running }} live`}
    </span>
  ) : null;
  const label = [
    title,
    waiting > 0 ? gt`${{ count: waiting }} need you` : null,
    running > 0 ? gt`${{ count: running }} live` : null,
    unread > 0 ? gt`${{ count: unread }} new` : null,
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <li data-matter-crew-parent={kind}>
      <div
        className="mfs-row"
        data-active={active ? "" : undefined}
        data-unread={unread > 0 || waiting > 0 ? "" : undefined}
        onContextMenu={onContextMenu}
      >
        <Link
          to={to}
          className="mfs-hit"
          aria-label={label}
          aria-current={page ? "page" : undefined}
          onKeyDown={onKeyDown}
        />
        {icon}
        <span className="mfs-t">{title}</span>
        {status}
        {unread > 0 ? <span className="mfs-a">{gt`${{ count: unread }} new`}</span> : null}
        {/* A disclosure chevron at the trailing edge on hover or focus, as in Finder's sidebar. */}
        {nested > 0 ? (
          <button
            type="button"
            className="mfs-fold"
            aria-label={foldLabel}
            aria-expanded={open}
            onClick={() => setFolds((current) => ({ ...current, [id]: !open }))}
          >
            <ChevronRightIcon aria-hidden />
          </button>
        ) : onMinimize ? (
          <button
            type="button"
            className="mfs-fold"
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
