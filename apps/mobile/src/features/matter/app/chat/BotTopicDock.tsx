import type { ChatScrollState } from "@t3tools/client-runtime/matter/chat-scroll";
import { useAtomMount } from "@effect/atom-react";
import { useIsFocused } from "@react-navigation/native";
import { threadRuntimeHasInterruptibleRun } from "@t3tools/client-runtime/state/thread-execution";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { AppState, View } from "react-native";
import type { SharedValue } from "react-native-reanimated";

import { useEnvironmentSessionId } from "../../../../state/session";
import { threadEnvironment, threadFamilies } from "../../../../state/threads";
import { useAtomCommand } from "../../../../state/use-atom-command";
import { matterBotsActions, useMatterBots, type MachineBot } from "../api/matterBots";
import { ChatsUndoNotice } from "../chats/ChatsListParts";
import { useComposerRestPadding } from "../composer/ComposerCard";
import { MButton } from "../ui/MButton";
import { MText } from "../ui/MText";
import { useLayoutMargin } from "../ui/tokens";
import { useOpenDiscussion } from "./ChatRoomDeliveryRow";
import { DockGround, JUMP_LIFT } from "./DockGround";
import { JumpToLatestButton } from "./JumpToLatestButton";

export function BotTopicFamily({
  thread,
  owner,
}: {
  thread: ScopedThreadRef;
  owner: MachineBot | null;
}) {
  const { environmentId, threadId } = thread;
  useAtomMount(threadFamilies.mountAtom(environmentId, threadId, "bot-chat"));
  const focused = useIsFocused();
  const session = useEnvironmentSessionId(environmentId);
  const botId = owner?.bot.id;
  const roster = useMatterBots();
  const polling = roster.bots.some(({ bot }) => bot.enabled && bot.grants.browser);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Another device can pause or resume the focused bot even when the browser roster poll is idle.
  useEffect(() => {
    if (!focused || !botId || !session) return;
    const refresh = () => {
      if (AppState.currentState === "active")
        void matterBotsActions.refreshBot(environmentId, botId).catch(() => undefined);
    };
    refresh();
    const subscription = AppState.addEventListener("change", refresh);
    const timer = polling ? null : setInterval(refresh, 15_000);
    return () => {
      subscription.remove();
      if (timer !== null) clearInterval(timer);
    };
  }, [focused, environmentId, botId, polling, session]);

  return null;
}

export function BotTopicUndo({ bottom }: { bottom: number }) {
  const focused = useIsFocused();
  const margin = useLayoutMargin();
  return focused ? <ChatsUndoNotice bottom={bottom} margin={margin} /> : null;
}

export function ReadOnlyBotDock({
  discussionId,
  shell,
  paused,
  pill,
  onJumpToLatest,
  canOperate,
  onHeight,
  fromEnd,
}: {
  shell: EnvironmentThreadShell;
  paused: boolean;
  discussionId: string | null;
  pill: ChatScrollState["pill"];
  onJumpToLatest: () => void;
  canOperate: boolean;
  onHeight: (height: number) => void;
  fromEnd: SharedValue<number>;
}) {
  const gt = useGT();
  const paddingBottom = useComposerRestPadding();
  const openDiscussion = useOpenDiscussion(shell.environmentId);
  const [pending, setPending] = useState(false);
  const interrupt = useAtomCommand(threadEnvironment.interruptTurn);
  const runId = threadRuntimeHasInterruptibleRun(shell.runtime) ? shell.runtime?.activeRunId : null;
  return (
    <View
      style={{
        position: "absolute",
        bottom: 0,
        width: "100%",
        paddingBottom,
        alignItems: "center",
        gap: 8,
        paddingTop: 12,
      }}
      onLayout={(event) => onHeight(event.nativeEvent.layout.height)}
    >
      <DockGround fromEnd={fromEnd} />
      <JumpToLatestButton
        pill={pill}
        onPress={onJumpToLatest}
        style={{ position: "absolute", bottom: "100%", marginBottom: JUMP_LIFT }}
      />
      <View
        style={{
          flexDirection: discussionId ? "row" : "column",
          flexWrap: "wrap",
          justifyContent: "center",
          alignItems: "center",
          gap: 10,
          paddingHorizontal: 16,
        }}
      >
        {discussionId ? (
          <MButton
            title={gt`Open Discussion`}
            variant="tinted"
            size="small"
            icon="person.2.fill"
            onPress={() => openDiscussion(discussionId)}
          />
        ) : (
          <MText color="secondaryInk" variant="subheadline">
            {paused ? gt`This bot is paused.` : gt`Bot Unavailable`}
          </MText>
        )}
        {canOperate && (runId || shell.pendingBackgroundTasks.length > 0) ? (
          <MButton
            title={gt`Stop`}
            variant="tinted"
            size="small"
            loading={pending}
            onPress={() => {
              if (pending) return;
              setPending(true);
              void interrupt({
                environmentId: shell.environmentId,
                input: { threadId: shell.id, ...(runId ? { runId } : {}) },
              }).finally(() => setPending(false));
            }}
          />
        ) : null}
      </View>
    </View>
  );
}
