/* oxlint-disable shadcn/no-unknown-classes -- mk-row and mk-menu-text are Matter kit primitives. */
import { RegistryContext, useAtomMount } from "@effect/atom-react";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  AuthOrchestrationOperateScope,
  type MatterBotActivity,
  type MatterBotTopic,
  type MatterBotTopicCreateRequest,
  type MatterBotWithActivity,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { T, useGT } from "gt-react";
import {
  ArchiveIcon,
  CheckIcon,
  MessagesSquareIcon,
  SlidersHorizontalIcon,
  PlusIcon,
  Undo2Icon,
} from "lucide-react";
import { useContext, useRef, useState, type ReactNode } from "react";

import type { MatterApiConfig } from "../../../addons/matterApi";
import { useThreadActions } from "../../../hooks/useThreadActions";
import { randomUUID } from "../../../lib/utils";
import { useQuietThreadShell, waitForThreadShell } from "../../../state/entities";
import { useEnvironmentQuery } from "../../../state/query";
import { readEnvironmentScope, useEnvironmentSessionId } from "../../../state/session";
import { threadFamilies } from "../../../state/threads";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../../ui/popover";
import { Spinner } from "../../ui/spinner";
import { MatterBotTopicDefault } from "./MatterBotTopicDefault";
import { MatterBotTopicModelsDialog } from "./MatterBotTopicModelsDialog";
import { MatterBotTranscript } from "./MatterBotTranscript";
import { matterBotErrorMessage, matterBotsApi, useMatterBotsQuery } from "./matterBotsApi";
import {
  botChatBelongsTo,
  botTopicActivity,
  createdBotTopic,
  topicsForBot,
} from "./matterBotTopics.logic";

const noFamily = Atom.make(null);

