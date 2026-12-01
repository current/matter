import type { CanvasCommentThread, CanvasWork } from "@t3tools/contracts";
import { useState } from "react";
import { useGT, useMessages } from "gt-react";
import { FunnelIcon } from "../icons";
import { formatRelativeTimeLabel } from "~/timestampFormat";
import { cn } from "~/lib/utils";
import { Button } from "../../ui/button";
import { IconButton } from "../ui/icon-button";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
  MenuPopup,
} from "../../ui/menu";
import { SearchInput } from "../ui/search-input";
import {
  canvasCommentTarget,
  isCommentUnread,
  revealCanvasComment,
  useCanvasCommentActions,
} from "./CanvasComments";
import { useCanvasEditor } from "./CanvasEditorContext";
import {
  agentReplies,
  CommentAgentGlyph,
  CommentAvatar,
  useCommentUserInitial,
} from "./CommentPin";

/**
 * The count beside the panel's "Comments" tab: the open threads the panel lists, on every page
 * of the work (resolved ones are listed apart and not counted).
 */
export function canvasCommentCount(work: Pick<CanvasWork, "pages">): number {
  return work.pages.reduce(
    (count, page) => count + page.comments.filter((thread) => thread.status === "open").length,
    0,
  );
}

type Sort = "newest" | "oldest" | "page";
type Author = "anyone" | "user" | "agent";
type PageFilter = "any" | "current";
/** "Show resolved" is remembered per execution host. */
const SHOW_RESOLVED_KEY = "mattr:design-comments-show-resolved";

const lastActivity = (thread: CanvasCommentThread) => thread.messages.at(-1)!.createdAt;

const readShowResolved = () => {
  try {
    return localStorage.getItem(SHOW_RESOLVED_KEY) !== "false";
  } catch {
    return true;
  }
};

/**
 * The Comments panel: every thread of the work,
 * with Search, Sort (Newest first, Oldest first, By page), author and page filters and a stored
 * Show resolved toggle; unread threads carry a dot. A row opens its thread on the canvas,
 * switching to its page, and pans to the pin (showing comments again if ⇧C hid them); resolved
 * rows reopen in place unless the work is read only.
 */
