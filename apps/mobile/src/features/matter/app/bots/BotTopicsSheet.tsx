import { useAtomMount, useAtomValue } from "@effect/atom-react";
import { StackActions } from "@react-navigation/native";
import type {
  NativeStackHeaderItem,
  NativeStackNavigationOptions,
} from "@react-navigation/native-stack";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  EnvironmentId,
  EnvironmentRequestInvalidError,
  type MatterBotActivity,
  type MatterBotTopics,
  type ModelSelection,
  type OrchestrationV2ThreadProjection,
  type ThreadId,
} from "@t3tools/contracts";
import { botConversationMarkdown } from "@t3tools/shared/matterBotTranscript";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { AtomRegistry } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { type ReactElement, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, useColorScheme, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import * as Dialog from "../../../../components/ui/Dialog";
import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { appAtomRegistry } from "../../../../state/atom-registry";
import {
  useEnvironmentServerConfig,
  useProject,
  useThreadShells,
} from "../../../../state/entities";
import { orchestrationEnvironment } from "../../../../state/orchestration";
import {
  environmentPresentations,
  useEnvironmentPresentation,
} from "../../../../state/presentation";
import { getQueuedRunEdit } from "../../../../state/queued-run-edit";
import { useEnvironmentQuery } from "../../../../state/query";
import { serverEnvironment } from "../../../../state/server";
import {
  environmentSession,
  readEnvironmentScope,
  useEnvironmentScope,
  useEnvironmentSessionId,
  usePreparedConnection,
} from "../../../../state/session";
import { environmentShell, useEnvironmentShellReadiness } from "../../../../state/shell";
import {
  environmentThreads,
  environmentThreadShells,
  threadEnvironment,
  threadFamilies,
  unconfirmedEnvironmentAtom,
} from "../../../../state/threads";
import { useAtomCommand } from "../../../../state/use-atom-command";
import {
  getComposerDraftSnapshot,
  releaseComposerDraftModelSelection,
  useComposerDraftSettings,
} from "../../../../state/use-composer-drafts";
import { threadHasQueuedMessages, useQueuedThreadKeys } from "../../../../state/use-thread-outbox";
import { useThreadListActions } from "../../../home/useThreadListActions";
import { useThreadQueuedCount } from "../../../threads/ThreadQueueControl";
import {
  matterBotsActions,
  useMachineBot,
  useMatterBots,
  type MachineBot,
} from "../api/matterBots";
import { ChatsUndoNotice } from "../chats/ChatsListParts";
import {
  useMatterNavigation,
  useMatterRoute,
  type MatterRootParamList,
} from "../navigation/matterRoutes";
import { preloadChat, useOpenChat } from "../navigation/useOpenChat";
import { AccessibleMenuView } from "../ui/AccessibleMenuView";
import { successHaptic } from "../ui/haptics";
import { MButton } from "../ui/MButton";
import { MEmptyState } from "../ui/MEmptyState";
import { MCheckmark, MRow, MSection } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MSymbol } from "../ui/MSymbol";
import { useLayoutMargin, useMatterTint, useMatterTintFill } from "../ui/tokens";
import { describeBotError } from "./botErrors";
import { BotStatusMark, useBotStateWords } from "./BotRow";
import {
  botTopicDefault,
  needsBotDefault,
  sameTopicDefault,
  type BotTopicDefault,
} from "./botTopicDefault";
import { activeConversation, conversationActivity, isBotConversation } from "./botTopics";
import { matchesBotTranscriptTarget } from "./botTranscriptTarget";
import { useRoomTime } from "./rooms/RoomRow";
import { shareMarkdownTranscript } from "./rooms/shareRoomTranscript";
import { useBotRequest } from "./useBotRequest";

const isInvalidRequest = Schema.is(EnvironmentRequestInvalidError);

