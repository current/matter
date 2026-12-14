/* oxlint-disable shadcn/no-unknown-classes -- `mk-pill` comes from the Matter kit stylesheet (matter/kit.css), which loads outside Tailwind. */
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

/** A business: rating, hours, how to reach it. Directions open Apple Maps; no tiles load here. */
export function PlaceCard({ card }: BotCardViewProps<"place">) {
  const gt = useGT();
  const p = card.payload;
  const [allHours, setAllHours] = useState(false);
  const tel = p.phone ? telUrl(p.phone) : null;
  const meta = [p.category, p.priceLevel ? priceLevelText(p.priceLevel) : null].filter(Boolean);
  const hasSummary = meta.length > 0 || p.rating !== undefined || p.openNow !== undefined;
  return (
    <>
      <div data-mbc-body="">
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
                  {p.openNow !== undefined ? (
                    <span
                      className="mk-pill"
                      data-dot=""
                      data-mbc-open={p.openNow ? "open" : "closed"}
                    >
                      {p.openNow
                        ? gt({ context: "a business is open now" })`Open`
                        : gt({ context: "a business is closed now" })`Closed`}
                    </span>
                  ) : null}
                  {p.openNote ? <span dir="auto">{p.openNote}</span> : null}
                </span>
              ) : null}
            </span>
          </div>
        ) : null}
        <div data-mbc-fields="">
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
      </div>
      <CardFooter>
        {p.website ? (
          <CardLinkButton href={p.website}>
            {gt({ context: "button that opens a business's web site" })`Website`}
          </CardLinkButton>
        ) : null}
        {tel ? (
          <CardLinkButton href={tel}>
            {gt({ context: "button that phones a business" })`Call`}
          </CardLinkButton>
        ) : null}
        <CardLinkButton href={placeDirectionsUrl(p)} variant="primary">
          {gt`Directions`}
        </CardLinkButton>
      </CardFooter>
    </>
  );
}
