import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT } from "gt-react-native";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import * as Dialog from "../../../../components/ui/Dialog";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { appAtomRegistry } from "../../../../state/atom-registry";
import { environmentSession, readEnvironmentScope } from "../../../../state/session";
import { useIncomingShare } from "../../../sharing/IncomingShareProvider";
import { matterBotsActions, useMatterBots, type MachineBot } from "../api/matterBots";
import { describeBotError } from "../bots/botErrors";
import { setZenMode } from "../navigation/matterNavigationStore";
import { useShellChrome } from "../navigation/shellChrome";
import { incomingShareArrival } from "../navigation/useOpenIncomingShares";
import { preloadChat, useOpenChat } from "../navigation/useOpenChat";
import { MSymbol } from "../ui/MSymbol";
import { useLayoutMargin } from "../ui/tokens";
import { ZenHome } from "../zen/ZenHome";
import { HeaderDisc } from "./HeaderDisc";
import { zenComposerAskedAtom } from "./openHomeComposer";

function sessionFor({ environmentId }: MachineBot) {
  const session = appAtomRegistry.get(environmentSession.sessionStateAtom(environmentId));
  return AsyncResult.getOrElse(session, () => null)?.sessionId;
}

export function ZenLanding({ children }: { readonly children: ReactNode }) {
  const gt = useGT();
  const navigation = useNavigation();
  const chrome = useShellChrome();
  const insets = useSafeAreaInsets();
  const margin = useLayoutMargin();
  const roster = useMatterBots();
  const open = useOpenChat();
  const [composing, setCompose] = useState(false);
  const compose = useAtomValue(zenComposerAskedAtom) || composing;
  // What is shared to Matter opens the composer, once: Back still leads to Recents.
  const arrival = incomingShareArrival(useIncomingShare().pendingShare);
  const [opened, setOpened] = useState<string | null>(null);
  if (arrival !== null && arrival !== opened) {
    setOpened(arrival);
    setCompose(true);
  }
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const active = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a prompt or a pending creation may outlive Home or its chat selection
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      appAtomRegistry.set(zenComposerAskedAtom, false);
    };
  }, []);

  const current = useStableCallback((entry: MachineBot, session: string) => {
    const { environmentId, bot } = entry;
    if (
      !active.current ||
      !navigation.isFocused() ||
      chrome.chat ||
      !chrome.zen ||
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
  const newChat = (entry: MachineBot | null) => {
    if (!entry) return setCompose(true);
    const session = sessionFor(entry);
    if (!entry.bot.topicsSupported) {
      Dialog.alert(
        gt`New Conversation`,
        gt`Update Matter on this machine to start a separate conversation with this bot.`,
      );
      return;
    }
    if (!session || !current(entry, session)) return;
    Dialog.prompt({
      title: gt`New Conversation`,
      message: gt`Name this conversation with ${{ name: entry.bot.name }}. It starts with an empty chat and shares the bot’s memory.`,
      initialValue: "",
      confirmText: gt`Create`,
      onConfirm: (title) => void create(entry, session, title),
    });
  };

  if (compose)
    return (
      <>
        {children}
        <View style={{ position: "absolute", top: chrome.barTop, left: insets.left + margin }}>
          <HeaderDisc
            label={gt`Back to Recents`}
            onPress={() => {
              appAtomRegistry.set(zenComposerAskedAtom, false);
              setCompose(false);
            }}
          >
            <MSymbol name="chevron.left" color="label" size={19} weight="semibold" />
          </HeaderDisc>
        </View>
      </>
    );
  return (
    <>
      <ZenHome
        onNewChat={newChat}
        onSettings={() => chrome.openSection("SettingsTab")}
        onArchived={() => chrome.openSection("ArchivedTab")}
        onExit={() => setZenMode(false)}
      />
      {busy ? (
        <ActivityIndicator
          accessibilityLabel={gt`New Conversation`}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
    </>
  );
}
