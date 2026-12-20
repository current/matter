import { connectCardTarget } from "@t3tools/shared/matterBotConnections";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";

import { CALENDAR_TARGET } from "../matterBotCalendarApi";
import { CONNECTIONS_TARGET, type ConnectionIntent } from "../matterBotConnectionNavigation";
import { CardButton, CardFooter, type BotCardViewProps } from "./botCardParts";

/**
 * The bot needs a connection. Legacy calendar requests open Calendar access; Google OAuth,
 * HTTP/API, and MCP server requests open Connections with the matching setup flow selected.
 */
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
  const metaText = calendar
    ? gt`You choose which calendars it can see. Nothing goes on your calendar until you click Add.`
    : target.kind === "google"
      ? gt`Sign in with Google in Connections to grant access and review each tool’s rule.`
      : target.kind === "api"
        ? gt`Configure this HTTP API connector in Connections and review each tool’s rule.`
        : gt`The bot asks for access to ${{ server }}.`;
  return (
    <>
      <div data-mbc-body="">
        <div data-mbc-text="" dir="auto">
          {reason}
        </div>
        {open ? <p data-mbc-meta="">{metaText}</p> : null}
      </div>
      {open ? (
        <CardFooter
          leading={
            actions.includes("dismiss") ? (
              <CardButton
                variant="quiet"
                disabled={busy !== null}
                busy={busy === "dismiss"}
                onClick={() => void act({ action: "dismiss" })}
              >
                {gt({ context: "button that dismisses a card" })`Dismiss`}
              </CardButton>
            ) : null
          }
        >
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
        </CardFooter>
      ) : null}
    </>
  );
}
