import { MATTER_BOT_CALENDAR_CONNECT_SERVER } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";

import { CALENDAR_TARGET } from "../matterBotCalendarApi";
import { CONNECTIONS_TARGET } from "../matterBotConnectionNavigation";
import { CardButton, CardFooter, type BotCardViewProps } from "./botCardParts";

/**
 * The bot needs a connection. A calendar opens the bot's Calendar access; any other server opens
 * the bot's Connections, whose picker also leads to Settings → Tools.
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
  const calendar = server.trim().toLowerCase() === MATTER_BOT_CALENDAR_CONNECT_SERVER;
  return (
    <>
      <div data-mbc-body="">
        <div data-mbc-text="" dir="auto">
          {reason}
        </div>
        {open ? (
          <p data-mbc-meta="">
            {calendar
              ? gt`You choose which calendars it can see. Nothing goes on your calendar until you click Add.`
              : gt`The bot asks for access to ${{ server }}.`}
          </p>
        ) : null}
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
          >
            {calendar ? gt`Choose calendars` : gt`Open connections`}
          </Link>
        </CardFooter>
      ) : null}
    </>
  );
}
