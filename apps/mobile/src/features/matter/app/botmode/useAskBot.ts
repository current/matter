import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";

import * as Dialog from "../../../../components/ui/Dialog";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { appAtomRegistry } from "../../../../state/atom-registry";
import { environmentSession, readEnvironmentScope } from "../../../../state/session";
import { matterBotsActions, useMatterBots, type MachineBot } from "../api/matterBots";
import { describeBotError } from "../bots/botErrors";
import { readBotMode } from "../navigation/matterNavigationStore";
import { preloadChat, useOpenChat } from "../navigation/useOpenChat";

function sessionFor({ environmentId }: MachineBot) {
  const session = appAtomRegistry.get(environmentSession.sessionStateAtom(environmentId));
  return AsyncResult.getOrElse(session, () => null)?.sessionId;
}

/**
 * Ask a bot: names and opens a new conversation with it, as Zen's plus does. The bot is checked
 * again when the name comes back, since the prompt can outlive its machine's session.
 */
export function useAskBot(): { readonly ask: (entry: MachineBot) => void; readonly busy: boolean } {
  const gt = useGT();
  const roster = useMatterBots();
  const open = useOpenChat();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);

  const current = useStableCallback((entry: MachineBot, session: string) => {
    const { environmentId, bot } = entry;
    if (
      !readBotMode() ||
      sessionFor(entry) !== session ||
      !readEnvironmentScope(environmentId, AuthOrchestrationReadScope) ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) ||
      roster.failedIds.includes(environmentId)
    )
      return;
    return roster.bots.find(
      (item) =>
        item.environmentId === environmentId &&
        item.bot.id === bot.id &&
        item.bot.enabled &&
        item.bot.archivedAt === null &&
        item.bot.mainThreadId === bot.mainThreadId &&
        item.bot.projectId === bot.projectId &&
        item.bot.topicsSupported === true,
    );
  });
  const create = async (entry: MachineBot, session: string, input: string) => {
    const owner = current(entry, session);
    if (pending.current || !owner) return;
    const title = input.trim();
    if (!title || title.length > 100) {
      Dialog.alert(gt`Choose a Name`, gt`Enter a conversation name between 1 and 100 characters.`);
      return;
    }
    pending.current = true;
    setBusy(true);
    try {
      const ref = await matterBotsActions.createTopic(owner, title);
      if (current(entry, session)) {
        preloadChat(ref);
        open(ref);
      }
    } catch (error) {
      if (current(entry, session))
        Dialog.alert(gt`Couldn’t Create Conversation`, describeBotError(error, gt));
    }
    pending.current = false;
    setBusy(false);
  };
  const ask = (entry: MachineBot) => {
    const session = sessionFor(entry);
    if (!entry.bot.topicsSupported) {
      Dialog.alert(
        gt`New Conversation`,
        gt`Update Matter on this machine to start a separate conversation with this bot.`,
      );
      return;
    }
    if (!session || !current(entry, session)) {
      Dialog.alert(
        gt`New Conversation`,
        gt`${{ name: entry.bot.name }} can’t take a new conversation right now. Check that its machine is connected and the bot isn’t paused.`,
      );
      return;
    }
    Dialog.prompt({
      title: gt`New Conversation`,
      message: gt`Name this conversation with ${{ name: entry.bot.name }}. It starts with an empty chat and shares the bot’s memory.`,
      initialValue: "",
      confirmText: gt`Create`,
      onConfirm: (title) => void create(entry, session, title),
    });
  };
  return { ask, busy };
}
