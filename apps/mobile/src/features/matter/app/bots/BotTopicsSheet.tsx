import { useAtomMount, useAtomValue } from "@effect/atom-react";
import { StackActions } from "@react-navigation/native";
import type {
  NativeStackHeaderItem,
  NativeStackNavigationOptions,
} from "@react-navigation/native-stack";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { EnvironmentId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import { EnvironmentRequestInvalidError } from "@t3tools/contracts/environmentHttp";
import type { MatterBotActivity, MatterBotTopics } from "@t3tools/contracts/matterNativeBots";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import { botConversationMarkdown } from "@t3tools/shared/matterBotTranscript";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { useGT } from "gt-react-native";
import { type ReactElement, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AppState, useColorScheme, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import * as Dialog from "../../../../components/ui/Dialog";
import { useDeadlinePassed } from "../../../../lib/clock";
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
import { environmentProjects } from "../../../../state/projects";
import { useEnvironmentQuery } from "../../../../state/query";
import { getQueuedRunEdit, isQueuedRunEditSaving } from "../../../../state/queued-run-edit";
import { serverEnvironment } from "../../../../state/server";
import {
  environmentSession,
  readEnvironmentScope,
  useEnvironmentScope,
  usePreparedConnection,
} from "../../../../state/session";
import { environmentShell, useEnvironmentShellReadiness } from "../../../../state/shell";
import { threadOutboxManager } from "../../../../state/thread-outbox";
import {
  environmentThreads,
  environmentThreadShells,
  threadEnvironment,
  threadFamilies,
  unconfirmedEnvironmentAtom,
} from "../../../../state/threads";
import { useAtomCommand } from "../../../../state/use-atom-command";
import {
  composerDraftsLoadedAtom,
  getComposerDraftSnapshot,
  releaseComposerDraftModelSelection,
  useComposerDraftSettings,
} from "../../../../state/use-composer-drafts";
import { threadHasQueuedMessages, useQueuedThreadKeys } from "../../../../state/use-thread-outbox";
import { useThreadListActions } from "../../../home/useThreadListActions";
import { useThreadQueuedCount } from "../../../threads/ThreadQueueControl";
import {
  currentModelOwner,
  matterBotsActions,
  useMachineBot,
  useMatterBots,
  type MachineBot,
} from "../api/matterBots";
import { topicModelIdentity } from "../api/matterBotTopicModels";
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
import { MSkeletonSection } from "../ui/MSkeleton";
import { MCheckmark, MRow, MSection } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MSymbol } from "../ui/MSymbol";
import { useLayoutMargin, useMatterTint, useMatterTintFill } from "../ui/tokens";
import { describeBotError } from "./botErrors";
import { MStateMark } from "../ui/MStateMark";
import { BOT_STATE, useBotStateWord } from "./CrewRowContent";
import {
  botTopicDefault,
  needsBotDefault,
  sameTopicDefault,
  type BotTopicDefault,
} from "./botTopicDefault";
import { BotTopicModels } from "./BotTopicModels";
import {
  createTopicModelPicker,
  localModelStatus,
  type TopicModelView,
} from "./botTopicModels.logic";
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
  const auth = useAtomValue(environmentSession.sessionStateValueAtom(environmentId));
  const expired = useDeadlinePassed(auth?.expiresAt?.epochMilliseconds ?? null);
  const session = expired ? null : (auth?.sessionId ?? null);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const failed = useMatterBots().failedIds.includes(environmentId);
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const { presentation } = useEnvironmentPresentation(environmentId);
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const { synced, hasError } = useEnvironmentShellReadiness(environmentId);
  const tint = useMatterTintFill();
  const available =
    canRead &&
    !expired &&
    presentation?.connection.phase === "connected" &&
    entry?.bot.topicsSupported === true &&
    entry.bot.mainThreadId === params.mainThreadId;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- another device can pause the bot while this phone has its chat open
  useEffect(() => {
    if (available && session !== null)
      void matterBotsActions.refreshBot(environmentId, params.botId).catch(() => undefined);
  }, [available, environmentId, params.botId, session]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- UIKit owns the sheet’s Done button
  useLayoutEffect(() => {
    navigation.setOptions({
      ...(!available || !synced ? { headerSearchBarOptions: undefined } : {}),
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
    } as NativeStackNavigationOptions);
  }, [available, synced, entry?.bot.name, gt, navigation, tint]);

  if (!available || !entry?.bot.mainThreadId || !synced) {
    return (
      <MGroupedScreen>
        {available && !synced && !hasError ? (
          <MSkeletonSection rows={4} face={null} />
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
        topicModelIdentity(entry),
        entry.machineLabel,
        prepared?.httpBaseUrl,
        canOperate,
        failed,
        session,
      ])}
      entry={entry}
      mainId={entry.bot.mainThreadId}
      session={session}
      writable={canOperate && !failed && entry.bot.enabled}
    />
  );
}

function Conversations({
  entry,
  mainId,
  session,
  writable,
}: {
  entry: MachineBot;
  mainId: ThreadId;
  session: string | null;
  writable: boolean;
}) {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const { params } = useMatterRoute<MatterRootParamList, "BotTopics">();
  const openChat = useOpenChat();
  const { environmentId, bot } = entry;
  const [query, setQuery] = useState("");
  const [models, setModels] = useState<TopicModelView>({ step: "closed" });
  const [picker] = useState(() => createTopicModelPicker(models, setModels));
  const reviewing = models.step !== "closed";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- UIKit owns the search field, which only filters the normal conversation list
  useLayoutEffect(() => {
    navigation.setOptions({
      headerSearchBarOptions: !reviewing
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
  }, [gt, navigation, reviewing]);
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
  const reset = useRef<AbortController | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a dismissed sheet or replaced session must ignore late HTTP replies
  useLayoutEffect(() => {
    mounted.current = true;
    const cancel = () => {
      sharing.current?.abort();
      reset.current?.abort();
      reset.current = null;
      picker.close();
    };
    const unsubscribe = navigation.addListener("blur", cancel);
    const remove = navigation.addListener("beforeRemove", cancel);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") cancel();
    });
    return () => {
      mounted.current = false;
      unsubscribe();
      remove();
      subscription.remove();
      cancel();
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- retire callbacks on connection replacement even at the same URL
  }, [navigation, picker, prepared]);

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
      visible() &&
      !reviewing &&
      writable &&
      readEnvironmentScope(environmentId, AuthOrchestrationOperateScope),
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

  const modelOwnerLive = () =>
    visible() &&
    AppState.currentState === "active" &&
    writable &&
    !!session &&
    !!prepared &&
    currentModelOwner(entry, session, prepared) &&
    appAtomRegistry.get(environmentShell.statusAtom(environmentId)) === "live" &&
    !appAtomRegistry.get(unconfirmedEnvironmentAtom(environmentId)) &&
    appAtomRegistry.get(environmentPresentations.connectionPhaseAtom(environmentId)) ===
      "connected";
  const sameList = useStableCallback(
    (topics: MatterBotTopics) =>
      list.value === topics &&
      !list.error &&
      pending === null &&
      !!family.successResult &&
      !family.error,
  );
  const draftsReady = useAtomValue(composerDraftsLoadedAtom);
  const canReview =
    draftsReady &&
    writable &&
    !!session &&
    !!prepared &&
    bot.topicModelsSupported === true &&
    !!family.successResult &&
    !!workspaceRoot &&
    !!main;
  const openModels = (single?: BotTopicDefault) => {
    const topics = list.value;
    if (!canReview || !topics || !main || !canChange() || reset.current || sharing.current) return;
    const members = new Map(topics.topics.map((item) => [item.threadId, item]));
    if (query) setQuery("");
    const readShell = (threadId: ThreadId) =>
      appAtomRegistry.get(environmentThreadShells.threadShellAtom({ environmentId, threadId }));
    const ownsReview = () => {
      const root = readShell(mainId);
      const currentProject = appAtomRegistry.get(
        environmentProjects.projectAtom(scopeProjectRef(environmentId, main.projectId)),
      );
      return (
        !!currentProject &&
        !currentProject.archivedAt &&
        currentProject.workspaceRoot === workspaceRoot &&
        modelOwnerLive() &&
        !!root &&
        isBotConversation(entry, root) &&
        root.createdAt === main.createdAt &&
        root.projectId === main.projectId &&
        root.handoff?.state !== "pending" &&
        root.handoff?.state !== "departing" &&
        appAtomRegistry.get(composerDraftsLoadedAtom)
      );
    };
    void picker.open(models, {
      ...(single ? { single: single.threadId } : {}),
      ownsReview,
      current: () =>
        ownsReview() &&
        sameList(topics) &&
        appAtomRegistry.get(threadFamilies.familyAtom(environmentId, mainId)) ===
          family.successResult,
      read: async (signal, allowed) => {
        if (!(await threadOutboxManager.load())) throw new Error("Outbox unavailable");
        const review = await matterBotsActions.topicModels(entry, main.projectId, signal, allowed);
        for (const row of review.topics) {
          const shell = direct.get(row.threadId);
          if (
            !members.has(row.threadId) ||
            !shell ||
            shell.projectId !== main.projectId ||
            !isBotConversation(entry, shell) ||
            shell.title !== row.title
          )
            throw new Error("Conversation changed");
        }
        return review;
      },
      status: (row, review) => {
        const shell = readShell(row.threadId);
        const key = scopedThreadKey(environmentId, row.threadId);
        if (
          !shell ||
          !isBotConversation(entry, shell) ||
          (single &&
            (single.title !== row.title ||
              !modelSelectionsEqual(single.previous, row.selection) ||
              !modelSelectionsEqual(single.modelSelection, review.target)))
        )
          return "changed";
        return localModelStatus(
          row,
          review.target,
          direct.get(row.threadId)!,
          shell,
          members.get(row.threadId)!,
          threadHasQueuedMessages(key) ||
            !!getQueuedRunEdit(key) ||
            isQueuedRunEditSaving(key) ||
            appAtomRegistry
              .get(threadEnvironment.pendingThreadIdsAtom(environmentId))
              .has(row.threadId),
          getComposerDraftSnapshot(key).modelSelection,
        );
      },
      apply: matterBotsActions.applyTopicModels,
      refresh: () => {
        list.reload();
        threadFamilies.refresh(appAtomRegistry, environmentId, mainId);
        void matterBotsActions.refreshBot(environmentId, bot.id).catch(() => undefined);
      },
    });
  };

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
        isQueuedRunEditSaving(key) ||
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
    async (
      reviewed: BotTopicDefault,
      pick: ModelSelection | undefined,
      controller: AbortController,
    ) => {
      const live = () =>
        reset.current === controller &&
        !controller.signal.aborted &&
        modelOwnerLive() &&
        canChange();
      if (!live() || pending !== null) return;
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
        if (!live()) return;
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
          { signal: controller.signal },
        );
        const state = Option.getOrNull(detail);
        const projection =
          state?.status === "live" && Option.isNone(state.error)
            ? Option.getOrNull(state.data)
            : null;
        if (!live()) return;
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
        if (modelSelectionsEqual(reviewed.previous, modelSelection)) {
          // A draft-only reset needs no server write.
          if (pick) releaseComposerDraftModelSelection(key, pick);
          successHaptic();
          return;
        }
        const result = await setModel(
          { environmentId, input: { threadId, modelSelection } },
          { signal: controller.signal },
        );
        if (result._tag === "Success") {
          if (live() && pick) releaseComposerDraftModelSelection(key, pick);
          if (live()) successHaptic();
        } else if (live()) {
          Dialog.alert(failure, gt`Check the conversation and try again.`);
        }
      };
      await apply().catch((error: unknown) => {
        if (live()) Dialog.alert(failure, describeBotError(error, gt));
      });
      setPending(null);
    },
  );

  const confirmDefault = (target: BotTopicDefault, pick: ModelSelection | undefined) => {
    if (
      !modelOwnerLive() ||
      !canChange() ||
      reset.current ||
      pending !== null ||
      reviewing ||
      !list.value ||
      !sameList(list.value)
    )
      return;
    if (
      bot.topicModelsSupported &&
      target.previous.instanceId === target.modelSelection.instanceId &&
      !modelSelectionsEqual(target.previous, target.modelSelection)
    ) {
      openModels(target);
      return;
    }
    const controller = new AbortController();
    reset.current = controller;
    const retire = () => {
      controller.abort();
      if (reset.current === controller) reset.current = null;
    };
    let used = false;
    Dialog.confirm({
      title: gt`Use Bot Default?`,
      message: gt`Switch “${{ title: target.title }}” to ${{ model: target.label }} and the bot’s current model settings? This replaces any draft model choice. Your text, attachments and chat history will stay in this conversation.`,
      confirmText: gt`Use Bot Default`,
      onCancel: retire,
      onConfirm: () => {
        if (used || controller.signal.aborted || reset.current !== controller) return;
        used = true;
        if (!list.value || !sameList(list.value) || !modelOwnerLive()) return retire();
        void applyDefault(target, pick, controller).finally(retire);
      },
    });
  };

  if (reviewing)
    return <BotTopicModels entry={entry} config={config} view={models} picker={picker} />;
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
        <MSkeletonSection rows={4} face={null} />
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
          draftsReady &&
          !!session &&
          !!prepared &&
          family.successResult &&
          !changing.has(shell.id) &&
          !queuedKeys.has(scopedThreadKey(environmentId, shell.id))
            ? botTopicDefault(entry, main, shell, topic, config, workspaceRoot)
            : null
        }
        onDefault={confirmDefault}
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
            {canReview && list.value.topics.length > 0 ? (
              <MRow
                title={gt`Review Conversation Models`}
                action
                disabled={pending !== null}
                onPress={() => openModels()}
              />
            ) : null}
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
  const words = useBotStateWord(activity);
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
            <MStateMark state={BOT_STATE[activity]} />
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
              if (nativeEvent.event === "default" && canReset) onDefault(target, pick);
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
