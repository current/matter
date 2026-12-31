import {
  parseMatterBotCardReceiptId,
  type MatterBotCard,
  type MatterBotCardActionName,
} from "@t3tools/contracts/matterBotCards";
import { useGT } from "gt-react-native";
import { StyleSheet, View } from "react-native";

import { useBotCard } from "../../../api/matterBotCards";
import { MText } from "../../../ui/MText";
import { botCardRefOfItem } from "../../bot/botChatRows";
import { useBotChat } from "../../bot/BotChatContext";
import type { MatterChatCardProps } from "../index";
import { WorkStepRow } from "../WorkStepRow";
import { BotCard } from "./BotCard";

/** A tool row: the bot card its output names in a bot's chat, else the work-log step. */
export function DynamicToolCard(props: MatterChatCardProps) {
  const bot = useBotChat();
  const ref = bot ? botCardRefOfItem(props.entry.item) : undefined;
  if (ref) return <BotCard cardRef={ref} environmentId={props.environmentId} />;
  return <WorkStepRow {...props} />;
}

type Gt = ReturnType<typeof useGT>;

function receiptText(
  action: MatterBotCardActionName,
  revision: number,
  card: MatterBotCard | null,
  gt: Gt,
): string {
  switch (action) {
    case "keep":
      return gt({ context: "a memory line the user kept" })`Kept`;
    case "forget":
      return gt({ context: "a memory line the user removed" })`Forgotten`;
    case "undo":
      return gt`Reverted`;
    case "send":
      return gt`You sent this`;
    case "save_draft":
      return gt`You saved this as a draft`;
    case "discard":
      return gt`You discarded this draft`;
    case "edit":
      return gt`You edited this draft`;
    case "reopen":
      return gt`You reopened this draft`;
    case "submit": {
      const result = card?.result?.revision === revision ? card.result : null;
      if (card?.kind === "time_slots" && result) {
        const slot = card.payload.slots.find((candidate) => candidate.id === result.ids?.[0]);
        if (!slot) return gt`You said none of these times work`;
        const start = new Date(slot.start);
        if (!Number.isNaN(start.getTime()))
          return gt`You picked ${{
            time: start.toLocaleString(undefined, {
              weekday: "short",
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
            }),
          }}`;
      }
      if (
        (card?.kind === "product" || card?.kind === "places" || card?.kind === "comparison") &&
        result
      ) {
        const options: ReadonlyArray<{ readonly id: string; readonly name: string }> =
          card.kind === "comparison" ? card.payload.options : card.payload.items;
        const name = options.find((option) => option.id === result.ids?.[0])?.name;
        if (name) return gt`You picked ${{ choice: name }}`;
      }
      if (card?.kind === "choice" && result) {
        const labels = card.payload.options
          .filter((option) => result.ids?.includes(option.id))
          .map((option) => option.label);
        if (result.other) labels.push(result.other);
        if (labels.length > 0) return gt`You chose ${{ choice: labels.join(", ") }}`;
      }
      return gt`You answered`;
    }
    case "confirm":
      return gt`You confirmed`;
    case "cancel":
      return gt`You cancelled`;
    case "add":
      return gt`You added this to your calendar`;
    case "suggest_time":
      return gt`You suggested another time`;
    case "dismiss":
      return (card?.kind === "product" || card?.kind === "places" || card?.kind === "comparison") &&
        card.payload.pickable === true
        ? gt`You picked none of these`
        : gt({ context: "status of a card the user waved away" })`Dismissed`;
  }
}

/**
 * The message that tells a bot what the user did on its card. The card above already shows the
 * outcome, so the message reads as one quiet line, as Messages notes a reaction.
 */
export function BotCardReceiptRow(props: MatterChatCardProps) {
  const gt = useGT();
  const bot = useBotChat();
  const item = props.entry.item;
  const receipt = item.type === "user_message" ? parseMatterBotCardReceiptId(item.messageId) : null;
  const { card } = useBotCard(
    props.environmentId,
    receipt ? (bot?.id ?? null) : null,
    receipt?.cardId ?? "",
  );
  if (!receipt) return null;
  return (
    <View style={styles.row}>
      <MText variant="footnote" color="secondaryInk" style={styles.text}>
        {receiptText(receipt.action, receipt.revision, card, gt)}
      </MText>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { alignItems: "flex-end", paddingHorizontal: 4 },
  text: { textAlign: "right" },
});
