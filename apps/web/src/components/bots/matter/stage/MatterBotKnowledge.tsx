/* oxlint-disable shadcn/no-unknown-classes -- mk-row comes from matter/kit.css. */
import type {
  MatterBotMemoryFile,
  MatterBotMemoryOwnerScope,
  MatterBotRecallHit,
} from "@t3tools/contracts/matterNativeBots";
import { parseThreadLinkHref } from "@t3tools/shared/threadLinks";
import { useGT, useMessages, part, plural } from "gt-react";
import {
  BookOpenIcon,
  BrainIcon,
  CalendarDaysIcon,
  FileTextIcon,
  MessageSquareIcon,
  ScrollTextIcon,
  SearchIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import type { MatterApiConfig } from "../../../../addons/matterApi";
import { useDebouncedValue } from "../../../../state/queries";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import { useOpenThreadPage } from "../../../workflows/WorkflowThreadPane";
import { Button } from "../../../ui/button";
import { Empty, EmptyHeader, EmptyTitle } from "../../../ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../../../ui/input-group";
import { Spinner } from "../../../ui/spinner";
import { memoryFileTitle, memoryLineText } from "../matterBotMemoryLines.logic";
import {
  isSharedMemoryUnsupported,
  matterBotErrorMessage,
  matterBotsApi,
  useMatterBotsQuery,
  useMatterBotsRevision,
} from "../matterBotsApi";

const JOURNAL_SHOWN = 5;

/** The first line that says something: not a heading, comment or blank. */
function firstLine(content: string): string {
  const line = content
    .replace(/<!--[\s\S]*?-->/g, "")
    .split(/\r?\n/)
    .find((value) => value.trim() && !/^\s*#/.test(value) && !/^\s*([-*_])\s*\1\s*\1/.test(value));
  return line ? memoryLineText(line) : "";
}

function KnowledgeFile({
  config,
  botId,
  file,
  scope = "personal",
  title,
  icon,
  onOpen,
}: {
  readonly config: MatterApiConfig;
  readonly botId: string;
  readonly file: MatterBotMemoryFile;
  readonly scope?: MatterBotMemoryOwnerScope;
  readonly title: string;
  readonly icon: React.ReactNode;
  readonly onOpen: (path: string) => void;
}) {
  const messages = useMessages();
  const read = useMatterBotsQuery(
    file.bytes > 0 && file.bytes <= 64 * 1024 ? `${scope}:${file.sha256}` : null,
    () =>
      scope === "shared"
        ? matterBotsApi.readSharedMemory(config, file.path)
        : matterBotsApi.readMemory(config, botId, file.path),
  );
  const excerpt = read.data?.file.sha256 === file.sha256 ? firstLine(read.data.content) : "";
  const updated = formatRelativeTimeLabel(file.updatedAt, messages);
  return (
    <li>
      <button
        type="button"
        className="mk-row flex w-full min-w-0 items-center text-start focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        data-matter-bot-knowledge-file=""
        onClick={() => onOpen(file.path)}
      >
        <span
          aria-hidden
          className="grid size-9 shrink-0 place-items-center rounded-lg bg-current/10 text-(--mk-accent) [&_svg]:size-5"
        >
          {icon}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5 py-2.5 ps-1">
          <span className="flex min-w-0 items-baseline gap-2">
            <bdi className="min-w-0 flex-1 truncate text-sm font-medium">{title}</bdi>
            {updated ? (
              <time dateTime={file.updatedAt} className="shrink-0 text-xs text-secondary-label">
                {updated}
              </time>
            ) : null}
          </span>
          {excerpt ? (
            <span className="line-clamp-2 text-xs text-secondary-label wrap-anywhere" dir="auto">
              {excerpt}
            </span>
          ) : null}
        </span>
      </button>
    </li>
  );
}

function Section({
  title,
  children,
}: {
  readonly title: string;
  readonly children: React.ReactNode;
}) {
  return (
    <section className="px-2" data-matter-bot-knowledge-section="">
      <h3 className="px-2 pt-4 pb-1 text-xs font-semibold text-secondary-label">{title}</h3>
      <ul>{children}</ul>
    </section>
  );
}

/**
 * The bot's knowledge in the stage's Library: its memory files by kind, and a search through them
 * and its chats. Everything opens in the memory editor, at the line a search found.
 */
export function MatterBotKnowledge({
  config,
  botId,
  onOpen,
}: {
  readonly config: MatterApiConfig;
  readonly botId: string;
  /** Opens the memory editor; `line` is 1-based. */
  readonly onOpen: (path: string, line?: number, scope?: MatterBotMemoryOwnerScope) => void;
}) {
  const gt = useGT();
  const openThread = useOpenThreadPage();
  const revision = useMatterBotsRevision();
  const files = useMatterBotsQuery(`${botId}:${revision}`, () =>
    matterBotsApi.memoryFiles(config, botId),
  );
  const [retries, setRetries] = useState(0);
  const sharedFiles = useMatterBotsQuery(`shared:${revision}:${retries}`, () =>
    matterBotsApi.sharedMemoryFiles(config).catch((error: unknown) => {
      if (isSharedMemoryUnsupported(error)) return null;
      throw error;
    }),
  );
  const [draft, setDraft] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const query = useDebouncedValue(draft.trim(), 220);
  const hits = useMatterBotsQuery(query ? JSON.stringify([botId, query, revision]) : null, () =>
    matterBotsApi.recall(config, botId, query),
  );
  const list = files.data ?? [];
  const sharedList = (sharedFiles.data ?? []).filter((file) => file.path !== "ARCHIVE.md");
  const byPrefix = (prefix: string) =>
    list
      .filter((file) => file.path.startsWith(prefix))
      .sort((a, b) => a.path.localeCompare(b.path));
  const core = list.filter((file) => !file.path.includes("/"));
  const topics = byPrefix("topics/");
  const playbooks = byPrefix("playbooks/");
  const journal = byPrefix("journal/").reverse().slice(0, JOURNAL_SHOWN);
  const clear = () => {
    setDraft("");
    field.current?.focus();
  };
  const openHit = (hit: MatterBotRecallHit) => {
    if (!hit.source.startsWith("message/"))
      return onOpen(hit.source, hit.part + 1, hit.scope === "shared" ? "shared" : "personal");
    const thread = parseThreadLinkHref(hit.link);
    if (thread?.environmentId)
      openThread({ environmentId: thread.environmentId, threadId: thread.threadId });
  };
  const searching = draft.trim() !== "";
  const pending = query !== draft.trim() || hits.loading;
  const results = searching && !pending && !hits.error ? (hits.data ?? []) : null;
  const row = (
    file: MatterBotMemoryFile,
    title: string,
    icon: React.ReactNode,
    scope: MatterBotMemoryOwnerScope = "personal",
  ) => (
    <KnowledgeFile
      key={`${scope}:${file.path}`}
      config={config}
      botId={botId}
      file={file}
      scope={scope}
      title={title}
      icon={icon}
      onOpen={(path) => onOpen(path, undefined, scope)}
    />
  );

  return (
    <div
      data-matter-bot-knowledge=""
      className="mx-auto flex min-h-0 w-full min-w-0 max-w-3xl flex-1 flex-col overflow-y-auto pb-3"
    >
      <div className="flex items-center gap-2 px-4 pt-3">
        <div className="min-w-0 flex-1">
          <InputGroup>
            <InputGroupAddon>
              <SearchIcon aria-hidden />
            </InputGroupAddon>
            <InputGroupInput
              ref={field}
              type="search"
              size="sm"
              maxLength={2000}
              placeholder={gt`Search memory and chats`}
              aria-label={gt`Search memory and chats`}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape" && draft) {
                  event.preventDefault();
                  event.stopPropagation();
                  clear();
                }
              }}
            />
            {draft ? (
              <InputGroupAddon align="inline-end">
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt`Clear search`}
                  onClick={clear}
                >
                  <XIcon />
                </Button>
              </InputGroupAddon>
            ) : null}
          </InputGroup>
        </div>
      </div>
      {searching ? (
        <>
          <p
            role="status"
            className={results?.length ? "sr-only" : "px-4 pt-3 text-xs text-muted-foreground"}
          >
            {pending
              ? gt`Searching…`
              : hits.error
                ? matterBotErrorMessage(hits.error)
                : results?.length
                  ? gt`${plural({ count: results.length }, { one: part`Found ${{ count: results.length }} entry`, other: part`Found ${{ count: results.length }} entries` })}`
                  : gt`Nothing in memory or chats matches.`}
          </p>
          {results?.length ? (
            <ul aria-label={gt`Search results`} className="px-2 pt-2">
              {results.map((hit) => (
                <li key={`${hit.scope ?? "personal"}:${hit.source}:${hit.part}`}>
                  <button
                    type="button"
                    className="mk-row flex w-full min-w-0 items-center text-start focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                    onClick={() => openHit(hit)}
                  >
                    <span
                      aria-hidden
                      className="grid size-9 shrink-0 place-items-center rounded-lg bg-current/10 text-(--mk-accent) [&_svg]:size-5"
                    >
                      {hit.source.startsWith("message/") ? (
                        <MessageSquareIcon />
                      ) : hit.scope === "shared" ? (
                        <UsersIcon />
                      ) : (
                        <FileTextIcon />
                      )}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5 py-2.5 ps-1">
                      <span className="line-clamp-3 text-sm wrap-anywhere" dir="auto">
                        {memoryLineText(hit.snippet)}
                      </span>
                      <span className="truncate text-xs text-secondary-label">
                        {hit.source.startsWith("message/")
                          ? memoryFileTitle(hit.source, gt)
                          : hit.scope === "shared"
                            ? gt`Shared · ${{ file: memoryFileTitle(hit.source, gt) }}`
                            : hit.scope === "personal"
                              ? gt`Personal · ${{ file: memoryFileTitle(hit.source, gt) }}`
                              : memoryFileTitle(hit.source, gt)}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : files.loading && !files.data ? (
        <div className="grid flex-1 place-items-center" role="status" aria-label={gt`Loading`}>
          <Spinner />
        </div>
      ) : files.error ? (
        <Empty role="status">
          <EmptyHeader>
            <EmptyTitle>{matterBotErrorMessage(files.error)}</EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          {core.length ? (
            <Section title={gt({ context: "bot memory section" })`Core`}>
              {core.map((file) =>
                row(
                  file,
                  memoryFileTitle(file.path, gt),
                  file.path === "MEMORY.md" ? <BrainIcon /> : <FileTextIcon />,
                ),
              )}
            </Section>
          ) : null}
          {topics.length ? (
            <Section title={gt({ context: "bot memory section" })`Topics`}>
              {topics.map((file) => row(file, memoryFileTitle(file.path, gt), <BookOpenIcon />))}
            </Section>
          ) : null}
          {playbooks.length ? (
            <Section title={gt({ context: "bot memory section" })`Playbooks`}>
              {playbooks.map((file) =>
                row(file, memoryFileTitle(file.path, gt), <ScrollTextIcon />),
              )}
            </Section>
          ) : null}
          {journal.length ? (
            <Section title={gt({ context: "bot memory section" })`Journal`}>
              {journal.map((file) =>
                row(file, memoryFileTitle(file.path, gt, true), <CalendarDaysIcon />),
              )}
            </Section>
          ) : null}
          {sharedFiles.data || sharedFiles.error ? (
            <Section title={gt({ context: "bot memory section" })`Shared memory`}>
              {sharedFiles.loading ? (
                <li>
                  <Spinner />
                </li>
              ) : sharedFiles.error ? (
                <li role="alert" className="px-2 text-sm">
                  <p>{matterBotErrorMessage(sharedFiles.error)}</p>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => setRetries((n) => n + 1)}
                  >{gt`Retry`}</Button>
                </li>
              ) : sharedList.length === 0 ? (
                <li className="px-2 text-sm text-secondary-label">{gt`No shared memory files yet.`}</li>
              ) : null}
              {sharedList.map((file) =>
                row(file, memoryFileTitle(file.path, gt), <UsersIcon />, "shared"),
              )}
            </Section>
          ) : null}
        </>
      )}
    </div>
  );
}
