import { useGT } from "gt-react-native";
import { StyleSheet, View } from "react-native";

import { BOT_PAGE_HEADER, BotModeCrew } from "../botmode/BotModeCrew";
import { BotModeRooms } from "../botmode/BotModeRooms";
import { setBotModePage, useBotModeState } from "../botmode/botModeStore";
import type { BotModePage } from "../botmode/botModeTypes";
import { useBotModeContext } from "../botmode/useBotModeData";
import { MSegmented } from "../ui/MNativeControl";
import { usePageMargins } from "../ui/tokens";

/**
 * The Glass Bar's Bots: the crew with its day and health, and its rooms, under one large title,
 * switched with a segmented control as Music switches its library.
 */
export function BarBotsScreen() {
  const gt = useGT();
  const context = useBotModeContext();
  const { page } = useBotModeState();
  const margins = usePageMargins();
  const choices: { readonly value: BotModePage; readonly label: string }[] = [
    { value: "crew", label: gt`Bots` },
    { value: "rooms", label: gt({ context: "group chats of bots" })`Rooms` },
  ];
  const header = (
    <View style={[styles.header, { paddingLeft: margins.left, paddingRight: margins.right }]}>
      <MSegmented label={gt`Bots`} choices={choices} selected={page} onSelect={setBotModePage} />
    </View>
  );
  switch (page) {
    case "crew":
      return <BotModeCrew context={context} header={header} />;
    case "rooms":
      return <BotModeRooms context={context} header={header} />;
  }
}

const styles = StyleSheet.create({
  header: { paddingTop: BOT_PAGE_HEADER.top, paddingBottom: BOT_PAGE_HEADER.bottom },
});
