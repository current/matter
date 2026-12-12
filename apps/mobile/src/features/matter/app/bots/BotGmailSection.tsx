import { useGT } from "gt-react-native";

import * as Dialog from "../../../../components/ui/Dialog";
import { botGmail, type ConnectionOwner, type GmailMode } from "../api/matterBotConnections";
import { MMenuRow, type MChoice } from "../settings/kit/MSettingsRows";
import { MRow, MSection } from "../ui/MList";
import { BotConnectionsStatus, useConnectionResource } from "./BotConnectionsResource";

export function useBotGmail(owner: ConnectionOwner, allowed: boolean) {
  return useConnectionResource(() => botGmail.read(owner), allowed);
}

export function BotGmailSection(props: {
  readonly owner: ConnectionOwner;
  readonly gmail: ReturnType<typeof useBotGmail>;
  readonly name: string;
  readonly paused: boolean;
}) {
  const gt = useGT();
  const { owner, name, paused, gmail } = props;
  const header = gt`Gmail`;
  if (!gmail.value) return <BotConnectionsStatus header={header} {...gmail} />;
  if (gmail.value.length === 0)
    return (
      <MSection header={header}>
        <MRow
          title={gt`No Accounts for This Bot`}
          subtitle={gt`Manage accounts on this machine in Settings → Add-ons → Matter Bots.`}
        />
      </MSection>
    );
  const choices: Record<GmailMode, MChoice<GmailMode>> = {
    off: {
      value: "off",
      label: gt({ context: "Gmail access level" })`Off`,
      description: gt`No access.`,
    },
    read: {
      value: "read",
      label: gt({ context: "Gmail access level" })`Read`,
      description: gt`Search and read mail.`,
    },
    draft: {
      value: "draft",
      label: gt({ context: "Gmail access level" })`Draft`,
      description: gt`Read mail and save drafts.`,
    },
    send: {
      value: "send",
      label: gt({ context: "Gmail access level" })`Send`,
      description: gt`Read, draft and ask to send each message.`,
    },
  };
  return (
    <MSection
      header={header}
      footer={
        gmail.value.some((account) => account.modes.includes("send"))
          ? gt`With Send, you approve the exact sender, recipient, subject, message and reply thread each time. MCP servers have separate permissions.`
          : gt`MCP servers have separate permissions.`
      }
    >
      {gmail.value.map(({ email, connector, sessionOnly, mode, modes }) => {
        if (!connector)
          return (
            <MRow
              key={email}
              title={email}
              subtitle={gt`Inactive. Reconnect this account on the bot’s machine.`}
            />
          );
        const available = paused ? modes.slice(0, modes.indexOf(mode) + 1) : modes;
        const subtitle = sessionOnly ? gt`${{ connector }} · This bot’s session only` : connector;
        if (available.length === 1)
          return <MRow key={email} title={email} subtitle={subtitle} value={choices[mode].label} />;
        return (
          <MMenuRow
            key={email}
            title={email}
            subtitle={subtitle}
            choices={available.map((level) => choices[level])}
            selected={mode}
            disabled={gmail.busy}
            onSelect={(next) => {
              if (next === mode || !available.includes(next)) return;
              const save = () => void gmail.save(() => botGmail.setAccess(owner, email, next));
              if (next !== "send") return save();
              Dialog.confirm({
                title: gt`Let ${{ name }} ask to send from ${{ email }}?`,
                message: gt`This also allows reading mail and saving drafts. You approve each exact message before it’s sent.`,
                confirmText: gt`Allow Requests`,
                onConfirm: save,
              });
            }}
          />
        );
      })}
    </MSection>
  );
}
