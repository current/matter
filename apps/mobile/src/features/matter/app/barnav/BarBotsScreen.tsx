import { Host, Picker, Text as SwiftText } from "@expo/ui/swift-ui";
import { pickerStyle, tag } from "@expo/ui/swift-ui/modifiers";
import { useGT } from "gt-react-native";
import { StyleSheet, View } from "react-native";

import { BOT_PAGE_HEADER, BotModeCrew } from "../botmode/BotModeCrew";
import { BotModeRooms } from "../botmode/BotModeRooms";
import { BotModeToday } from "../botmode/BotModeToday";
import { setBotModePage, useBotModeState } from "../botmode/botModeStore";
import type { BotModePage } from "../botmode/botModeTypes";
import { useBotModeContext } from "../botmode/useBotModeData";
import { selectionHaptic } from "../ui/haptics";
import { useMatterTint, usePageMargins } from "../ui/tokens";

/**
 * The Glass Bar's Bots: the crew, its rooms and today's brief under one large title, switched
 * with a segmented control as Music switches its library.
 */
export function BarBotsScreen() {
  const gt = useGT();
  const context = useBotModeContext();
  const { page } = useBotModeState();
  const tint = useMatterTint();
  const margins = usePageMargins();
  const choices: { readonly value: BotModePage; readonly label: string }[] = [
    { value: "crew", label: gt({ context: "the page of every bot" })`Crew` },
    { value: "rooms", label: gt({ context: "group chats of bots" })`Rooms` },
    { value: "today", label: gt({ context: "what the bots have for today" })`Today` },
  ];
  const header = (
    <View style={[styles.header, { paddingLeft: margins.left, paddingRight: margins.right }]}>
      <Host matchContents={{ vertical: true }} seedColor={tint} style={styles.stretch}>
        <Picker
          label={gt`Bots`}
          selection={page}
          onSelectionChange={(value: BotModePage | null) => {
            if (value === null) return;
            selectionHaptic();
            setBotModePage(value);
          }}
          modifiers={[pickerStyle("segmented")]}
        >
          {choices.map((choice) => (
            <SwiftText key={choice.value} modifiers={[tag(choice.value)]}>
              {choice.label}
            </SwiftText>
          ))}
        </Picker>
      </Host>
    </View>
  );
  switch (page) {
    case "crew":
      return <BotModeCrew context={context} header={header} />;
    case "rooms":
      return <BotModeRooms context={context} header={header} />;
    case "today":
      return <BotModeToday context={context} header={header} />;
  }
}

const styles = StyleSheet.create({
  header: { paddingTop: BOT_PAGE_HEADER.top, paddingBottom: BOT_PAGE_HEADER.bottom },
  stretch: { alignSelf: "stretch" },
});