export function CanvasCommentsPanel({ className }: { className?: string }) {
  const gt = useGT();
  const editor = useCanvasEditor();
  const { work, page, activeCommentId } = editor;
  const actions = useCanvasCommentActions();
  const userInitial = useCommentUserInitial();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("newest");
  const [author, setAuthor] = useState<Author>("anyone");
  const [pageFilter, setPageFilter] = useState<PageFilter>("any");
  const [showResolved, setShowResolved] = useState(readShowResolved);
  const toggleResolved = (value: boolean) => {
    setShowResolved(value);
    try {
      localStorage.setItem(SHOW_RESOLVED_KEY, String(value));
    } catch {
      /* A remembered toggle is a convenience only. */
    }
  };
  const pageOrder = new Map(work.pages.map((item, at) => [item.id, at]));
  const all = work.pages.flatMap((item) => item.comments.map((thread) => ({ thread, page: item })));
  const needle = query.trim().toLowerCase();
  const shown = all
    .filter(({ thread, page: owner }) => {
      if (!showResolved && thread.status === "resolved") return false;
      if (pageFilter === "current" && owner.id !== page.id) return false;
      if (author !== "anyone" && thread.messages[0]!.author.kind !== author) return false;
      if (!needle) return true;
      return thread.messages.some((message) => message.text.toLowerCase().includes(needle));
    })
    .toSorted((a, b) => {
      if (sort === "page") {
        const byPage = pageOrder.get(a.page.id)! - pageOrder.get(b.page.id)!;
        if (byPage !== 0) return byPage;
      }
      const byTime = lastActivity(a.thread).localeCompare(lastActivity(b.thread));
      return sort === "oldest" ? byTime : -byTime;
    });
  const open = shown.filter(({ thread }) => thread.status === "open");
  const resolved = shown.filter(({ thread }) => thread.status === "resolved");
  const row = ({ thread, page: owner }: (typeof all)[number]) => (
    <CommentRow
      key={thread.id}
      thread={thread}
      title={owner.id === page.id ? canvasCommentTarget(editor, thread) : owner.title}
      pageTitle={sort === "page" || pageFilter === "any" ? owner.title : null}
      active={thread.id === activeCommentId}
      userInitial={userInitial}
      onSelect={() =>
        owner.id === page.id
          ? revealCanvasComment(editor, thread)
          : editor.openComment({ threadId: thread.id, pageId: owner.id })
      }
      // A read-only (archived) work keeps its threads as they are.
      onReopen={owner.id === page.id && !editor.readOnly ? () => void actions.reopen(thread) : null}
    />
  );
  return (
    <div
      role="region"
      aria-label={gt("Comments")}
      data-canvas-comments-list=""
      className={cn("flex min-h-0 flex-col", className)}
    >
      {all.length === 0 ? (
        <p className="px-3 py-6 text-center text-xs text-muted-foreground">
          {gt("No comments yet. Press C to pin one on the canvas.")}
        </p>
      ) : (
        <>
          <div className="flex shrink-0 items-center gap-1 px-2 pt-2 pb-1">
            <div className="min-w-0 flex-1">
              <SearchInput
                size="sm"
                value={query}
                placeholder={gt("Search comments")}
                aria-label={gt("Search comments")}
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
            <Menu>
              <MenuTrigger
                render={
                  <IconButton
                    label={gt("Sort and filter")}
                    tooltip={gt("Sort and filter")}
                  >
                    <FunnelIcon className="size-3.5" />
                  </IconButton>
                }
              >
                <FunnelIcon className="size-3.5" />
              </MenuTrigger>
              <MenuPopup align="end" className="w-52">
                <MenuGroup>
                  <MenuGroupLabel>{gt("Sort")}</MenuGroupLabel>
                  <MenuRadioGroup value={sort} onValueChange={(value) => setSort(value as Sort)}>
                    <MenuRadioItem value="newest">
                      {gt("Newest first")}
                    </MenuRadioItem>
                    <MenuRadioItem value="oldest">
                      {gt("Oldest first")}
                    </MenuRadioItem>
                    <MenuRadioItem value="page">
                      {gt("By page")}
                    </MenuRadioItem>
                  </MenuRadioGroup>
                </MenuGroup>
                <MenuSeparator />
                <MenuGroup>
                  <MenuGroupLabel>{gt("Author")}</MenuGroupLabel>
                  <MenuRadioGroup
                    value={author}
                    onValueChange={(value) => setAuthor(value as Author)}
                  >
                    <MenuRadioItem value="anyone">
                      {gt("Anyone")}
                    </MenuRadioItem>
                    <MenuRadioItem value="user">{gt("You")}</MenuRadioItem>
                    <MenuRadioItem value="agent">{gt("Agent")}</MenuRadioItem>
                  </MenuRadioGroup>
                </MenuGroup>
                <MenuSeparator />
                <MenuGroup>
                  <MenuGroupLabel>{gt("Page")}</MenuGroupLabel>
                  <MenuRadioGroup
                    value={pageFilter}
                    onValueChange={(value) => setPageFilter(value as PageFilter)}
                  >
                    <MenuRadioItem value="any">
                      {gt("Any page")}
                    </MenuRadioItem>
                    <MenuRadioItem value="current">
                      {gt("This page")}
                    </MenuRadioItem>
                  </MenuRadioGroup>
                </MenuGroup>
                <MenuSeparator />
                <MenuCheckboxItem checked={showResolved} onCheckedChange={toggleResolved}>
                  {gt("Show resolved")}
                </MenuCheckboxItem>
              </MenuPopup>
            </Menu>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto pb-2">
            {shown.length === 0 ? (
              <p className="px-3 py-6 text-center text-xs text-muted-foreground">
                {gt("No comments match your filters")}
              </p>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2 px-3.5 pt-1 pb-1 text-2xs text-muted-foreground">
                  <span className="shrink-0">
                    {gt("Open · {count}", { count: open.length })}
                  </span>
                </div>
                <ul className="flex flex-col gap-px px-1.5">{open.map(row)}</ul>
                {resolved.length > 0 && (
                  <div className="flex flex-col gap-px px-1.5 pt-2.5">
                    <span className="px-2 py-1 text-2xs text-muted-foreground">
                      {gt("Resolved · {count}", { count: resolved.length })}
                    </span>
                    <ul className="flex flex-col gap-px">{resolved.map(row)}</ul>
                  </div>
                )}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function CommentRow({
  thread,
  title,
  pageTitle,
  active,
  userInitial,
  onSelect,
  onReopen,
}: {
  thread: CanvasCommentThread;
  title: string;
  /** The thread's page, when the list spans pages. */
  pageTitle: string | null;
  active: boolean;
  userInitial: string | null;
  onSelect: () => void;
  onReopen: (() => void) | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const first = thread.messages[0]!;
  const resolved = thread.status === "resolved";
  const replies = agentReplies(thread);
  const lastReply = replies.at(-1);
  const unread = !resolved && isCommentUnread(thread);
  return (
    <li className="relative">
      <button
        type="button"
        data-active={active || undefined}
        aria-current={active || undefined}
        data-comment-row={thread.id}
        className={cn(
          "flex w-full items-start gap-2 rounded-md px-2 py-1.75 text-start text-[13px] outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-active:bg-accent",
          resolved && onReopen && "pe-20",
        )}
        onClick={onSelect}
      >
        <CommentAvatar author={first.author} userInitial={userInitial} resolved={resolved} />
        <div className="flex min-w-0 flex-1 flex-col gap-px">
          <div className="flex items-baseline justify-between gap-2">
            <span
              className={cn(
                "truncate text-2xs font-medium",
                resolved ? "text-muted-foreground" : "text-foreground",
              )}
            >
              {title}
              {pageTitle && pageTitle !== title ? (
                <span className="font-normal text-muted-foreground">{` · ${pageTitle}`}</span>
              ) : null}
            </span>
            {!resolved && (
              <span className="flex shrink-0 items-center gap-1 text-2xs text-muted-foreground">
                {unread && (
                  <span
                    role="img"
                    aria-label={gt("Unread")}
                    data-comment-unread=""
                    className="size-1.5 rounded-full bg-primary"
                  />
                )}
                {formatRelativeTimeLabel(lastActivity(thread), undefined, messages)}
              </span>
            )}
          </div>
          <span
            className={cn(
              "line-clamp-2 text-xs break-words",
              resolved ? "text-muted-foreground" : "text-foreground",
            )}
          >
            {first.text}
          </span>
          {lastReply && !resolved && (
            <span className="flex items-center gap-1 pt-0.5 text-2xs text-muted-foreground">
              <CommentAgentGlyph author={lastReply.author} className="size-2.5" />
              {gt("Agent replied · {count}", { count: replies.length })}
            </span>
          )}
        </div>
      </button>
      {resolved && onReopen && (
        <Button
          variant="outline"
          size="xs"
          className="absolute end-2 top-1/2 -translate-y-1/2"
          onClick={onReopen}
        >
          {gt("Reopen")}
        </Button>
      )}
    </li>
  );
}
