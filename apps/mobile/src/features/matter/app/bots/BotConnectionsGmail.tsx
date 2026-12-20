import { useGT } from "gt-react-native";
import { useRef, useState } from "react";

import * as Dialog from "../../../../components/ui/Dialog";
import { botGmail, type ConnectionOwner, type GmailMode } from "../api/matterBotConnections";
import { MMenuRow, type MChoice } from "../settings/kit/MSettingsRows";
import { MRow, MSection } from "../ui/MList";
import { BotConnectionsStatus, connectionErrorText } from "./BotConnectionsStatus";
import { useConnectionResource } from "./BotConnectionsResource";

export function useBotGmail(owner: ConnectionOwner, allowed: boolean, paused: boolean) {
  const gmail = useConnectionResource(() => botGmail.read(owner), allowed);
  const [picker, setPicker] = useState<Picker | null>(null);
  const attempt = useRef(0);
  const close = () => {
    attempt.current++;
    setPicker(null);
  };
  const discover = async () => {
    if (!allowed || !gmail.value || gmail.busy || picker?.phase === "looking") return;
    const current = ++attempt.current;
    setPicker({ phase: "looking" });
    try {
      const result = await botGmail.discover(owner, paused);
      if (current === attempt.current) setPicker({ phase: "ready", result });
    } catch (error) {
      if (current === attempt.current) setPicker({ phase: "failed", error });
    }
  };
  return {
    ...gmail,
    picker,
    close,
    discover,
    reload: () => {
      close();
      gmail.reload();
    },
  };
}

type Discovery = Awaited<ReturnType<typeof botGmail.discover>>;
type Picker =
  | { phase: "looking" }
  | { phase: "ready"; result: Discovery }
  | { phase: "failed"; error: unknown };

function sourceText(
  gt: ReturnType<typeof useGT>,
  connector: string,
  sessionOnly: boolean,
  maxMode: GmailMode,
) {
  const source = sessionOnly
    ? gt`${{ connector }} · Running session only`
    : connector === "Claude Code"
      ? gt`Claude Code on host`
      : gt`MCP · ${{ connector }}`;
  const limit =
    maxMode === "send" ? gt`Up to Send` : maxMode === "draft" ? gt`Up to Draft` : gt`Read only`;
  const schedule = sessionOnly ? gt`No scheduled checks` : gt`Supports scheduled checks`;
  return gt`${{ source }} · ${{ schedule }} · ${{ limit }}`;
}

