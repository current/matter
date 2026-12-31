import { AuthAccessWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  MatterBotRule,
  MatterBotRuleChannel,
  MatterBotRulesResponse,
} from "@t3tools/contracts/matterBotCards";
import { useGT } from "gt-react";
import { useState } from "react";

import { matterApiRequest, type MatterApiConfig } from "../../../addons/matterApi";
import { useEnvironmentScope } from "../../../state/session";
import { SettingsRow } from "../../settings/settingsLayout";
import { Button } from "../../ui/button";
import { toastManager } from "../../ui/toast";
import { matterBotErrorMessage, useMatterBotsQuery } from "./matterBotsApi";

const rulesPath = (botId: string) => `/api/mattr/native-bots/${encodeURIComponent(botId)}/rules`;

/**
 * The sends a bot makes without asking, as rows of Settings → Permissions. Each was saved by a
 * Send on a draft card; revoking one applies to the very next send.
 */
export function MatterBotSendRules({
  config,
  environmentId,
  botId,
  botName,
  connected,
}: {
  readonly config: MatterApiConfig;
  readonly environmentId: EnvironmentId;
  readonly botId: string;
  readonly botName: string;
  readonly connected: boolean;
}) {
  const gt = useGT();
  const [reload, setReload] = useState(0);
  const [revoking, setRevoking] = useState<string | null>(null);
  const canManage = useEnvironmentScope(environmentId, AuthAccessWriteScope) && connected;
  const query = useMatterBotsQuery(`rules:${config.baseUrl}:${botId}:${reload}`, (signal) =>
    matterApiRequest<MatterBotRulesResponse>(config, rulesPath(botId), { signal }),
  );
  const rules = query.data?.rules ?? [];

  const revoke = async (rule: MatterBotRule) => {
    setRevoking(rule.id);
    try {
      await matterApiRequest(config, `${rulesPath(botId)}/${encodeURIComponent(rule.id)}/revoke`, {
        method: "POST",
      });
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Could not revoke the rule`,
        description: matterBotErrorMessage(error),
      });
    }
    setRevoking(null);
    setReload((value) => value + 1);
  };

  if (query.error !== null && query.data === null)
    return (
      <SettingsRow
        title={gt`Sending rules unavailable`}
        description={gt`The bot's host did not list its rules.`}
        control={
          <Button size="xs" variant="outline" onClick={() => setReload((value) => value + 1)}>
            {gt`Retry`}
          </Button>
        }
      />
    );
  if (query.data === null) return null;
  if (rules.length === 0)
    return (
      <SettingsRow
        title={gt`None yet`}
        description={gt`${{ name: botName }} sends nothing until you press Send on its draft. Tick “From now on” on a draft to let it send there without asking.`}
      />
    );
  return rules.map((rule) => (
    <SettingsRow
      key={rule.id}
      title={
        rule.kind === "auto_reply"
          ? rule.threadTs
            ? gt`Answers in a thread in ${{ where: rule.label }}`
            : gt`Answers to ${{ where: rule.label }}`
          : gt`Sends to ${{ recipient: rule.label }}`
      }
      description={ruleDescription(rule, botName, gt)}
      control={
        <Button
          size="xs"
          variant="destructive-outline"
          disabled={!canManage || revoking !== null}
          aria-label={gt`Revoke the rule for ${{ recipient: rule.label }}`}
          onClick={() => void revoke(rule)}
        >
          {gt({ context: "button that removes a sending rule" })`Revoke`}
        </Button>
      }
    />
  ));
}

function ruleDescription(rule: MatterBotRule, name: string, gt: ReturnType<typeof useGT>) {
  const channel = CHANNEL_NAMES[rule.channel];
  const created = new Date(rule.createdAt);
  const since = created.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(created.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }),
  });
  return rule.kind === "auto_reply"
    ? gt`${{ channel }} · ${{ name }}'s answers to messages there post without asking · Added ${{ since }}`
    : rule.channel === "agentmail" || rule.channel === "gmail"
      ? gt`${{ channel }} · Emails to this address send without asking · Added ${{ since }}`
      : gt`${{ channel }} · Messages there send without asking · Added ${{ since }}`;
}

const CHANNEL_NAMES: Record<MatterBotRuleChannel, string> = {
  agentmail: "Bot Email",
  gmail: "Gmail",
  slack: "Slack",
  telegram: "Telegram",
  discord: "Discord",
  imessage: "iMessage",
};
