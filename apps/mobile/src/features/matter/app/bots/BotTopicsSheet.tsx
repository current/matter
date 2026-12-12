import { useAtomMount } from "@effect/atom-react";
import { StackActions } from "@react-navigation/native";
import type {
  NativeStackHeaderItem,
  NativeStackNavigationOptions,
} from "@react-navigation/native-stack";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  EnvironmentId,
  type MatterBotActivity,
  type ThreadId,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { type ReactElement, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import * as Dialog from "../../../../components/ui/Dialog";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { appAtomRegistry } from "../../../../state/atom-registry";
import { useThreadShells } from "../../../../state/entities";
import { useEnvironmentPresentation } from "../../../../state/presentation";
import { useEnvironmentQuery } from "../../../../state/query";
import {
  readEnvironmentScope,
  useEnvironmentScope,
  useEnvironmentSessionId,
} from "../../../../state/session";
import { useEnvironmentShellReadiness } from "../../../../state/shell";
import { threadFamilies } from "../../../../state/threads";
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
import { successHaptic } from "../ui/haptics";
import { MButton } from "../ui/MButton";
import { MEmptyState } from "../ui/MEmptyState";
import { MCheckmark, MRow, MSection } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { useLayoutMargin, useMatterTintFill } from "../ui/tokens";
import { describeBotError } from "./botErrors";
import { BotStatusMark, useBotStateWords } from "./BotRow";
import { activeConversation, conversationActivity, isBotConversation } from "./botTopics";
import { useRoomTime } from "./rooms/RoomRow";
import { useBotRequest } from "./useBotRequest";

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
        entry.bot.projectId,
        session,
      ])}
      entry={entry}
      mainId={entry.bot.mainThreadId}
      query={query}
    />
  );
}

function Conversations({
  entry,
  mainId,
  query,
}: {
  entry: MachineBot;
  mainId: ThreadId;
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
  const list = useBotRequest(
    () => matterBotsActions.topics(entry),
    true,
    JSON.stringify([bot.enabled, ...Array.from(direct.keys()).sort()]),
  );
  const [pending, setPending] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const mounted = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a dismissed sheet or replaced session must ignore late HTTP replies
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const visible = () =>
    mounted.current &&
    navigation.isFocused() &&
    readEnvironmentScope(environmentId, AuthOrchestrationReadScope);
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
        onArchive={writable ? changeArchive : undefined}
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
        canArchive ? (
          <MButton
            title={archived ? gt`Restore` : gt({ context: "verb, thread action" })`Settle`}
            accessibilityLabel={
              archived
                ? gt`Restore ${{ title: props.title }}`
                : gt`Settle ${{ title: props.title }}`
            }
            variant="plain"
            size="small"
            loading={props.pending === shell.id}
            disabled={props.pending !== null}
            onPress={() => onArchive(shell.id, !archived)}
          />
        ) : (
          "none"
        )
      }
    />
  );
}