export function BotConnectionsGmail(props: {
  readonly owner: ConnectionOwner;
  readonly gmail: ReturnType<typeof useBotGmail>;
  readonly name: string;
  readonly host: string;
  readonly paused: boolean;
}) {
  const gt = useGT();
  const { owner, name, host, paused, gmail } = props;
  const { picker, close, discover } = gmail;
  const header = gt`Gmail`;
  if (!gmail.value) return <BotConnectionsStatus header={header} {...gmail} />;
  const approval = gt`You approve the exact sender, recipient, subject, message and reply thread before every send.`;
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
  const found = picker?.phase === "ready" ? picker.result : null;
  return (
    <>
      {!picker || gmail.value.length ? (
        <MSection
          header={header}
          footer={
            gmail.value.length > 0
              ? [
                  gt`Access applies only to ${{ name }}. MCP servers and provider apps have separate permissions.`,
                  gmail.value.some((account) => account.maxMode === "send") ? approval : null,
                ]
                  .filter(Boolean)
                  .join(" ")
              : undefined
          }
        >
          {gmail.value.map(({ email, connector, sessionOnly, maxMode, mode, modes }) => {
            if (!connector)
              return (
                <MRow
                  key={email}
                  title={email}
                  subtitle={gt`Inactive. Find this account again and choose new permissions.`}
                />
              );
            const available = paused ? modes.slice(0, modes.indexOf(mode) + 1) : modes;
            const source = sourceText(gt, connector, sessionOnly, maxMode);
            const subtitle =
              paused && sessionOnly ? gt`${{ source }}. Unavailable while paused.` : source;
            if (available.length === 1)
              return (
                <MRow key={email} title={email} subtitle={subtitle} value={choices[mode].label} />
              );
            return (
              <MMenuRow
                key={email}
                title={email}
                subtitle={subtitle}
                choices={available.map((level) => choices[level])}
                selected={mode}
                disabled={gmail.busy || picker !== null}
                onSelect={(next) => {
                  if (next === mode || !available.includes(next)) return;
                  const save = () => void gmail.save(() => botGmail.setAccess(owner, email, next));
                  if (next === "off") return save();
                  Dialog.confirm({
                    title: gt`Set ${{ name }}’s access to ${{ email }} to ${{ level: choices[next].label }}?`,
                    message: [
                      gt`${{ host }} · ${{ connector }}`,
                      choices[next].description,
                      next === "send" ? approval : null,
                      gt`Other bots’ permissions stay the same.`,
                    ]
                      .filter(Boolean)
                      .join("\n\n"),
                    confirmText: gt`Save Access`,
                    onConfirm: save,
                  });
                }}
              />
            );
          })}
          {!picker ? (
            <MRow
              action
              title={gt`Find Accounts`}
              subtitle={
                paused
                  ? gt`Check Claude Code and compatible Gmail MCP servers on ${{ host }}. Resume ${{ name }} to check its session or grant access.`
                  : gt`Check Claude Code and compatible Gmail MCP servers on ${{ host }}, plus this bot’s running Codex or Claude Code session.`
              }
              accessory={gmail.busy ? "spinner" : "none"}
              disabled={gmail.busy}
              onPress={() => void discover()}
            />
          ) : null}
        </MSection>
      ) : null}
      {picker ? (
        <MSection
          header={gt`Gmail on ${{ host }}`}
          footer={
            picker.phase !== "looking"
              ? gt`For scheduled checks, use Claude Code on this machine or a signed-in MCP server enabled for all projects in Settings → Tools. Servers such as gmail or google-workspace must offer a profile, message search and thread reading.`
              : undefined
          }
        >
          {picker.phase === "looking" ? (
            <MRow title={gt`Looking for Accounts…`} accessory="spinner" />
          ) : null}
          {picker.phase === "failed" ? (
            <MRow
              title={gt`Couldn’t Check Gmail Accounts`}
              subtitle={connectionErrorText(picker.error, gt)}
            />
          ) : null}
          {found?.choices.length === 0 ? (
            <MRow title={gt`No New Accounts for ${{ name }}`} />
          ) : null}
          {found?.choices.map((candidate) => {
            const { email, source, connector, maxMode, botId } = candidate;
            const summary = sourceText(gt, connector, botId !== undefined, maxMode);
            return (
              <MRow
                key={JSON.stringify([email, source])}
                title={email}
                subtitle={summary}
                value={gt`Connect`}
                accessory="none"
                action
                disabled={gmail.busy}
                onPress={() =>
                  Dialog.confirm({
                    title: gt`Connect ${{ email }} on ${{ host }}?`,
                    message: [
                      summary,
                      gt`All bots start with access off. Choose permissions for ${{ name }} separately.`,
                    ].join("\n\n"),
                    confirmText: gt`Connect`,
                    onConfirm: () => {
                      close();
                      void gmail.save(() => botGmail.connect(owner, candidate));
                    },
                  })
                }
              />
            );
          })}
          {found?.incomplete ? (
            <MRow title={gt`Some Gmail connectors couldn’t be checked.`} />
          ) : null}
          {found?.ambiguous ? (
            <MRow
              title={gt`A connector returned the same address twice. Check the accounts on ${{ host }} and try again.`}
            />
          ) : null}
          {found?.alreadyBound ? (
            <MRow
              title={gt`Already Connected`}
              subtitle={gt`To switch sources, disconnect the account in Settings → Add-ons → Matter Bots on ${{ host }} first. This removes access for all bots.`}
            />
          ) : null}
          {picker.phase !== "looking" ? (
            <MRow action title={gt`Look Again`} accessory="none" onPress={() => void discover()} />
          ) : null}
          <MRow
            action
            title={picker.phase === "looking" ? gt`Cancel` : gt`Done`}
            accessory="none"
            onPress={close}
          />
        </MSection>
      ) : null}
    </>
  );
}