export function useBotChats(
  config: MatterApiConfig | null,
  bot: MatterBotWithActivity | null,
  main: ScopedThreadRef | null,
  topic: string | undefined,
  revision: number,
) {
  const registry = useContext(RegistryContext);
  // Older settled chats, including Main, can be absent from the initial shell.
  useAtomMount(main ? threadFamilies.mountAtom(main.environmentId, main.threadId) : noFamily);
  const family = useEnvironmentQuery(
    main ? threadFamilies.familyAtom(main.environmentId, main.threadId) : null,
  );
  const mainShell = useQuietThreadShell(main);
  const mainReady = !!(
    main &&
    bot &&
    mainShell?.id === main.threadId &&
    botChatBelongsTo(mainShell, main, bot.projectId)
  );
  const [open, setOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const botId = bot?.topicsSupported === true ? bot.id : null;
  const query = useMatterBotsQuery(
    config && main && botId && (open || topic !== undefined)
      ? JSON.stringify([main, botId, topic, revision, attempt])
      : null,
    (signal) =>
      config && botId
        ? matterBotsApi.topics(
            config,
            botId,
            AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
          )
        : Promise.resolve(null),
  );
  const topics =
    botId && main && config && !query.error ? topicsForBot(query.data, main, botId) : null;
  const selected = topics?.find((row) => row.threadId === topic);
  const threadRef =
    topic === undefined
      ? main
      : selected && main
        ? { environmentId: main.environmentId, threadId: selected.threadId }
        : null;
  const shell = useQuietThreadShell(threadRef);
  const ready =
    mainReady &&
    shell &&
    shell.id === threadRef?.threadId &&
    botChatBelongsTo(shell, main, mainShell.projectId);
  const refresh = () => setAttempt((value) => value + 1);
  return {
    bot,
    mainShell,
    mainReady,
    selected,
    topics,
    open,
    setOpen,
    refresh,
    threadRef: ready ? threadRef : null,
    shell: ready ? shell : null,
    loading: query.loading,
    pending:
      ((!mainShell || (selected && !shell)) && family.isPending) ||
      (topic !== undefined && !selected && query.loading),
    retry: () => {
      refresh();
      if (main) threadFamilies.refresh(registry, main.environmentId, main.threadId);
    },
  };
}

interface ChatsProps {
  chats: ReturnType<typeof useBotChats>;
  main: ScopedThreadRef;
  config: MatterApiConfig;
  botId: string;
  writable: boolean;
  topic?: string | undefined;
  onSelect: (topic: ThreadId | undefined) => void;
  label: (activity: MatterBotActivity) => string;
}

export function MatterBotChats(props: ChatsProps) {
  const gt = useGT();
  const { chats, topic } = props;
  const [review, setReview] = useState<string | null>(null);
  const [modelsReview, setModelsReview] = useState<string | null>(null);
  const sessionId = useEnvironmentSessionId(props.main.environmentId);
  const bot = chats.bot;
  const projectId = chats.mainShell?.projectId;
  const modelsKey =
    props.writable &&
    sessionId &&
    projectId &&
    bot?.topicModelsSupported === true &&
    bot.enabled &&
    !bot.archivedAt &&
    bot.id === props.botId &&
    bot.mainThreadId === props.main.threadId
      ? JSON.stringify([
          props.main,
          props.config.baseUrl,
          sessionId,
          projectId,
          bot.id,
          bot.lastRestore,
          bot.providerInstanceId,
          bot.model,
          bot.options,
        ])
      : null;
  if (modelsReview && modelsReview !== modelsKey) setModelsReview(null);
  const reset =
    props.writable &&
    chats.bot &&
    chats.threadRef &&
    chats.shell &&
    chats.mainShell &&
    chats.selected &&
    chats.selected.threadId === topic ? (
      <MatterBotTopicDefault
        main={props.main}
        projectId={chats.mainShell.projectId}
        bot={chats.bot}
        row={chats.selected}
        shell={chats.shell}
        refreshing={chats.loading}
        review={review}
        onReview={(id) => {
          chats.setOpen(false);
          setReview(id);
        }}
      />
    ) : null;
  const title =
    topic === undefined ? gt`Main` : chats.shell?.title || chats.selected?.title || gt`Chats`;
  const hint = gt`Chats · ${{ title }}`;
  return (
    <>
      <Popover
        open={chats.open}
        onOpenChange={(open) => {
          if (open) {
            setReview(null);
            chats.refresh();
          }
          chats.setOpen(open);
        }}
      >
        <Tooltip>
          <TooltipTrigger
            render={
              <PopoverTrigger
                render={
                  <Button
                    variant="ghost"
                    size={topic === undefined ? "icon-sm" : "compact"}
                    data-matter-bot-topic-trigger=""
                    aria-label={hint}
                  />
                }
              />
            }
          >
            <MessagesSquareIcon />
            {topic !== undefined ? (
              <span className="max-w-24 truncate @max-[52rem]/bot-toolbar:hidden">{title}</span>
            ) : null}
          </TooltipTrigger>
          <TooltipPopup side="bottom">{hint}</TooltipPopup>
        </Tooltip>
        <PopoverPopup align="start" width="md" padding="compact" touchBackdrop>
          {chats.open && (
            <ChatList
              {...props}
              reset={reset}
              currentTitle={title}
              reviewModels={
                modelsKey
                  ? () => {
                      chats.setOpen(false);
                      setModelsReview(modelsKey);
                    }
                  : null
              }
            />
          )}
        </PopoverPopup>
      </Popover>
      {!chats.open && review !== null && reset}
      {modelsKey && modelsReview === modelsKey && bot && projectId && sessionId && (
        <MatterBotTopicModelsDialog
          main={props.main}
          projectId={projectId}
          bot={bot}
          sessionId={sessionId}
          config={props.config}
          onClose={() => setModelsReview(null)}
          onRefresh={chats.retry}
        />
      )}
    </>
  );
}

function ChatList({
  chats,
  main,
  config,
  botId,
  writable,
  topic,
  onSelect,
  label,
  reset,
  currentTitle,
  reviewModels,
}: ChatsProps & { reset: ReactNode; currentTitle: string; reviewModels: (() => void) | null }) {
  const gt = useGT();
  const { settleThread, unsettleThread } = useThreadActions();
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState<ThreadId | null>(null);
  const [failed, setFailed] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const needle = search.trim().toLocaleLowerCase();
  const matches = (row: MatterBotTopic) => row.title.toLocaleLowerCase().includes(needle);
  const visible = chats.topics?.filter(matches) ?? [];
  const archived = visible.filter((row) => row.archived);
  const select = (id: ThreadId | undefined) => {
    chats.setOpen(false);
    onSelect(id);
  };
  const changeArchive = async (row: MatterBotTopic) => {
    if (
      busy ||
      !writable ||
      row.threadId === main.threadId ||
      !readEnvironmentScope(main.environmentId, AuthOrchestrationOperateScope)
    )
      return;
    setBusy(row.threadId);
    setFailed(false);
    const target = { environmentId: main.environmentId, threadId: row.threadId };
    const result = row.archived ? await unsettleThread(target) : await settleThread(target);
    if (!list.current) return;
    setBusy(null);
    if (result._tag !== "Success") {
      setFailed(true);
      return;
    }
    chats.refresh();
    if (!row.archived && topic === row.threadId) select(undefined);
  };
  const projectId = chats.mainShell?.projectId;
  if (!projectId) return null;
  const renderRow = (row: MatterBotTopic) => (
    <ChatRow
      key={row.threadId}
      main={main}
      projectId={projectId}
      row={row}
      selected={topic === row.threadId}
      label={label}
      select={() => select(row.threadId)}
      changeArchive={writable ? () => void changeArchive(row) : null}
      busy={busy !== null || chats.loading}
    />
  );
  if (creating && writable)
    return (
      <NewChat
        config={config}
        main={main}
        botId={botId}
        onCancel={() => setCreating(false)}
        onCreated={select}
      />
    );
  return (
    <div className="flex flex-col gap-2" ref={list}>
      <div className="flex items-center justify-between gap-2">
        <PopoverTitle>
          <T>Chats</T>
        </PopoverTitle>
        {writable && (
          <Button
            size="xs"
            variant="ghost"
            disabled={!!busy || !chats.topics}
            onClick={() => setCreating(true)}
          >
            <PlusIcon />
            <T>New chat</T>
          </Button>
        )}
      </div>
      <Input
        type="search"
        size="sm"
        placeholder={gt`Find a chat`}
        aria-label={gt`Find a chat`}
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      <div className="-mx-1 max-h-[min(50vh,23rem)] overflow-y-auto">
        <ChatRow
          main={main}
          projectId={projectId}
          selected={topic === undefined}
          label={label}
          select={() => select(undefined)}
        />
        {visible.filter((row) => !row.archived).map(renderRow)}
        {archived.length > 0 && (
          <>
            <div className="mk-menu-label">
              <T>Settled</T>
            </div>
            {archived.map(renderRow)}
          </>
        )}
        {chats.loading && !chats.topics ? (
          <div className="grid place-items-center py-2" role="status" aria-label={gt`Loading`}>
            <Spinner />
          </div>
        ) : !chats.topics || failed ? (
          <div className="flex items-center justify-between gap-2 p-2 text-xs" role="alert">
            {failed ? gt`Could not update this chat` : gt`Could not load chats`}
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                setFailed(false);
                chats.retry();
              }}
            >{gt`Retry`}</Button>
          </div>
        ) : needle && !visible.length ? (
          <div className="p-2 text-xs text-muted-foreground">{gt`No matching chats`}</div>
        ) : null}
      </div>
      {!busy && chats.selected && matches(chats.selected) && reset}
      {!busy && !needle && reviewModels && (
        <div className="flex border-t pt-2">
          <Button size="xs" variant="ghost" onClick={reviewModels}>
            <SlidersHorizontalIcon />
            <T>Review chat models…</T>
          </Button>
        </div>
      )}
      {!busy &&
        !needle &&
        chats.bot?.id === botId &&
        chats.bot.mainThreadId === main.threadId &&
        chats.threadRef &&
        chats.threadRef.threadId === (topic ?? main.threadId) && (
          <MatterBotTranscript
            main={main}
            thread={chats.threadRef}
            projectId={projectId}
            title={currentTitle}
            onDone={() => chats.setOpen(false)}
          />
        )}
    </div>
  );
}

