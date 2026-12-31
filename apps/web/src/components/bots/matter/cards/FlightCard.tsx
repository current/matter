/* oxlint-disable shadcn/no-unknown-classes -- `mk-pill` comes from the Matter kit stylesheet (matter/kit.css), which loads outside Tailwind. */
import type {
  MatterBotFlightEnd,
  MatterBotFlightLeg,
  MatterBotFlightStatus,
} from "@t3tools/contracts/matterBotCards";
import { cardFileName, flightStatusTone } from "@t3tools/client-runtime/matter/bot-cards";
import { useGT } from "gt-react";
import { PlaneIcon } from "lucide-react";

import { CardButton, CardFooter, type BotCardViewProps } from "./botCardParts";
import { CopyButton, downloadText } from "./botResultParts";

type Gt = ReturnType<typeof useGT>;

function statusLabel(status: MatterBotFlightStatus, gt: Gt): string {
  switch (status) {
    case "scheduled":
      return gt({ context: "a flight's status" })`Scheduled`;
    case "on_time":
      return gt({ context: "a flight's status" })`On time`;
    case "delayed":
      return gt({ context: "a flight's status" })`Delayed`;
    case "boarding":
      return gt({ context: "a flight's status" })`Boarding`;
    case "departed":
      return gt({ context: "a flight's status" })`Departed`;
    case "landed":
      return gt({ context: "a flight's status" })`Landed`;
    case "cancelled":
      return gt({ context: "a flight's status" })`Cancelled`;
    case "diverted":
      return gt({ context: "a flight's status" })`Diverted`;
  }
}

