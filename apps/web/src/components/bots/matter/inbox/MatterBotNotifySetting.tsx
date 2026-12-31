import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { MatterBotNotifyLevel } from "@t3tools/contracts/matterBotInbox";
import { useGT } from "gt-react";

import { SettingsRow, SettingsSection } from "../../../settings/settingsLayout";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../../ui/select";
import { toastManager } from "../../../ui/toast";
import { botNotifyLevel } from "./botInbox";
import { setBotNotifyLevel, useBotInboxHosts } from "./botInboxStore";

/** How a bot may notify: kept on its computer, so every device agrees. */
export function MatterBotNotifySetting({
  environmentId,
  botId,
  name,
  disabled,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: string;
  readonly name: string;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const hosts = useBotInboxHosts();
  // A computer too old to keep the setting has no inbox: nothing to show.
  if (!hosts.get(environmentId)?.inbox) return null;
  const level = botNotifyLevel(hosts, environmentId, botId);
  const labels: Record<MatterBotNotifyLevel, string> = {
    all: gt`All messages`,
    needs_you: gt`Needs you only`,
    off: gt({ context: "bot notifications" })`Off`,
  };
  const change = async (next: MatterBotNotifyLevel) => {
    if (await setBotNotifyLevel(environmentId, botId, next)) return;
    toastManager.add({ type: "error", title: gt`Could not save ${{ name }}'s notifications` });
  };
  return (
    <SettingsSection title={gt`Notifications`}>
      <SettingsRow
        title={gt`Notify me about`}
        description={
          level === "all"
            ? gt`Each reply, and anything it needs you for.`
            : level === "needs_you"
              ? gt`Only drafts, approvals and questions that wait on you.`
              : gt`Nothing. Its items still show in the inbox.`
        }
        control={
          <Select
            value={level}
            disabled={disabled}
            onValueChange={(value) => {
              if (value) void change(value as MatterBotNotifyLevel);
            }}
          >
            <SelectTrigger size="sm" className="w-40 shrink-0" aria-label={gt`Notify me about`}>
              <SelectValue>{labels[level]}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              {(["all", "needs_you", "off"] as const).map((value) => (
                <SelectItem key={value} value={value}>
                  {labels[value]}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />
    </SettingsSection>
  );
}
