import { createBotTransfer } from "@t3tools/client-runtime/matter/bot-transfer";
import { MatterBotConnectionsState } from "@t3tools/contracts/matterBotConnections";
import { MatterBotGmailState } from "@t3tools/contracts/matterBotGmail";
import type { MatterBot } from "@t3tools/contracts/matterNativeBots";
import * as Schema from "effect/Schema";

import { matterApiRequest, type MatterApiConfig } from "../../../addons/matterApi";
import { matterBotArtifactsApi } from "./matterBotArtifactsApi";
import { gmailAccess } from "./matterBotGmailApi";
import { matterBotsApi } from "./matterBotsApi";
import { checkMoveDocuments, transferDocuments } from "./matterBotTransferDocuments.logic";

export {
  canMoveBot,
  ComputerMoveError,
  hasInitialAccess,
  routineOmission,
  sameArtifactCopies,
  sameArtifactRevision,
  TransferCheckpoint,
  type TransferStep,
} from "@t3tools/client-runtime/matter/bot-transfer";

export const { transferInventory, checkProtectionSupport, moveMatterBot } =
  createBotTransfer<MatterApiConfig>({
    bots: matterBotsApi,
    artifacts: matterBotArtifactsApi,
    computer: (config, id, signal) =>
      matterApiRequest(config, `/api/mattr/native-bots/${encodeURIComponent(id)}/computer`, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
      }),
    documents: { checkMoveDocuments, transferDocuments },
    scratchpad: {
      list: (config, botId, status, signal) =>
        matterBotsApi.scratchpadList(config, botId, status, signal),
      add: (config, botId, input) => matterBotsApi.scratchpadAdd(config, botId, input),
    },
  });

const isConnectionsState = Schema.is(MatterBotConnectionsState);
const isGmailState = Schema.is(MatterBotGmailState);

export function transferAppNames(state: unknown) {
  if (!isConnectionsState(state)) return null;
  return state.connections.map(({ server }) => server);
}

export function transferAppReview(
  apps: readonly string[] | null,
  destination: Readonly<Record<string, { enabled: boolean }>> | undefined,
) {
  const missing: string[] = [];
  const check: string[] = [];
  for (const name of apps ?? []) {
    if (destination && !destination[name]?.enabled) missing.push(name);
    else check.push(name);
  }
  return { missing, check };
}

export function transferMailboxes(state: unknown, botId: string) {
  if (!isGmailState(state)) return null;
  return state.accounts
    .filter((account) => gmailAccess(account, botId) !== "off")
    .map(({ email }) => email);
}

export function transferPostingChannels({ grants }: MatterBot) {
  return [
    ...(grants.slack ? ["Slack"] : []),
    ...(grants.telegram ? ["Telegram"] : []),
    ...(grants.discord ? ["Discord"] : []),
  ];
}