export function BotTopicsSheet() {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const { params } = useMatterRoute<MatterRootParamList, "BotTopics">();
  const environmentId = EnvironmentId.make(params.environmentId);
  const entry = useMachineBot(environmentId, params.botId);
  const session = useEnvironmentSessionId(environmentId);
  const { presentation } = useEnvironmentPresentation(environmentId);
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const { synced, hasError } = useEnvironmentShellReadiness(environmentId);
  const [query, setQuery] = useState("");
  const tint = useMatterTintFill();
  const available =
    canRead &&
    presentation?.connection.phase === "connected" &&
    entry?.bot.topicsSupported === true &&
    entry.bot.mainThreadId === params.mainThreadId;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- another device can pause the bot while this phone has its chat open
  useEffect(() => {
    if (available && session !== null)
      void matterBotsActions.refreshBot(environmentId, params.botId).catch(() => undefined);
  }, [available, environmentId, params.botId, session]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- UIKit owns the sheet's search field and Done button
  useLayoutEffect(() => {
    navigation.setOptions({
      unstable_headerSubtitle: entry?.bot.name,
      unstable_headerRightItems: (): NativeStackHeaderItem[] => [
        {
          type: "button",
          label: gt`Done`,
          variant: "done",
          tintColor: tint,
          onPress: () => navigation.goBack(),
        },
      ],
      headerSearchBarOptions: available
        ? {
            placement: "stacked",
            placeholder: gt`Search Conversations`,
            hideWhenScrolling: false,
            allowToolbarIntegration: false,
            autoCapitalize: "none",
            onChangeText: (event) => setQuery(event.nativeEvent.text),
            onCancelButtonPress: () => setQuery(""),
          }
        : undefined,
    } as NativeStackNavigationOptions);
  }, [available, entry?.bot.name, gt, navigation, tint]);

  if (!available || !entry?.bot.mainThreadId || !synced) {
    return (
      <MGroupedScreen>
        {available && !synced && !hasError ? (
          <ActivityIndicator style={{ marginTop: 64 }} />
        ) : (
          <MEmptyState
            page
            symbol="bubble.left.and.bubble.right"
            title={gt`Conversations Unavailable`}
            description={gt`Check your connection to this bot’s machine.`}
          />
        )}
      </MGroupedScreen>
    );
  }
  return (
    <Conversations
      key={JSON.stringify([
        environmentId,
        params.botId,
        params.mainThreadId,
        params.currentThreadId,
        entry.bot.projectId,
        session,
      ])}
      entry={entry}
      mainId={entry.bot.mainThreadId}
      session={session}
      query={query}
    />
  );
}

function Conversations({
  entry,
  mainId,
  session,
  query,
}: {
  entry: MachineBot;
  mainId: ThreadId;
  session: string | null;
  query: string;
}) {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const { params } = useMatterRoute<MatterRootParamList, "BotTopics">();
  const openChat = useOpenChat();
  const { environmentId, bot } = entry;
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const failed = useMatterBots().failedIds.includes(environmentId);
  const writable = canOperate && bot.enabled && !failed;
  const actions = useThreadListActions();
  const insets = useSafeAreaInsets();
  const margin = useLayoutMargin();
  useAtomMount(threadFamilies.mountAtom(environmentId, mainId, "bot-topics"));
  const family = useEnvironmentQuery(threadFamilies.familyAtom(environmentId, mainId));
  const shells = useThreadShells();
  const direct = new Map(
    shells.filter((shell) => isBotConversation(entry, shell)).map((shell) => [shell.id, shell]),
  );
  const main = direct.get(mainId);
  const config = useEnvironmentServerConfig(environmentId);
  const project = useProject(main ? { environmentId, projectId: main.projectId } : null);
  const workspaceRoot = project?.archivedAt ? undefined : project?.workspaceRoot;
  const queuedKeys = useQueuedThreadKeys();
  const changing = useAtomValue(threadEnvironment.pendingThreadIdsAtom(environmentId));
  const setModel = useAtomCommand(threadEnvironment.setModelSelection, {
    label: "use bot default",
    reportFailure: false,
  });
  const list = useBotRequest(
    () => matterBotsActions.topics(entry),
    true,
    JSON.stringify([bot.enabled, ...Array.from(direct.keys()).sort()]),
  );
  const [pending, setPending] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const loadTranscript = useAtomCommand(orchestrationEnvironment.threadTranscript, {
    reportFailure: false,
    reportDefect: false,
  });
  const sharing = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a dismissed sheet or replaced session must ignore late HTTP replies
  useLayoutEffect(() => {
    mounted.current = true;
    const cancel = () => sharing.current?.abort();
    const unsubscribe = navigation.addListener("blur", cancel);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") cancel();
    });
    return () => {
      mounted.current = false;
      unsubscribe();
      subscription.remove();
      cancel();
    };
  }, [navigation]);

  const visible = () =>
    mounted.current &&
    navigation.isFocused() &&
    readEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const currentExport = useStableCallback(
    (owner: MachineBot, shell: EnvironmentThreadShell, fresh?: MatterBotTopics) => {
      if (
        !list.value ||
        family.error ||
        (shell.id !== mainId && !list.value.topics.some((item) => item.threadId === shell.id)) ||
        // A refresh that didn't replace the roster entry couldn't verify this bot.
        (fresh && bot === owner.bot) ||
        appAtomRegistry.get(environmentShell.statusAtom(environmentId)) !== "live" ||
        appAtomRegistry.get(unconfirmedEnvironmentAtom(environmentId)) ||
        appAtomRegistry.get(environmentPresentations.connectionPhaseAtom(environmentId)) !==
          "connected"
      )
        return false;
      const readShell = (threadId: ThreadId) =>
        appAtomRegistry.get(environmentThreadShells.threadShellAtom({ environmentId, threadId }));
      return matchesBotTranscriptTarget(
        { owner, shell },
        entry,
        readShell(mainId),
        readShell(shell.id),
        fresh ?? list.value,
      );
    },
  );

  const exportConversation = (shell: EnvironmentThreadShell) => {
    if (sharing.current || pending !== null) return;
    const controller = new AbortController();
    const { signal } = controller;
    const threadId = shell.id;
    const active = () =>
      !signal.aborted &&
      visible() &&
      AppState.currentState === "active" &&
      session !== null &&
      appAtomRegistry.get(environmentSession.sessionStateValueAtom(environmentId))?.sessionId ===
        session &&
      prepared?.environmentId === environmentId &&
      Option.getOrNull(
        appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId)),
      ) === prepared;
    const failure = gt`Couldn’t Export Conversation`;
    const stale = () => {
      if (!active()) return;
      list.reload();
      Dialog.alert(
        failure,
        gt`The bot or conversation changed. Check the conversation and try again.`,
      );
    };
    if (!active()) {
      if (visible()) Dialog.alert(failure, gt`Check your connection to this bot’s machine.`);
      return;
    }
    if (!currentExport(entry, shell)) return stale();
    sharing.current = controller;
    setPending(threadId);
    const prepare = async () => {
      const result = await loadTranscript({ environmentId, input: { threadId } }, { signal });
      if (!active() || isAtomCommandInterrupted(result)) return;
      if (result._tag === "Failure") {
        const error = squashAtomCommandFailure(result);
        Dialog.alert(
          failure,
          isInvalidRequest(error) && error.reason === "thread_transcript_too_large"
            ? gt`This conversation is too large to export.`
            : gt`Check your connection to this bot’s machine.`,
        );
        return;
      }
      if (
        result.value.threadId !== threadId ||
        result.value.title !== shell.title ||
        !currentExport(entry, shell)
      )
        return stale();
      await matterBotsActions.refreshBot(environmentId, bot.id);
      if (!active()) return;
      const topics = await matterBotsActions.topics(entry);
      const allowed = () => active() && currentExport(entry, shell, topics);
      if (!allowed()) return stale();
      const transcript = botConversationMarkdown(threadId, result.value, {
        you: gt`You`,
        bot: gt`Bot`,
        files: gt`Attachments`,
      });
      if (!transcript) {
        Dialog.alert(failure, gt`There are no saved messages to export.`);
        return;
      }
      const opened = await shareMarkdownTranscript(transcript, allowed).catch(() => false);
      if (!opened) {
        if (!allowed()) return stale();
        Dialog.alert(failure, gt`Could not open the share sheet. Try again.`);
      }
    };
    void prepare()
      .catch(() => {
        if (active()) Dialog.alert(failure, gt`Couldn’t prepare this conversation. Try again.`);
      })
      .finally(() => {
        sharing.current = null;
        setPending(null);
      });
  };

  const confirmExport = (shell: EnvironmentThreadShell, title: string) =>
    Dialog.confirm({
      title: gt`Export Conversation?`,
      message: gt`The Markdown copy of “${{ title }}” with ${{ name: bot.name }} includes only your saved messages, completed bot replies and attachment names. Files and tool activity are excluded. You choose where to save or share it.`,
      confirmText: gt`Continue`,
      onConfirm: () => exportConversation(shell),
    });

  const canChange = useStableCallback(
    () =>
      visible() && writable && readEnvironmentScope(environmentId, AuthOrchestrationOperateScope),
  );
  const open = useStableCallback((threadId: ThreadId, created = false) => {
    if (!visible() || !main) return;
    if (
      created &&
      shells.some(
        (shell) =>
          shell.environmentId === environmentId &&
          shell.id === threadId &&
          (!isBotConversation(entry, shell) || shell.projectId !== main.projectId),
      )
    )
      return;
    if (
      !created &&
      (direct.get(threadId)?.projectId !== main.projectId ||
        (threadId !== mainId && !list.value?.topics.some((topic) => topic.threadId === threadId)))
    )
      return;
    if (params.currentThreadId === threadId) {
      navigation.goBack();
      return;
    }
    const target = { environmentId, threadId };
    preloadChat(target);
    if (params.placement === "pushed") {
      navigation.dispatch(StackActions.popTo("Chat", target));
    } else {
      navigation.goBack();
      openChat(target);
    }
  });

  const create = useStableCallback(async (value: string) => {
    if (!canChange() || pending !== null) return;
    const title = value.trim();
    setDraft(title);
    if (!title || title.length > 100) {
      Dialog.alert(gt`Choose a Name`, gt`Enter a conversation name between 1 and 100 characters.`);
      return;
    }
    setPending("new");
    try {
      const ref = await matterBotsActions.createTopic(entry, title);
      if (canChange()) {
        successHaptic();
        open(ref.threadId, true);
      }
    } catch (error) {
      if (visible()) {
        list.reload();
        Dialog.alert(gt`Couldn’t Create Conversation`, describeBotError(error, gt));
      }
    }
    setPending(null);
  });

  const changeArchive = useStableCallback(async (threadId: ThreadId, archive: boolean) => {
    const shell = direct.get(threadId);
    const topic = list.value?.topics.find((row) => row.threadId === threadId);
    if (
      !canChange() ||
      pending !== null ||
      threadId === mainId ||
      !shell ||
      shell.projectId !== main?.projectId ||
      !topic ||
      (archive && activeConversation(conversationActivity(shell, topic))) ||
      (shell.settledOverride === "settled") === archive
    )
      return;
    setPending(threadId);
    const change = archive ? actions.settleThread : actions.unsettleThread;
    const done = await change(shell).finally(() => setPending(null));
    if (!done || !visible()) return;
    list.reload();
    if (archive && params.currentThreadId === threadId) open(mainId);
  });

  const stillAvailable = useStableCallback(
    (
      reviewed: BotTopicDefault,
      previousBot: MachineBot["bot"],
      topics: MatterBotTopics,
      projection: OrchestrationV2ThreadProjection,
    ) => {
      const { threadId } = reviewed;
      const key = scopedThreadKey(environmentId, threadId);
      const shell = appAtomRegistry.get(
        environmentThreadShells.threadShellAtom({ environmentId, threadId }),
      );
      const root = appAtomRegistry.get(
        environmentThreadShells.threadShellAtom({ environmentId, threadId: mainId }),
      );
      if (
        !canChange() ||
        appAtomRegistry.get(environmentShell.statusAtom(environmentId)) !== "live" ||
        !root ||
        root.projectId !== project?.id ||
        // refreshBot publishes a new roster entry. Never dispatch from a pre-refresh render.
        bot === previousBot ||
        !family.successResult ||
        !shell ||
        !list.value?.topics.some((item) => item.threadId === threadId) ||
        threadHasQueuedMessages(key) ||
        getQueuedRunEdit(key) ||
        appAtomRegistry.get(threadEnvironment.pendingThreadIdsAtom(environmentId)).has(threadId)
      )
        return false;
      return sameTopicDefault(
        reviewed,
        botTopicDefault(
          entry,
          root,
          shell,
          topics.topics.find((item) => item.threadId === threadId),
          appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId)),
          workspaceRoot,
          projection,
        ),
      );
    },
  );

  const applyDefault = useStableCallback(
    async (reviewed: BotTopicDefault, pick: ModelSelection | undefined) => {
      if (!canChange() || pending !== null) return;
      const { threadId, modelSelection } = reviewed;
      const key = scopedThreadKey(environmentId, threadId);
      const failure = gt`Couldn’t Use Bot Default`;
      setPending(threadId);
      const apply = async () => {
        // Recheck the account and direct membership after the alert. Only this topic needs live detail.
        const [, topics] = await Promise.all([
          matterBotsActions.refreshBot(environmentId, bot.id),
          matterBotsActions.topics(entry),
        ]);
        if (!visible()) return;
        if (!topics.topics.some((item) => item.threadId === threadId)) {
          list.reload();
          Dialog.alert(failure, gt`This conversation is no longer available.`);
          return;
        }
        const detail = await Effect.runPromise(
          AtomRegistry.toStreamResult(
            appAtomRegistry,
            environmentThreads.stateAtom(environmentId, threadId),
          ).pipe(
            Stream.filter(
              (state) =>
                state.status === "live" || state.status === "deleted" || Option.isSome(state.error),
            ),
            Stream.runHead,
            Effect.timeout("15 seconds"),
          ),
        );
        const state = Option.getOrNull(detail);
        const projection =
          state?.status === "live" && Option.isNone(state.error)
            ? Option.getOrNull(state.data)
            : null;
        if (!visible()) return;
        if (
          !projection ||
          !stillAvailable(reviewed, bot, topics, projection) ||
          getComposerDraftSnapshot(key).modelSelection !== pick
        ) {
          Dialog.alert(
            failure,
            gt`The conversation or bot changed, or the model is unavailable. Check the conversation and try again.`,
          );
          list.reload();
          return;
        }
        const result = await setModel({ environmentId, input: { threadId, modelSelection } });
        if (result._tag === "Success") {
          if (pick) releaseComposerDraftModelSelection(key, pick);
          if (visible()) successHaptic();
        } else if (visible()) {
          Dialog.alert(failure, gt`Check the conversation and try again.`);
        }
      };
      await apply().catch((error: unknown) => {
        if (visible()) Dialog.alert(failure, describeBotError(error, gt));
      });
      setPending(null);
    },
  );

  if (list.error || family.error || (family.successResult && !main)) {
    return (
      <MGroupedScreen>
        <MEmptyState
          page
          symbol="exclamationmark.triangle"
          title={gt`Couldn’t Load Conversations`}
          description={
            list.error ? describeBotError(list.error, gt) : gt`This bot’s chat is unavailable.`
          }
        >
          <MButton
            title={gt`Try Again`}
            variant="tinted"
            size="small"
            onPress={() => {
              threadFamilies.refresh(appAtomRegistry, environmentId, mainId);
              list.reload();
              void matterBotsActions.refresh();
            }}
          />
        </MEmptyState>
      </MGroupedScreen>
    );
  }
  if (!list.value || !main) {
    return (
      <MGroupedScreen>
        <ActivityIndicator style={{ marginTop: 64 }} />
      </MGroupedScreen>
    );
  }

  const term = query.trim().toLocaleLowerCase();
  const matches = (title: string) => title.toLocaleLowerCase().includes(term);
  const mainTitle = gt({ context: "a bot’s primary conversation" })`Main`;
  const active: ReactElement[] = [];
  const archived: ReactElement[] = [];
  for (const topic of list.value.topics) {
    const shell = direct.get(topic.threadId);
    if (
      !shell ||
      shell.projectId !== main.projectId ||
      shell.id === mainId ||
      !matches(shell.title)
    )
      continue;
    const settled = shell.settledOverride === "settled";
    const activity = bot.enabled ? conversationActivity(shell, topic) : "offline";
    (settled ? archived : active).push(
      <ConversationRow
        key={shell.id}
        shell={shell}
        title={shell.title}
        activity={activity}
        selected={shell.id === params.currentThreadId}
        pending={pending}
        archived={settled}
        onOpen={open}
        onExport={confirmExport}
        onArchive={writable ? changeArchive : undefined}
        target={
          writable &&
          family.successResult &&
          !changing.has(shell.id) &&
          !queuedKeys.has(scopedThreadKey(environmentId, shell.id))
            ? botTopicDefault(entry, main, shell, topic, config, workspaceRoot)
            : null
        }
        onDefault={applyDefault}
      />,
    );
  }
  const showMain = matches(mainTitle);
  return (
    <>
      <MGroupedScreen keyboard>
        {writable && !term ? (
          <MSection>
            <MRow
              title={gt`New Conversation`}
              action
              accessory={pending === "new" ? "spinner" : "none"}
              disabled={pending !== null}
              onPress={() =>
                Dialog.prompt({
                  title: gt`New Conversation`,
                  message: gt`Name this conversation with ${{ name: bot.name }}. It starts with an empty chat and shares the bot’s memory.`,
                  initialValue: draft,
                  confirmText: gt`Create`,
                  onConfirm: (title) => void create(title),
                })
              }
            />
          </MSection>
        ) : null}
        {showMain || active.length > 0 ? (
          <MSection>
            {showMain ? (
              <ConversationRow
                shell={main}
                title={mainTitle}
                activity={bot.enabled ? conversationActivity(main) : "offline"}
                selected={mainId === params.currentThreadId}
                pending={pending}
                archived={false}
                onOpen={open}
                onExport={confirmExport}
              />
            ) : null}
            {active}
          </MSection>
        ) : null}
        {archived.length > 0 ? (
          <MSection header={gt({ context: "page title, settled chats" })`Settled`}>
            {archived}
          </MSection>
        ) : null}
        {!showMain && !active.length && !archived.length ? (
          <MEmptyState page symbol="magnifyingglass" title={gt`No Results`} description={query} />
        ) : null}
      </MGroupedScreen>
      <ChatsUndoNotice bottom={insets.bottom + 8} margin={margin} />
    </>
  );
}

