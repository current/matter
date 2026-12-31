import type { MatterBotChecklistItemState } from "@t3tools/contracts/matterBotCards";
import { useGT } from "gt-react";

import type { BotCardViewProps } from "./botCardParts";

/** The plan card's to-do mark, with states for work in progress and failures. */
function StepMark({ state }: { readonly state: MatterBotChecklistItemState }) {
  return (
    <span data-matter-plan-step-mark="" aria-hidden>
      {state === "done" ? (
        <svg viewBox="0 0 16 16">
          <circle cx="8" cy="8" r="7" />
          <path d="M5 8.2 7.1 10.3 11 6" />
        </svg>
      ) : state === "failed" ? (
        <svg viewBox="0 0 16 16">
          <circle cx="8" cy="8" r="7" />
          <path d="M5.8 5.8 10.2 10.2M10.2 5.8 5.8 10.2" />
        </svg>
      ) : (
        <svg viewBox="0 0 16 16">
          <circle cx="8" cy="8" r="6.5" />
        </svg>
      )}
    </span>
  );
}

/** Steps the bot is working through, live as it updates the card. */
export function ChecklistCard({ card }: BotCardViewProps<"checklist">) {
  const gt = useGT();
  const { items } = card.payload;
  const done = items.filter((item) => item.state === "done" || item.state === "skipped").length;
  const stateLabel = (state: MatterBotChecklistItemState) => {
    switch (state) {
      case "pending":
        return gt({ context: "a checklist step's state" })`To do`;
      case "active":
        return gt({ context: "a checklist step's state" })`In progress`;
      case "done":
        return gt({ context: "a checklist step's state" })`Done`;
      case "skipped":
        return gt({ context: "a checklist step's state" })`Skipped`;
      case "failed":
        return gt({ context: "a checklist step's state" })`Failed`;
    }
  };
  return (
    <div data-mbc-body="">
      <div data-mbc-checklist-head="">
        <span data-matter-plan-count="">{gt`${{ done }} of ${{ total: items.length }} done`}</span>
      </div>
      <ul data-matter-plan-steps="">
        {items.map((item) => (
          <li
            key={item.id}
            data-matter-plan-step=""
            data-mbc-step={item.state}
            data-done={item.state === "done" ? "" : undefined}
          >
            <StepMark state={item.state} />
            <span data-mbc-step-text="">
              <span data-matter-plan-step-text="" dir="auto">
                {item.label}
                <span className="sr-only">{`, ${stateLabel(item.state)}`}</span>
              </span>
              {item.detail ? (
                <span data-mbc-step-detail="" dir="auto">
                  {item.detail}
                </span>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
