import { use } from "react";

import ChatMarkdown from "../../../ChatMarkdown";
import { TimelineRowCtx, type TimelineRowSharedState } from "../../../chat/timelineRowContext";
import { CardButton, CardField, CardFooter, type BotCardViewProps } from "./botCardParts";

/** Asks the user to approve one thing the bot is about to do. */
export function ConfirmCard({ card, actions, busy, act }: BotCardViewProps<"confirm">) {
  // Outside a timeline (the bots' inbox) there is no row context.
  const ctx = use(TimelineRowCtx) as TimelineRowSharedState | null;
  const { payload } = card;
  const waiting = busy !== null;
  return (
    <>
      <div data-mbc-body="">
        <div data-mbc-markdown="">
          <ChatMarkdown
            text={payload.body}
            cwd={undefined}
            threadRef={ctx?.threadRef ?? undefined}
          />
        </div>
        {payload.preview && payload.preview.length > 0 ? (
          <div data-mbc-group="">
            {payload.preview.map((row) => (
              <CardField key={`${row.label}\u0000${row.value}`} label={row.label}>
                <span dir="auto">{row.value}</span>
              </CardField>
            ))}
          </div>
        ) : null}
      </div>
      {actions.length > 0 ? (
        <CardFooter>
          {actions.includes("cancel") ? (
            <CardButton
              disabled={waiting}
              busy={busy === "cancel"}
              onClick={() => void act({ action: "cancel" })}
            >
              {payload.cancelLabel}
            </CardButton>
          ) : null}
          {actions.includes("confirm") ? (
            <CardButton
              variant={payload.tone === "danger" ? "danger" : "primary"}
              disabled={waiting}
              busy={busy === "confirm"}
              onClick={() => void act({ action: "confirm" })}
            >
              {payload.confirmLabel}
            </CardButton>
          ) : null}
        </CardFooter>
      ) : null}
    </>
  );
}
