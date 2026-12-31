/* oxlint-disable shadcn/no-unknown-classes -- `mk-chip` and `mk-pill` come from the Matter kit stylesheet (matter/kit.css), which loads outside Tailwind. */
import type { MatterBotPlacePayload } from "@t3tools/contracts/matterBotCards";
import {
  placeDirectionsUrl,
  priceLevelText,
  telUrl,
} from "@t3tools/client-runtime/matter/bot-cards";
import { useGT } from "gt-react";
import { MapPinIcon } from "lucide-react";
import { useState } from "react";

import { CardField, CardFooter, type BotCardViewProps } from "./botCardParts";
import { CardLinkButton, hostOf, Rating, RemoteImage } from "./botResultParts";

/** Category, price level and the bot's own price words: "Hotel · $$ · $189 a night". */
export const placeMeta = (place: MatterBotPlacePayload) =>
  [
    place.category,
    place.priceLevel ? priceLevelText(place.priceLevel) : null,
    place.priceText,
  ].filter(Boolean);

/** "Open" or "Closed" as a dotted pill, beside the bot's note ("Closes 9 PM"). */
export function OpenState({ place }: { readonly place: MatterBotPlacePayload }) {
  const gt = useGT();
  if (place.openNow === undefined && !place.openNote) return null;
  return (
    <>
      {place.openNow !== undefined ? (
        <span className="mk-pill" data-dot="" data-mbc-open={place.openNow ? "open" : "closed"}>
          {place.openNow
            ? gt({ context: "a business is open now" })`Open`
            : gt({ context: "a business is closed now" })`Closed`}
        </span>
      ) : null}
      {place.openNote ? <span dir="auto">{place.openNote}</span> : null}
    </>
  );
}

/** Everything about a place but its actions: summary, amenities, address, hours, contact. */
export function PlaceSections({ place: p }: { readonly place: MatterBotPlacePayload }) {
  const gt = useGT();
  const [allHours, setAllHours] = useState(false);
  const tel = p.phone ? telUrl(p.phone) : null;
  const meta = placeMeta(p);
  const hasSummary = meta.length > 0 || p.rating !== undefined || p.openNow !== undefined;
  return (
    <div data-mbc-fields="">
      {hasSummary || p.imageUrl ? (
        <div data-mbc-summary="">
          {p.imageUrl ? (
            <RemoteImage src={p.imageUrl} ratio="1" fallback={<MapPinIcon aria-hidden />} />
          ) : null}
          <span data-mbc-summary-text="">
            {meta.length > 0 || p.rating !== undefined ? (
              <span data-mbc-summary-line="">
                {p.rating !== undefined ? (
                  <Rating
                    value={p.rating}
                    {...(p.reviewCount !== undefined ? { count: p.reviewCount } : {})}
                  />
                ) : null}
                {meta.length > 0 ? <span dir="auto">{meta.join(" · ")}</span> : null}
              </span>
            ) : null}
            {p.openNow !== undefined || p.openNote ? (
              <span data-mbc-summary-line="">
                <OpenState place={p} />
              </span>
            ) : null}
          </span>
        </div>
      ) : null}
      {p.amenities && p.amenities.length > 0 ? (
        <span data-mbc-chips="" aria-label={gt`Amenities`}>
          {p.amenities.map((amenity) => (
            <span key={amenity} className="mk-chip" dir="auto">
              {amenity}
            </span>
          ))}
        </span>
      ) : null}
      {p.address ? (
        <CardField label={gt({ context: "a street address" })`Address`}>
          <span dir="auto">{p.address}</span>
        </CardField>
      ) : null}
      {p.hours && p.hours.length > 0 ? (
        <CardField label={gt({ context: "opening hours" })`Hours`}>
          <span data-mbc-hours="">
            {(allHours ? p.hours : p.hours.slice(0, 3)).map((row) => (
              <span key={`${row.days}-${row.hours}`} data-mbc-hours-row="">
                <span dir="auto">{row.days}</span>
                <span dir="auto">{row.hours}</span>
              </span>
            ))}
            {p.hours.length > 3 ? (
              <button
                type="button"
                data-mbc-more=""
                data-scroll-anchor-ignore
                aria-expanded={allHours}
                onClick={() => setAllHours((value) => !value)}
              >
                {allHours ? gt`Fewer hours` : gt`All hours`}
              </button>
            ) : null}
          </span>
        </CardField>
      ) : null}
      {p.phone ? (
        <CardField label={gt({ context: "a phone number" })`Phone`}>
          {tel ? (
            <a data-mbc-inline-link="" href={tel} dir="ltr">
              {p.phone}
            </a>
          ) : (
            <span dir="ltr">{p.phone}</span>
          )}
        </CardField>
      ) : null}
      {p.website ? (
        <CardField label={gt({ context: "a web site" })`Website`}>
          <a
            data-mbc-inline-link=""
            href={p.website}
            target="_blank"
            rel="noopener noreferrer"
            dir="ltr"
          >
            {hostOf(p.website)}
          </a>
        </CardField>
      ) : null}
    </div>
  );
}

/**
 * What the user does next: the menu, the place's own booking page (the bot never books), and
 * directions in Apple Maps. Phone and site are links in the fields, so they aren't repeated here.
 */
export function PlaceActions({
  place,
  primary = true,
}: {
  readonly place: MatterBotPlacePayload;
  /** False when another action (Pick) is the default. */
  readonly primary?: boolean;
}) {
  const gt = useGT();
  return (
    <>
      {place.menuUrl ? (
        <CardLinkButton href={place.menuUrl}>
          {gt({ context: "button that opens a restaurant's menu" })`Menu`}
        </CardLinkButton>
      ) : null}
      <CardLinkButton
        href={placeDirectionsUrl(place)}
        variant={primary && !place.bookingUrl ? "primary" : "secondary"}
      >
        {gt`Directions`}
      </CardLinkButton>
      {place.bookingUrl ? (
        <CardLinkButton href={place.bookingUrl} variant={primary ? "primary" : "secondary"}>
          {gt({
            context: "button that opens a place's page to reserve a table or book a stay",
          })`Book`}
        </CardLinkButton>
      ) : null}
    </>
  );
}

/** A business: rating, hours, how to reach it. Directions open Apple Maps; no tiles load here. */
export function PlaceCard({ card }: BotCardViewProps<"place">) {
  return (
    <>
      <div data-mbc-body="">
        <PlaceSections place={card.payload} />
      </div>
      <CardFooter>
        <PlaceActions place={card.payload} />
      </CardFooter>
    </>
  );
}
