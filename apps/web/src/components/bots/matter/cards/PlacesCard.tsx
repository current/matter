import type { MatterBotPlace } from "@t3tools/contracts/matterBotCards";
import { useGT } from "gt-react";
import { MapPinIcon, CheckIcon } from "lucide-react";
import { useState } from "react";

import { CardButton, CardFooter, type BotCardViewProps } from "./botCardParts";
import { CardDetail, Rating, RemoteImage } from "./botResultParts";
import { OpenState, PlaceActions, placeMeta, PlaceSections } from "./PlaceCard";

function PickedMark() {
  const gt = useGT();
  return (
    <span data-mbc-picked="">
      <CheckIcon aria-hidden />
      <span data-mbc-picked-label="">{gt({ context: "the place the user picked" })`Picked`}</span>
    </span>
  );
}

/**
 * Several places (restaurants, hotels, shops) as inset rows; each opens in full with its hours,
 * amenities and booking link. With `pickable`, the user's pick goes to the bot.
 */
export function PlacesCard({ card, actions, busy, act }: BotCardViewProps<"places">) {
  const gt = useGT();
  const { items } = card.payload;
  const canPick = actions.includes("submit");
  const picked = card.result?.action === "submit" ? card.result.ids?.[0] : undefined;
  const waiting = busy !== null;
  const [openId, setOpenId] = useState<string | null>(null);
  const opened = items.find((item) => item.id === openId);
  const pick = (id: string) => {
    setOpenId(null);
    void act({ action: "submit", ids: [id] });
  };
  const pickButton = (place: MatterBotPlace, variant: "primary" | "secondary") =>
    canPick ? (
      <CardButton
        variant={variant}
        disabled={waiting}
        busy={busy === "submit"}
        aria-label={gt`Pick ${{ name: place.name }}`}
        onClick={() => pick(place.id)}
      >
        {gt({ context: "button that picks this place" })`Pick`}
      </CardButton>
    ) : picked === place.id ? (
      <PickedMark />
    ) : null;

  return (
    <>
      <div data-mbc-body="">
        <ul data-mbc-rows="" aria-label={gt`Places`}>
          {items.map((place) => {
            const meta = placeMeta(place);
            return (
              <li
                key={place.id}
                data-mbc-row=""
                data-selected={picked === place.id ? "" : undefined}
              >
                <RemoteImage
                  src={place.imageUrl}
                  ratio="1"
                  label={place.name}
                  fallback={<MapPinIcon aria-hidden />}
                />
                <span data-mbc-row-text="">
                  <button
                    type="button"
                    data-mbc-row-open=""
                    data-mbc-row-title=""
                    aria-haspopup="dialog"
                    dir="auto"
                    onClick={() => setOpenId(place.id)}
                  >
                    {place.name}
                  </button>
                  {meta.length > 0 || place.rating !== undefined ? (
                    <span data-mbc-row-meta="">
                      {place.rating !== undefined ? (
                        <Rating
                          value={place.rating}
                          {...(place.reviewCount !== undefined ? { count: place.reviewCount } : {})}
                        />
                      ) : null}
                      {meta.length > 0 ? <span dir="auto">{meta.join(" · ")}</span> : null}
                    </span>
                  ) : null}
                  {place.openNow !== undefined || place.openNote ? (
                    <span data-mbc-row-meta="">
                      <OpenState place={place} />
                    </span>
                  ) : null}
                  {place.address ? (
                    <span dir="auto" className="text-sm wrap-anywhere">
                      {place.address}
                    </span>
                  ) : null}
                  {place.hours?.map((row) => (
                    <span
                      key={row.days + row.hours}
                      className="text-sm text-muted-foreground"
                      dir="auto"
                    >
                      {row.days} · {row.hours}
                    </span>
                  ))}
                  <span data-mbc-row-actions="" className="mt-1 flex flex-wrap gap-2">
                    <PlaceActions place={place} primary={false} />
                    {place.website ? (
                      <a
                        href={place.website}
                        data-mbc-button="secondary"
                        target="_blank"
                        rel="noopener noreferrer"
                      >{gt({ context: "a web site" })`Website`}</a>
                    ) : null}
                  </span>
                </span>
                {canPick || picked === place.id ? (
                  <span data-mbc-row-end="">
                    <span data-mbc-row-actions="">{pickButton(place, "secondary")}</span>
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      </div>
      {canPick && actions.includes("dismiss") ? (
        <CardFooter
          leading={
            <CardButton
              variant="quiet"
              disabled={waiting}
              busy={busy === "dismiss"}
              onClick={() => void act({ action: "dismiss" })}
            >
              {gt({ context: "button that declines to pick any place" })`None of these`}
            </CardButton>
          }
        >
          {null}
        </CardFooter>
      ) : null}
      {opened ? (
        <CardDetail
          open
          onOpenChange={(open) => {
            if (!open) setOpenId(null);
          }}
          title={opened.name}
          footer={
            <>
              <PlaceActions place={opened} primary={!canPick} />
              {pickButton(opened, "primary")}
            </>
          }
        >
          <PlaceSections place={opened} />
        </CardDetail>
      ) : null}
    </>
  );
}