/** A time at its airport's own clock, with the zone's short name. */
function airportTime(iso: string, timeZone: string | undefined, part: "time" | "day"): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const options: Intl.DateTimeFormatOptions =
    part === "time"
      ? { hour: "numeric", minute: "2-digit" }
      : { weekday: "short", month: "short", day: "numeric", timeZoneName: "short" };
  try {
    return new Intl.DateTimeFormat(undefined, {
      ...options,
      ...(timeZone ? { timeZone } : {}),
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat(undefined, options).format(date);
  }
}

function duration(from: string, to: string): string | null {
  const minutes = Math.round((Date.parse(to) - Date.parse(from)) / 60_000);
  if (!Number.isFinite(minutes) || minutes <= 0) return null;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}h ${m.toString().padStart(2, "0")}m` : `${m}m`;
}

function End({
  end,
  align,
}: {
  readonly end: MatterBotFlightEnd;
  readonly align: "start" | "end";
}) {
  const gt = useGT();
  const changed = end.estimated !== undefined && end.estimated !== end.time;
  const place = [
    end.terminal
      ? gt({ context: "airport terminal" })`Terminal ${{ terminal: end.terminal }}`
      : null,
    end.gate ? gt({ context: "airport gate" })`Gate ${{ gate: end.gate }}` : null,
  ].filter(Boolean);
  return (
    <span data-mbc-flight-end="" data-align={align}>
      <span data-mbc-flight-code="">{end.airport}</span>
      <span data-mbc-flight-time="">
        {changed && end.estimated ? (
          <>
            <span data-mbc-flight-new="">{airportTime(end.estimated, end.timeZone, "time")}</span>
            <s data-mbc-flight-old="">
              <span className="sr-only">{gt`scheduled`} </span>
              {airportTime(end.time, end.timeZone, "time")}
            </s>
          </>
        ) : (
          airportTime(end.time, end.timeZone, "time")
        )}
      </span>
      <span data-mbc-subtle="" dir="auto">
        {end.city ?? airportTime(end.time, end.timeZone, "day")}
      </span>
      {end.city ? (
        <span data-mbc-subtle="">{airportTime(end.time, end.timeZone, "day")}</span>
      ) : null}
      {place.length > 0 ? <span data-mbc-subtle="">{place.join(" · ")}</span> : null}
    </span>
  );
}

function Leg({ leg }: { readonly leg: MatterBotFlightLeg }) {
  const gt = useGT();
  const tone = flightStatusTone(leg.status);
  const length = duration(leg.from.estimated ?? leg.from.time, leg.to.estimated ?? leg.to.time);
  return (
    <li data-mbc-flight-leg="">
      <span data-mbc-flight-head="">
        <span data-mbc-flight-number="" dir="auto">
          {[leg.airline, leg.flightNumber].filter(Boolean).join(" ")}
          {leg.seat ? (
            <span data-mbc-subtle="">{` · ${gt({ context: "an airline seat" })`Seat ${{ seat: leg.seat }}`}`}</span>
          ) : null}
        </span>
        {leg.status && tone ? (
          <span className="mk-pill" data-dot="" data-mbc-tone={tone}>
            {statusLabel(leg.status, gt)}
          </span>
        ) : null}
      </span>
      <span data-mbc-flight-route="" data-cancelled={leg.status === "cancelled" ? "" : undefined}>
        <End end={leg.from} align="start" />
        <span data-mbc-flight-line="" aria-hidden>
          <span />
          <PlaneIcon />
          <span />
          {length ? <span data-mbc-flight-duration="">{length}</span> : null}
        </span>
        <End end={leg.to} align="end" />
      </span>
    </li>
  );
}

const icsTime = (iso: string) =>
  new Date(iso)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
const icsText = (value: string) =>
  value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");

function flightIcs(id: string, legs: readonly MatterBotFlightLeg[], confirmation?: string) {
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Matter//Bot card//EN",
    ...legs.flatMap((leg, index) => [
      "BEGIN:VEVENT",
      `UID:${id}-${index}@matter`,
      `DTSTAMP:${icsTime(new Date().toISOString())}`,
      `DTSTART:${icsTime(leg.from.estimated ?? leg.from.time)}`,
      `DTEND:${icsTime(leg.to.estimated ?? leg.to.time)}`,
      `SUMMARY:${icsText(`${[leg.airline, leg.flightNumber].filter(Boolean).join(" ")} ${leg.from.airport} → ${leg.to.airport}`)}`,
      `LOCATION:${icsText([leg.from.airport, leg.from.terminal ? `T${leg.from.terminal}` : null, leg.from.gate ? `Gate ${leg.from.gate}` : null].filter(Boolean).join(" "))}`,
      ...(confirmation ? [`DESCRIPTION:${icsText(`Confirmation ${confirmation}`)}`] : []),
      "END:VEVENT",
    ]),
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}

/** One or several legs: times at each airport's own clock, status, gate, and the booking code. */
export function FlightCard({ card }: BotCardViewProps<"flight">) {
  const gt = useGT();
  const { legs, confirmation } = card.payload;
  const timed = legs.every(
    (leg) => !Number.isNaN(Date.parse(leg.from.time)) && !Number.isNaN(Date.parse(leg.to.time)),
  );
  return (
    <>
      <div data-mbc-body="">
        <ol data-mbc-flight-legs="">
          {legs.map((leg, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- legs have no id; a revision replaces the list
            <Leg key={index} leg={leg} />
          ))}
        </ol>
      </div>
      {confirmation || timed ? (
        <CardFooter
          leading={
            confirmation ? (
              <span data-mbc-copy-row="">
                <span data-mbc-field-label="">{gt({
                  context: "a booking confirmation code",
                })`Confirmation`}</span>
                <span data-mbc-mono="" dir="ltr">
                  {confirmation}
                </span>
                <CopyButton value={confirmation} label={gt`Copy confirmation code`} />
              </span>
            ) : null
          }
        >
          {timed ? (
            <CardButton
              onClick={() =>
                downloadText(
                  cardFileName(
                    card.title ?? legs.map((leg) => leg.flightNumber).join("-"),
                    "flight",
                    "ics",
                  ),
                  flightIcs(card.id, legs, confirmation),
                  "text/calendar;charset=utf-8",
                )
              }
            >
              {gt`Add to calendar`}
            </CardButton>
          ) : null}
        </CardFooter>
      ) : null}
    </>
  );
}