function ChatRow({
  main,
  projectId,
  row,
  selected,
  label,
  select,
  changeArchive,
  busy,
}: {
  main: ScopedThreadRef;
  projectId: EnvironmentThreadShell["projectId"];
  row?: MatterBotTopic;
  selected: boolean;
  label: ChatsProps["label"];
  select: () => void;
  changeArchive?: (() => void) | null;
  busy?: boolean;
}) {
  const gt = useGT();
  const shell = useQuietThreadShell(
    row ? { environmentId: main.environmentId, threadId: row.threadId } : main,
  );
  if (shell && !botChatBelongsTo(shell, main, projectId)) return null;
  const activity = botTopicActivity(shell, row);
  const active = activity !== "idle" && activity !== "failed";
  const title = row ? shell?.title || row.title : gt`Main`;
  const action = row?.archived ? gt`Restore ${{ title }}` : gt`Settle ${{ title }}`;
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        className="mk-row min-h-8 min-w-0 flex-1"
        aria-current={selected ? "page" : undefined}
        onClick={select}
      >
        <span className="mk-menu-text">{title}</span>
        {activity !== "idle" && <span className="mk-menu-hint">{label(activity)}</span>}
        {selected ? (
          <CheckIcon />
        ) : shell && hasUnseenCompletion(shell) ? (
          <span
            className="size-1.5 shrink-0 rounded-full bg-primary"
            role="img"
            aria-label={gt`Unread`}
          />
        ) : null}
      </button>
      {row && changeArchive && (
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={action}
          title={action}
          disabled={
            busy ||
            !shell ||
            (!row.archived && active) ||
            row.archived !== (shell.settledOverride === "settled")
          }
          onClick={changeArchive}
        >
          {row.archived ? <Undo2Icon /> : <ArchiveIcon />}
        </Button>
      )}
    </div>
  );
}

