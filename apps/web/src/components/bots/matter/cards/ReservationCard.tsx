// @effect-diagnostics globalDate:off - Card times are formatted for the viewer's clock.
/* oxlint-disable shadcn/no-unknown-classes -- `mk-pill` comes from the Matter kit stylesheet (matter/kit.css), which loads outside Tailwind. */
import type { MatterBotReservationPayload } from "@t3tools/contracts";
import {
  cardFileName,
  parseCardDate,
  placeDirectionsUrl,
  reservationIcs,
  sameClock,
  telUrl,
} from "@t3tools/client-runtime/matter/bot-cards";
import { useGT } from "gt-react";
import { TicketIcon } from "lucide-react";

import { CardButton, CardField, CardFooter, type BotCardViewProps } from "./botCardParts";
import { CardLinkButton, CopyButton, downloadText, RemoteImage } from "./botResultParts";

const viewerZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** A booking's dates or times: days as days, instants in a zone (the viewer's unless given). */
function whenText(
  payload: Pick<MatterBotReservationPayload, "start" | "end">,
  timeZone?: string,
  zoneName = false,
): string | null {
  const start = parseCardDate(payload.start);
  if (!start) return null;
  const end = payload.end ? parseCardDate(payload.end) : null;
  const sameKind = end !== null && end.dateOnly === start.dateOnly;
  const options: Intl.DateTimeFormatOptions = start.dateOnly
    ? { weekday: "short", month: "short", day: "numeric" }
    : {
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
    return sameKind && end ? format.formatRange(start.date, end.date) : format.format(start.date);
  } catch {
    return payload.start;
  }
}

/**
 * A booking the user already has: a table, a stay, a rental car, tickets. When it is in the
 * viewer's zone (and the venue's when that differs), the code to copy, and the way there.
 */
export function ReservationCard({ card }: BotCardViewProps<"reservation">) {
  const gt = useGT();
  const r = card.payload;
  const start = parseCardDate(r.start);
  const zone = viewerZone();
  const there =
    start && !start.dateOnly && r.timeZone && !sameClock(start.date, zone, r.timeZone)
      ? whenText(r, r.timeZone, true)
      : null;
  const when = whenText(r);
  const tel = r.phone ? telUrl(r.phone) : null;
  const cancelled = r.status === "cancelled";
  const status =
    r.status === "confirmed"
      ? { tone: "success", label: gt({ context: "a booking is confirmed" })`Confirmed` }
      : r.status === "pending"
        ? { tone: "warning", label: gt({ context: "a booking awaits confirmation" })`Pending` }
        : r.status === "waitlisted"
          ? { tone: "warning", label: gt({ context: "a booking is on a waitlist" })`Waitlisted` }
          : r.status === "cancelled"
            ? { tone: "danger", label: gt({ context: "a booking was cancelled" })`Cancelled` }
            : null;
  const directions = r.address || r.coordinates;
  return (
    <>
      <div data-mbc-body="">
        <div data-mbc-fields="">
          <div data-mbc-summary="">
            {r.imageUrl ? (
              <RemoteImage
                src={r.imageUrl}
                ratio="1"
                label={r.name}
                fallback={<TicketIcon aria-hidden />}
              />
            ) : null}
            <span data-mbc-summary-text="">
              {when ? (
                <span data-mbc-reservation-when="" data-cancelled={cancelled ? "" : undefined}>
                  {when}
                </span>
              ) : null}
              {there ? (
                <span data-mbc-subtle="">{gt({
                  context: "the time at the venue",
                })`${{ time: there }} there`}</span>
              ) : null}
              {status ? (
                <span data-mbc-summary-line="">
                  <span className="mk-pill" data-dot="" data-mbc-tone={status.tone}>
                    {status.label}
                  </span>
                </span>
              ) : null}
            </span>
          </div>
          {r.confirmation ? (
            <CardField label={gt({ context: "a booking confirmation code" })`Confirmation`}>
              <span data-mbc-copy-row="">
                <span data-mbc-mono="" dir="ltr">
                  {r.confirmation}
                </span>
                <CopyButton value={r.confirmation} label={gt`Copy confirmation code`} />
              </span>
            </CardField>
          ) : null}
          {r.partySize ? (
            <CardField label={gt({ context: "how many people a booking is for" })`Guests`}>
              {r.partySize.toLocaleString()}
            </CardField>
          ) : null}
          {(r.details ?? []).map((row) => (
            <CardField key={`${row.label}-${row.value}`} label={row.label}>
              <span dir="auto">{row.value}</span>
            </CardField>
          ))}
          {r.address ? (
            <CardField label={gt({ context: "a street address" })`Address`}>
              <span dir="auto">{r.address}</span>
            </CardField>
          ) : null}
          {r.phone ? (
            <CardField label={gt({ context: "a phone number" })`Phone`}>
              {tel ? (
                <a data-mbc-inline-link="" href={tel} dir="ltr">
                  {r.phone}
                </a>
              ) : (
                <span dir="ltr">{r.phone}</span>
              )}
            </CardField>
          ) : null}
          {r.notes ? (
            <CardField label={gt({ context: "noun, remarks about a booking" })`Notes`}>
              <span dir="auto">{r.notes}</span>
            </CardField>
          ) : null}
        </div>
      </div>
      {(!cancelled && start) || directions || r.url ? (
        <CardFooter>
          {!cancelled && start ? (
            <CardButton
              onClick={() =>
                downloadText(
                  cardFileName(r.name, "reservation", "ics"),
                  reservationIcs(card.id, r),
                  "text/calendar;charset=utf-8",
                )
              }
            >
              {gt`Add to calendar`}
            </CardButton>
          ) : null}
          {directions && !cancelled ? (
            <CardLinkButton href={placeDirectionsUrl(r)}>{gt`Directions`}</CardLinkButton>
          ) : null}
          {r.url ? (
            <CardLinkButton href={r.url} variant="primary">
              {gt({
                context: "button that opens the booking on the site it was made",
              })`View booking`}
            </CardLinkButton>
          ) : null}
        </CardFooter>
      ) : null}
    </>
  );
}
