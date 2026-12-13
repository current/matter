import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";

import { CardButton, CardFooter, type BotCardViewProps } from "./botCardParts";

/** The bot needs one of the user's MCP servers; access is granted on its Settings. */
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
  return (
    <>
      <div data-mbc-body="">
        <div data-mbc-text="" dir="auto">
          {reason}
        </div>
        <p data-mbc-meta="">{gt`The bot asks for access to ${{ server }}.`}</p>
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
          >
            {gt`Open connections`}
          </Link>
        </CardFooter>
      ) : null}
    </>
  );
}
