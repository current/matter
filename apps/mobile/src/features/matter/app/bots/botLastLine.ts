import { scopedThreadKey } from "../../../../lib/scopedEntities";
import type { MachineBot } from "../api/matterBots";
import type { LatestReply } from "../drawer/chatPreview";

/** The newest line of a bot's conversation: its host's reading, else the reply this device read. */
export function botLastLine(
  entry: MachineBot,
  replies: ReadonlyMap<string, LatestReply>,
): string | null {
  if (entry.lastLine) return entry.lastLine;
  const main = entry.bot.mainThreadId;
  const reply = main === null ? undefined : replies.get(scopedThreadKey(entry.environmentId, main));
  return reply?.text.replace(/\s+/g, " ").trim() || null;
}
