// Adapted from Rakazo for Matter. Apache-2.0, see matter/NOTICE.
import { ConnectionCard } from "../rakazo/ConnectionCard";
import { AuthSettingsWriteScope, AuthProvidersManageScope } from "@t3tools/contracts/auth";
import {
  matterBotMcpPreset,
  matterBotPresetNeedsClient,
} from "@t3tools/contracts/matterBotMcpPresets";
import { useEnvironmentScope } from "../../../../state/session";
import { useMatterApiConfig } from "../../../../addons/matterApi";
import { usePresetConnect } from "../MatterBotPresetApps";
import { connectCardTarget } from "@t3tools/shared/matterBotConnections";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";

import { CALENDAR_TARGET } from "../matterBotCalendarApi";
import { CONNECTIONS_TARGET, type ConnectionIntent } from "../matterBotConnectionNavigation";
import { CardButton, CardFooter, type BotCardViewProps } from "./botCardParts";

export function ConnectCard({
  card,
  actions,
  busy,
  act,
  botId,
  environmentId,
}: BotCardViewProps<"connect">) {
  const gt = useGT();
  const { server, reason } = card.payload;
  const config = useMatterApiConfig(environmentId);
  const manage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const settings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const known =
    config && manage && settings && actions.includes("dismiss")
      ? matterBotMcpPreset(server)
      : undefined;
  // Whether these can sign in depends on the computer's own key, which Connections explains.
  const preset = known && !matterBotPresetNeedsClient(known) ? known : undefined;
  const { connect, pending, panel, error } = usePresetConnect(config, botId);
  const open = card.state === "open";
  const target = connectCardTarget(server);
  const calendar = target.kind === "calendar";
  const intent: ConnectionIntent | undefined =
    target.kind === "google"
      ? { kind: "google", googleService: target.service, server }
      : target.kind === "api"
        ? { kind: "api", server }
        : target.kind === "mcp"
          ? { kind: "mcp", server }
          : undefined;
  const actionLabel = calendar
    ? gt`Choose calendars`
    : target.kind === "google"
      ? target.service === "calendar"
        ? gt`Connect Google Calendar`
        : gt`Connect Gmail`
      : target.kind === "api"
        ? gt`Add API connector`
        : gt`Open connections`;
  const metaText = preset
    ? gt`The bot asks for access to ${{ server: preset.name }}.`
    : calendar
      ? gt`You choose which calendars it can see. Nothing goes on your calendar until you click Add.`
      : target.kind === "google"
        ? gt`This uses your own Google key. Connections has the sign-in and the setup steps.`
        : target.kind === "api"
          ? gt`Configure this HTTP API connector in Connections and review each tool’s rule.`
          : gt`The bot asks for access to ${{ server }}.`;
  return (
    <>
      <div data-mbc-body="">
        <ConnectionCard
          title={reason}
          subtitle={open ? metaText : null}
          action={
            open &&
            (preset && !panel ? (
              <CardButton
                variant="primary"
                busy={!!pending}
                disabled={busy !== null || !!pending}
                onClick={() => void connect(preset)}
              >
                {gt`Connect ${{ name: preset.name }}`}
              </CardButton>
            ) : null)
          }
        />
        {open && preset && error ? (
          <p role="alert" data-mbc-meta="">
            {error}
          </p>
        ) : null}
        {open && preset ? panel : null}
      </div>
      {open ? (
        <CardFooter
          leading={
            actions.includes("dismiss") ? (
              <CardButton
                variant="quiet"
                disabled={busy !== null || !!pending}
                busy={busy === "dismiss"}
                onClick={() => void act({ action: "dismiss" })}
              >
                {gt({ context: "button that dismisses a card" })`Dismiss`}
              </CardButton>
            ) : null
          }
        >
          {!preset || error ? (
            <Link
              data-mbc-button="primary"
              to="/bots/matter/$botId"
              params={{ botId }}
              search={{ environmentId, tab: "settings" }}
              hash={calendar ? CALENDAR_TARGET : CONNECTIONS_TARGET}
              {...(intent ? { state: { matterBotConnectionIntent: intent } } : {})}
            >
              {actionLabel}
            </Link>
          ) : null}
        </CardFooter>
      ) : null}
    </>
  );
}
