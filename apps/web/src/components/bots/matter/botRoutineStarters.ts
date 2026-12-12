import { gmailAccess, type MatterBotGmailState } from "./matterBotGmailApi";

export function gmailWatchAccounts(state: MatterBotGmailState | null, botId: string) {
  if (state?.mcp !== true) return [];
  // An owner pins the connector to a running bot session, even for this bot's own grant.
  return state.accounts.filter(
    (account) => account.botId === undefined && gmailAccess(account, botId) !== "off",
  );
}
