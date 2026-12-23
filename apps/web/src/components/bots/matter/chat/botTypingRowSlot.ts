import { onDemand } from "../../../../lib/matterOnDemand";

/** A bot's live row. Its page hands it over with its own code, so other chats never load the faces. */
export const BotTypingRowSlot = onDemand(() =>
  import("./BotTypingRow").then((module) => module.BotTypingRow),
);
