/* oxlint-disable shadcn/no-unknown-classes -- `mk-chip` and `mk-pill` come from the Matter kit stylesheet (matter/kit.css), which loads outside Tailwind. */
import type { MatterBotEventPayload } from "@t3tools/contracts/matterBotCards";
import { useGT } from "gt-react";
import { useState } from "react";

import { Input } from "../../../ui/input";
import { CardButton, CardField, CardFooter, type BotCardViewProps } from "./botCardParts";

/** "Tue, Dec 15, 2:00 – 3:00 PM" in the event's own zone; the raw values when they don't parse. */
function formatEventWhen(payload: MatterBotEventPayload): string {
  const start = new Date(payload.start);
  const end = new Date(payload.end);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()))
    return `${payload.start} – ${payload.end}`;
  try {
    const format = new Intl.DateTimeFormat(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone: payload.timeZone,
    });
    return format.formatRange(start, end);
  } catch {
    return `${payload.start} – ${payload.end}`;
  }
}

function icsText(value: string) {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\n/g, "\\n");
}

const icsTime = (iso: string) =>
  new Date(iso)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");

/** The event as an .ics file the user's calendar app opens. */
function eventIcs(id: string, title: string, payload: MatterBotEventPayload) {
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Matter//Bot card//EN",
    "BEGIN:VEVENT",
    `UID:${id}@matter`,
    `DTSTAMP:${icsTime(new Date().toISOString())}`,
    `DTSTART:${icsTime(payload.start)}`,
    `DTEND:${icsTime(payload.end)}`,
    `SUMMARY:${icsText(title)}`,
    ...(payload.location ? [`LOCATION:${icsText(payload.location)}`] : []),
    ...(payload.description ? [`DESCRIPTION:${icsText(payload.description)}`] : []),
    ...payload.attendees.map((address) => `ATTENDEE:mailto:${address}`),
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}

function downloadIcs(name: string, body: string) {
  const url = URL.createObjectURL(new Blob([body], { type: "text/calendar;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${name.replace(/[^\w.-]+/g, "-").slice(0, 60) || "event"}.ics`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

/**
 * A proposed meeting: add it to the calendar it names (guests get its invitation), or as an .ics
 * file when it names none; or suggest another time.
 */
const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

export function EventCard({ card, actions, busy, act }: BotCardViewProps<"event">) {
  const gt = useGT();
  const { payload } = card;
  const [suggesting, setSuggesting] = useState<string | null>(null);
  const waiting = busy !== null;
  const title = card.title ?? gt({ context: "a calendar event" })`Event`;
  // A description that only restates the title adds nothing under it; the .ics copy keeps it.
  const description =
    payload.description && wordsOf(payload.description) !== wordsOf(card.title ?? "")
      ? payload.description
      : null;

  return (
    <>
      <div data-mbc-body="">
        <CardField label={gt({ context: "when an event takes place" })`When`}>
          <span>{formatEventWhen(payload)}</span>
        </CardField>
        {payload.location ? (
          <CardField label={gt({ context: "where an event takes place" })`Where`}>
            <span dir="auto">{payload.location}</span>
          </CardField>
        ) : null}
        {payload.attendees.length > 0 ? (
          <CardField label={gt`Guests`}>
            <span data-mbc-chips="">
              {payload.attendees.map((address) => (
                <span key={address} className="mk-chip" dir="ltr">
                  {address}
                </span>
              ))}
            </span>
          </CardField>
        ) : null}
        {description ? (
          <div data-mbc-text="" dir="auto" data-thread-find-text="true">
            {description}
          </div>
        ) : null}
        {payload.calendar ? (
          <CardField label={gt({ context: "the calendar an event goes on" })`Calendar`}>
            <span dir="ltr">{payload.calendar.label}</span>
          </CardField>
        ) : null}
        {card.result?.action === "suggest_time" && card.result.note ? (
          <CardField label={gt`You suggested`}>
            <span dir="auto">{card.result.note}</span>
          </CardField>
        ) : null}
        {suggesting !== null ? (
          <label data-mbc-input-row="" data-stacked="">
            <span data-mbc-field-label="">{gt`What time works for you?`}</span>
            <Input
              nativeInput
              size="sm"
              value={suggesting}
              autoFocus
              dir="auto"
              onChange={(event) => setSuggesting(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") setSuggesting(null);
              }}
            />
          </label>
        ) : null}
      </div>
      {card.state === "done" && card.result?.action === "add" && card.result.url ? (
        <CardFooter>
          <a data-mbc-button="secondary" href={card.result.url} target="_blank" rel="noreferrer">
            {gt`Open in calendar`}
          </a>
        </CardFooter>
      ) : null}
      {actions.length > 0 ? (
        suggesting !== null ? (
          <CardFooter>
            <CardButton disabled={waiting} onClick={() => setSuggesting(null)}>
              {gt({ context: "button that stops suggesting another time" })`Cancel`}
            </CardButton>
            <CardButton
              variant="primary"
              disabled={waiting || suggesting.trim().length === 0}
              busy={busy === "suggest_time"}
              onClick={() => void act({ action: "suggest_time", note: suggesting.trim() })}
            >
              {gt({ context: "button that sends a suggested time" })`Suggest`}
            </CardButton>
          </CardFooter>
        ) : (
          <CardFooter
            leading={
              actions.includes("dismiss") ? (
                <CardButton
                  variant="quiet"
                  disabled={waiting}
                  busy={busy === "dismiss"}
                  onClick={() => void act({ action: "dismiss" })}
                >
                  {gt({ context: "button that dismisses a card" })`Dismiss`}
                </CardButton>
              ) : null
            }
          >
            {actions.includes("suggest_time") ? (
              <CardButton disabled={waiting} onClick={() => setSuggesting("")}>
                {gt`Suggest another time`}
              </CardButton>
            ) : null}
            {actions.includes("add") ? (
              <CardButton
                variant="primary"
                disabled={waiting}
                busy={busy === "add"}
                onClick={() => {
                  // Bound to a calendar, the host creates it; otherwise the user's app opens a file.
                  if (!payload.calendar) downloadIcs(title, eventIcs(card.id, title, payload));
                  void act({ action: "add" });
                }}
              >
                {payload.calendar && payload.attendees.length > 0
                  ? gt`Add and invite`
                  : gt`Add to calendar`}
              </CardButton>
            ) : null}
          </CardFooter>
        )
      ) : null}
    </>
  );
}