function ConversationRow(props: {
  shell: EnvironmentThreadShell;
  title: string;
  activity: MatterBotActivity;
  selected: boolean;
  archived: boolean;
  pending: string | null;
  onOpen: (threadId: ThreadId) => void;
  onExport: (shell: EnvironmentThreadShell, title: string) => void;
  target?: BotTopicDefault | null;
  onDefault?: (target: BotTopicDefault, pick: ModelSelection | undefined) => void;
  onArchive?: ((threadId: ThreadId, archive: boolean) => void) | undefined;
}) {
  const gt = useGT();
  const time = useRoomTime();
  const { shell, activity, selected, archived, onArchive } = props;
  const words = useBotStateWords(activity, null);
  const queued = useThreadQueuedCount(
    selected ? { environmentId: shell.environmentId, threadId: shell.id } : null,
  );
  const canArchive = onArchive && (archived || (!activeConversation(activity) && queued === 0));
  const tint = useMatterTint();
  const scheme = useColorScheme();
  const { target, onDefault } = props;
  const pick = useComposerDraftSettings(
    target ? scopedThreadKey(shell.environmentId, shell.id) : null,
  ).modelSelection;
  const canReset = target && onDefault && queued === 0 && needsBotDefault(target, pick);
  const archiveTitle = archived ? gt`Restore` : gt({ context: "verb, thread action" })`Settle`;
  const defaultTitle = gt`Use Bot Default`;
  const subtitle = [
    selected ? gt`Current` : null,
    words,
    !selected && hasUnseenCompletion(shell) ? gt`Unread` : null,
    time(shell.updatedAt),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <MRow
      title={props.title}
      subtitle={subtitle}
      detailColor="secondaryInk"
      leading={
        selected ? (
          <MCheckmark />
        ) : (
          <View style={{ width: 17, alignItems: "center" }}>
            <BotStatusMark activity={activity} size={9} />
          </View>
        )
      }
      onPress={() => props.onOpen(shell.id)}
      disabled={props.pending !== null}
      accessory={
        props.pending === shell.id ? (
          "spinner"
        ) : (
          <AccessibleMenuView
            accessible
            accessibilityRole="button"
            accessibilityLabel={gt`Options for ${{ title: props.title }}`}
            accessibilityState={{ disabled: props.pending !== null }}
            themeVariant={scheme === "dark" ? "dark" : "light"}
            shouldOpenOnLongPress={false}
            isAnchoredToRight
            actions={
              props.pending !== null
                ? []
                : [
                    { id: "export", title: gt`Export Conversation…`, image: "square.and.arrow.up" },
                    ...(canReset
                      ? [
                          {
                            id: "default",
                            title: defaultTitle,
                            subtitle: target.label,
                            image: "arrow.counterclockwise",
                          },
                        ]
                      : []),
                    ...(canArchive
                      ? [{ id: "archive", title: archiveTitle, image: "archivebox" }]
                      : []),
                  ]
            }
            onPressAction={({ nativeEvent }) => {
              if (props.pending !== null) return;
              if (nativeEvent.event === "export") props.onExport(shell, props.title);
              if (nativeEvent.event === "archive" && canArchive) onArchive(shell.id, !archived);
              if (nativeEvent.event === "default" && canReset)
                Dialog.confirm({
                  title: gt`Use Bot Default?`,
                  message: gt`Switch “${{ title: props.title }}” to ${{ model: target.label }} and the bot’s current model settings? Your draft and chat history will stay in this conversation. Other conversations won’t change.`,
                  confirmText: defaultTitle,
                  onConfirm: () => onDefault(target, pick),
                });
            }}
          >
            <View style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
              <MSymbol name="ellipsis.circle" size={22} tintColor={tint} />
            </View>
          </AccessibleMenuView>
        )
      }
    />
  );
}
