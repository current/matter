import { AuthAccessWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { MatterBotRule, MatterBotRuleChannel } from "@t3tools/contracts/matterBotCards";
import { useGT } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../../../components/ui/Dialog";
import { useEnvironmentScope } from "../../../../state/session";
import { listBotRules, revokeBotRule } from "../api/matterBotCards";
import { errorHaptic } from "../ui/haptics";
import { MButton } from "../ui/MButton";
import { MRow, MSection } from "../ui/MList";
import { describeBotError } from "./botErrors";
import { useBotRequest } from "./useBotRequest";

/**
 * The sends a bot makes without asking. Each was saved by a Send on a draft card with "From now
 * on" ticked; revoking one applies to the very next send.
 */
export function BotSendRules(props: {
  readonly environmentId: EnvironmentId;
  readonly botId: string;
  readonly botName: string;
}) {
  const gt = useGT();
  const canManage = useEnvironmentScope(props.environmentId, AuthAccessWriteScope);
  const [revoking, setRevoking] = useState<string | null>(null);
  const rules = useBotRequest(
    () => listBotRules(props.environmentId, props.botId),
    true,
    `${props.environmentId}:${props.botId}`,
  );
  const revoke = (rule: MatterBotRule) =>
    Dialog.confirm({
      title: gt`Revoke This Rule?`,
      message: gt`${{ name: props.botName }} will ask again before it sends to ${{ recipient: rule.label }}.`,
      confirmText: gt({ context: "button that removes a sending rule" })`Revoke`,
      destructive: true,
      onConfirm: () => {
        setRevoking(rule.id);
        revokeBotRule(props.environmentId, props.botId, rule.id)
          .catch((error: unknown) => {
            errorHaptic();
            Dialog.alert(gt`Couldn’t Revoke the Rule`, describeBotError(error, gt));
          })
          .finally(() => {
            setRevoking(null);
            rules.reload();
          });
      },
    });
  const header = gt`Sends without asking`;
  if (rules.error !== null && rules.value === null)
    return (
      <MSection header={header}>
        <MRow
          title={gt`Sending rules unavailable`}
          subtitle={gt`The bot’s machine didn’t list its rules.`}
        />
        <MRow action title={gt`Retry`} accessory="none" onPress={rules.reload} />
      </MSection>
    );
  if (rules.value === null) return null;
  return (
    <MSection
      header={header}
      footer={
        rules.value.length === 0
          ? gt`${{ name: props.botName }} sends nothing until you tap Send on its draft. Tick “From now on” on a draft to let it send there without asking.`
          : canManage
            ? undefined
            : gt`This device isn’t allowed to change access on that machine.`
      }
    >
      {rules.value.length === 0 ? (
        <MRow title={gt`None yet`} />
      ) : (
        rules.value.map((rule) => (
          <MRow
            key={rule.id}
            title={
              rule.kind === "auto_reply"
                ? rule.threadTs
                  ? gt`Answers in a thread in ${{ where: rule.label }}`
                  : gt`Answers to ${{ where: rule.label }}`
                : gt`Sends to ${{ recipient: rule.label }}`
            }
            subtitle={ruleDescription(rule, props.botName, gt)}
            detailColor="secondaryInk"
            accessory={
              revoking === rule.id ? (
                "spinner"
              ) : (
                <MButton
                  title={gt({ context: "button that removes a sending rule" })`Revoke`}
                  accessibilityLabel={gt`Revoke the rule for ${{ recipient: rule.label }}`}
                  variant="tinted"
                  size="small"
                  destructive
                  loading={revoking === rule.id}
                  disabled={!canManage || revoking !== null}
                  onPress={() => revoke(rule)}
                />
              )
            }
          />
        ))
      )}
    </MSection>
  );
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
    ? gt`${{ channel }} · ${{ name }}’s answers there post without asking · Added ${{ since }}`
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
