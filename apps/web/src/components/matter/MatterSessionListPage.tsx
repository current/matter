import { compactAge } from "@t3tools/client-runtime/matter/timeline-feed";
import { useGT } from "gt-react";
import { PlusIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { MatterInsetPage } from "../MatterInsetPage";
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
  running: "text-success-foreground",
  failed: "text-destructive-foreground",
  done: "text-muted-foreground",
};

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
  ].filter((group) => group.rows.length > 0);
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
            <p className="px-3 text-sm text-muted-foreground">{gt`Loading…`}</p>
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
          {groups.map((group) => (
            <section
              key={group.key}
              data-matter-work-group=""
              aria-label={group.label}
              className="space-y-0.5"
            >
              <div
                data-matter-work-section=""
                className="flex items-center gap-2 px-3 pb-1 text-xs font-medium text-muted-foreground"
              >
                <h2 className="shrink-0">{group.label}</h2>
                <span className="shrink-0 tabular-nums">{group.rows.length}</span>
              </div>
              {group.rows.map((item) => (
                <SessionRow key={item.key} item={item} nowMs={nowMs} />
              ))}
            </section>
          ))}
        </WorkspacePageContainer>
      </div>
    </MatterInsetPage>
  );
}

function SessionRow({ item, nowMs }: { item: MatterSessionListItem; nowMs: number }) {
  const gt = useGT();
  const age = compactAge(item.updatedAt, nowMs);
  const dot = item.state === "done" && item.unread ? "bg-info" : DOT[item.state];
  return (
    <div data-matter-work-row="" className="flex items-center rounded-md hover:bg-accent/60">
      <button
        type="button"
        onClick={item.open}
        aria-label={[
          item.title,
          item.state === "done" ? null : item.stateLabel,
          item.unread ? gt`Unread` : null,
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
            className={cn("block truncate text-sm", item.unread && "font-semibold")}
          >
            {item.title}
          </span>
          {item.meta ? (
            <span data-matter-work-meta="" className="block truncate text-xs text-muted-foreground">
              {item.meta}
            </span>
          ) : null}
        </span>
        <span className={cn("shrink-0 text-xs tabular-nums", INK[item.state])}>
          {item.state === "done" ? age : item.stateLabel}
        </span>
      </button>
    </div>
  );
}
