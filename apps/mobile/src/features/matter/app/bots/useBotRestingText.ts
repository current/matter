import {
  botRestingLine,
  type BotRestingLine,
} from "@t3tools/client-runtime/matter/bot-resting-line";
import { matterBotRoleKey } from "@t3tools/contracts/matterNativeBots";
import { useGT, useMessages } from "gt-react-native";

import type { MachineBot } from "../api/matterBots";
import { useLatestReplies } from "../drawer/latestReplies";
import { botLastLine } from "./botLastLine";

/** The resting line in words, for every list of bots. */
export function useBotRestingWords(): (line: BotRestingLine) => string {
  const gt = useGT();
  const m = useMessages();
  return (line) =>
    line.kind === "line" ? line.text : line.kind === "preset" ? m(line.label) : gt`No messages yet`;
}

/** What a bot's row says while nothing needs saying: its latest message, never its instructions. */
export function useBotRestingText(): (entry: MachineBot) => string {
  const replies = useLatestReplies();
  const words = useBotRestingWords();
  return (entry) =>
    words(botRestingLine(botLastLine(entry, replies), matterBotRoleKey(entry.bot.rolePrompt))!);
}
