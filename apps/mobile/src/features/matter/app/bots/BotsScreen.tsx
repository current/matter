import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { ThreadId, type MatterBotActivity } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useLayoutEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";

import * as Dialog from "../../../../components/ui/Dialog";
import { RefreshControl } from "../../../../components/ui/RefreshControl";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { useThreadShells } from "../../../../state/entities";
import { startOpeningEnvironmentThread } from "../../../../state/threads";
import {
  botNeedsYouReason,
  liveBotActivity,
  matterBotsActions,
  useMatterBots,
  type MachineBot,
} from "../api/matterBots";
import { useMatterNavigation, useMatterRootNavigation } from "../navigation/matterRoutes";
import { useOpenChat } from "../navigation/useOpenChat";
import { MEmptyState } from "../ui/MEmptyState";
import { MSection } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MatterColors } from "../ui/tokens";
import { BotRow, type BotRowAction } from "./BotRow";

/**
 * Every bot on every connected machine with Matter Bots on, as a grouped list: one section, or
 * one per machine when several host bots. A row opens the bot's main chat where chats open here.
 */
export function BotsScreen() {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const root = useMatterRootNavigation();
  const openChat = useOpenChat();
  const roster = useMatterBots();
  const shells = useThreadShells();
  const [refreshing, setRefreshing] = useState(false);

  const canAdd = roster.machines.length > 0;
  const newBot = useStableCallback(() => root.navigate("NewBot"));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- New Bot is a native bar item, set through the navigator's options
  useLayoutEffect(() => {
    navigation.setOptions({
      unstable_headerRightItems: (): NativeStackHeaderItem[] =>
        canAdd
          ? [
              {
                type: "button",
                label: gt`New Bot`,
                icon: { type: "sfSymbol", name: "plus" },
                onPress: () => newBot(),
              },
            ]
          : [],
    });
  }, [navigation, gt, canAdd, newBot]);

  const onAction = useStableCallback((entry: MachineBot, action: BotRowAction) => {
    const params = { environmentId: entry.environmentId, botId: entry.bot.id };
    switch (action) {
      case "open": {
        const main = entry.bot.mainThreadId;
        if (main === null) {
          Dialog.alert(
            gt`Chat Not Ready`,
            gt`This bot’s chat is still being set up. Try again in a moment.`,
          );
          return;
        }
        startOpeningEnvironmentThread(entry.environmentId, ThreadId.make(main));
        openChat({ environmentId: entry.environmentId, threadId: main });
        return;
      }
      case "memory":
        return root.navigate("BotMemory", params);
      case "routines":
        return root.navigate("BotRoutines", params);
      case "settings":
        return root.navigate("BotSettings", params);
    }
  });

  const refresh = () => {
    setRefreshing(true);
    void matterBotsActions.refresh().finally(() => setRefreshing(false));
  };

  const several = roster.machines.length > 1;
  const rows = roster.bots
    .map((entry) => ({
      entry,
      activity: liveBotActivity(entry, shells),
      reason: botNeedsYouReason(entry, shells),
    }))
    .sort(
      (left, right) =>
        RANK[left.activity] - RANK[right.activity] ||
        left.entry.bot.name.localeCompare(right.entry.bot.name),
    );

  const empty = (() => {
    if (!roster.loaded && roster.bots.length === 0) {
      return (
        <View accessible accessibilityLabel={gt`Loading Bots…`} style={styles.loading}>
          <ActivityIndicator color={MatterColors.secondaryLabel} />
        </View>
      );
    }
    if (roster.bots.length === 0) {
      return (
        <MEmptyState
          page
          symbol="person.2"
          title={gt`No Bots Yet`}
          // The bar's + adds one, as in Contacts.
          description={gt`A bot is a teammate with its own chat, memory and routines. Add one to get started.`}
        />
      );
    }
    return null;
  })();

  return (
    <MGroupedScreen refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}>
      {empty ?? (
        <MSection>
          {rows.map(({ entry, activity, reason }) => (
            <BotRow
              key={`${entry.environmentId}:${entry.bot.id}`}
              entry={entry}
              activity={activity}
              reason={reason}
              machine={several ? entry.machineLabel : null}
              onAction={onAction}
            />
          ))}
        </MSection>
      )}
      {roster.failed.length > 0 && roster.bots.length > 0 ? (
        <MSection
          footer={gt`Couldn’t reach ${{ machines: roster.failed.join(", ") }}. Bots there show as they last were.`}
        >
          {null}
        </MSection>
      ) : null}
    </MGroupedScreen>
  );
}

/** Bots that need you lead, then those at work, then the rest by name. */
const RANK: Record<MatterBotActivity, number> = {
  "needs-you": 0,
  failed: 1,
  working: 2,
  waiting: 3,
  idle: 4,
  offline: 5,
};

const styles = StyleSheet.create({
  loading: { paddingVertical: 96, alignItems: "center" },
});
