import { sameClock } from "@t3tools/client-runtime/matter/bot-cards";
import { useGT } from "gt-react";
import { useState, type KeyboardEvent } from "react";

import {
  CardButton,
  CardFooter,
  OptionKey,
  optionIndexForKey,
  type BotCardViewProps,
} from "./botCardParts";

/** The pick that says none of the times work. */
const NONE = "\u0000none";

const viewerZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

function formatRange(start: Date, end: Date | null, timeZone?: string, zoneName = false) {
  const options: Intl.DateTimeFormatOptions = {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    ...(timeZone ? { timeZone } : {}),
    ...(zoneName ? { timeZoneName: "short" } : {}),
  };
  try {
    const format = new Intl.DateTimeFormat(undefined, options);
    return end ? format.formatRange(start, end) : format.format(start);
  } catch {
    return start.toISOString();
  }
}

/** Times to pick from, in the viewer's own zone; the event's zone is named when it differs. */
export function TimeSlotsCard({ card, actions, busy, act }: BotCardViewProps<"time_slots">) {
  const gt = useGT();
  const { payload } = card;
  const answered = card.result?.action === "submit" ? card.result : null;
  const [picked, setPicked] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const open = actions.includes("submit");
  const waiting = busy !== null;
  const disabled = !open || waiting;
  const shown = answered ? (answered.ids?.[0] ?? NONE) : picked;
  const shownNote = answered ? (answered.other ?? "") : note;
  const zone = viewerZone();
  const slots = payload.slots.map((slot) => {
    const start = new Date(slot.start);
    const end = slot.end ? new Date(slot.end) : null;
    const elsewhere = !sameClock(start, zone, payload.timeZone);
    return {
      ...slot,
      when: formatRange(start, end),
      there: elsewhere ? formatRange(start, end, payload.timeZone, true) : null,
    };
  });
  const anyElsewhere = slots.some((slot) => slot.there);

  const submit = () => {
    if (disabled || picked === null) return;
    void act(
      picked === NONE
        ? { action: "submit", ids: [], ...(note.trim() ? { other: note.trim() } : {}) }
        : { action: "submit", ids: [picked] },
    );
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.target instanceof HTMLInputElement || event.metaKey || event.ctrlKey || event.altKey)
      return;
    const index = optionIndexForKey(event.key, slots.length + 1);
    if (index !== null && !disabled) {
      event.preventDefault();
      setPicked(index === slots.length ? NONE : slots[index]!.id);
    } else if (event.key === "Enter" && picked !== null) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <>
      <div data-mbc-body="" onKeyDown={onKeyDown}>
        {payload.question ? (
          <p data-mbc-question="" dir="auto" data-thread-find-text="true">
            {payload.question}
          </p>
        ) : null}
        {payload.location || anyElsewhere ? (
          <p data-mbc-meta="" dir="auto">
            {[payload.location, anyElsewhere ? gt`Times in your time zone` : null]
              .filter(Boolean)
              .join(" · ")}
          </p>
        ) : null}
        <div
          data-matter-qp-options=""
          role="radiogroup"
          aria-label={payload.question ?? gt`Pick a time`}
        >
          {slots.map((slot, index) => {
            const selected = shown === slot.id;
            return (
              <button
                key={slot.id}
                type="button"
                role="radio"
                data-matter-qp-option=""
                data-selected={selected ? "" : undefined}
                aria-checked={selected}
                disabled={disabled}
                onClick={() => setPicked((id) => (id === slot.id ? null : slot.id))}
              >
                <OptionKey index={index} />
                <span data-matter-qp-option-text="">
                  <span>{slot.when}</span>
                  {slot.note || slot.there ? (
                    <span data-matter-qp-option-description="" dir="auto">
                      {[slot.there, slot.note].filter(Boolean).join(" · ")}
                    </span>
                  ) : null}
                </span>
              </button>
            );
          })}
          {open || shown === NONE ? (
            <label
              data-matter-qp-option=""
              data-matter-qp-custom=""
              data-selected={shown === NONE ? "" : undefined}
              data-disabled={disabled ? "" : undefined}
            >
              <OptionKey index={slots.length} />
              <input
                type="text"
                value={shownNote}
                disabled={disabled}
                placeholder={
                  shown === NONE && !shownNote && answered
                    ? gt`None of these`
                    : gt`None of these work… (optional note)`
                }
                aria-label={gt`None of these work. Add a note`}
                dir="auto"
                autoComplete="off"
                onFocus={() => setPicked(NONE)}
                onChange={(event) => {
                  setNote(event.target.value);
                  setPicked(NONE);
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                  event.preventDefault();
                  submit();
                }}
              />
            </label>
          ) : null}
        </div>
      </div>
      {open ? (
        <CardFooter
          leading={
            actions.includes("dismiss") ? (
              <CardButton
                variant="quiet"
                disabled={waiting}
                busy={busy === "dismiss"}
                onClick={() => void act({ action: "dismiss" })}
              >
                {gt({ context: "button that dismisses the bot's question" })`Skip`}
              </CardButton>
            ) : null
          }
        >
          <CardButton
            variant="primary"
            disabled={waiting || picked === null}
            busy={busy === "submit"}
            onClick={submit}
          >
            {gt({ context: "button that sends the picked time to the bot" })`Submit`}
            <span data-mbc-enter="" aria-hidden>
              ↵
            </span>
          </CardButton>
        </CardFooter>
      ) : null}
    </>
  );
}