function NewChat({
  main,
  config,
  botId,
  onCancel,
  onCreated,
}: Pick<ChatsProps, "main" | "config" | "botId"> & {
  onCancel: () => void;
  onCreated: (id: ThreadId) => void;
}) {
  const gt = useGT();
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const attempt = useRef<MatterBotTopicCreateRequest | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const create = async () => {
    if (
      busy ||
      !title.trim() ||
      !readEnvironmentScope(main.environmentId, AuthOrchestrationOperateScope)
    )
      return;
    const request = attempt.current ?? {
      environmentId: main.environmentId,
      title: title.trim(),
      clientNonce: randomUUID(),
    };
    attempt.current = request;
    setBusy(true);
    setError(null);
    try {
      const result = await matterBotsApi.createTopic(config, botId, request);
      if (!form.current) return;
      const id = createdBotTopic(request, result);
      if (id) {
        // The POST can beat the shell delta. Never offer the previous chat during that gap.
        await waitForThreadShell(result);
        if (form.current) onCreated(id);
        return;
      }
      setError(gt`Could not open the chat`);
    } catch (reason) {
      setError(matterBotErrorMessage(reason));
    }
    setBusy(false);
  };
  return (
    <form
      ref={form}
      className="flex flex-col gap-3 py-1"
      onSubmit={(event) => {
        event.preventDefault();
        void create();
      }}
    >
      <PopoverTitle>
        <T>New chat</T>
      </PopoverTitle>
      <Input
        autoFocus
        size="sm"
        maxLength={100}
        placeholder={gt`Chat name`}
        aria-label={gt`Chat name`}
        value={title}
        disabled={busy}
        onChange={(event) => {
          setTitle(event.target.value);
          setError(null);
          attempt.current = null;
        }}
      />
      <p className="text-xs text-muted-foreground">
        <T>Start with an empty chat. This bot still shares its memory across chats.</T>
      </p>
      {error && (
        <p role="alert" className="text-xs wrap-anywhere text-destructive-foreground">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="outline" size="sm" disabled={busy} onClick={onCancel}>
          <T>Cancel</T>
        </Button>
        <Button type="submit" size="sm" disabled={busy || !title.trim()}>
          {busy ? <Spinner /> : error ? gt`Retry` : gt`Create`}
        </Button>
      </div>
    </form>
  );
}
