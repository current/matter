import { formatPrice } from "@t3tools/client-runtime/matter/bot-cards";
import { useGT } from "gt-react";
import { CheckIcon, ShoppingBagIcon } from "lucide-react";

import { CardButton, CardFooter, type BotCardViewProps } from "./botCardParts";
import { hostOf, Rating, RemoteImage } from "./botResultParts";

/** Products the bot found, as inset rows. With `pickable`, the user's pick goes to the bot. */
export function ProductCard({ card, actions, busy, act }: BotCardViewProps<"product">) {
  const gt = useGT();
  const { items } = card.payload;
  const canPick = actions.includes("submit");
  const picked = card.result?.action === "submit" ? card.result.ids?.[0] : undefined;
  const waiting = busy !== null;
  return (
    <>
      <div data-mbc-body="">
        <ul data-mbc-rows="" aria-label={gt`Products`}>
          {items.map((item) => {
            const sale =
              item.price !== undefined && item.oldPrice !== undefined && item.oldPrice > item.price;
            const meta = [item.store ?? (item.url ? hostOf(item.url) : null)].filter(Boolean);
            return (
              <li
                key={item.id}
                data-mbc-row=""
                data-mbc-product=""
                data-selected={picked === item.id ? "" : undefined}
              >
                <RemoteImage
                  src={item.imageUrl}
                  ratio="1"
                  label={item.name}
                  fallback={<ShoppingBagIcon aria-hidden />}
                />
                <span data-mbc-row-text="">
                  <span data-mbc-row-title="" dir="auto">
                    {item.url ? (
                      <a
                        data-mbc-row-link=""
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {item.name}
                      </a>
                    ) : (
                      item.name
                    )}
                  </span>
                  {meta.length > 0 || item.rating !== undefined ? (
                    <span data-mbc-row-meta="">
                      {meta.length > 0 ? <span dir="auto">{meta.join(" · ")}</span> : null}
                      {item.rating !== undefined ? (
                        <Rating
                          value={item.rating}
                          {...(item.reviewCount !== undefined ? { count: item.reviewCount } : {})}
                        />
                      ) : null}
                    </span>
                  ) : null}
                  {item.note ? (
                    <span data-mbc-row-note="" dir="auto">
                      {item.note}
                    </span>
                  ) : null}
                </span>
                <span data-mbc-row-end="">
                  {item.price !== undefined ? (
                    <span data-mbc-price="" data-sale={sale ? "" : undefined}>
                      {formatPrice(item.price, item.currency)}
                      {sale && item.oldPrice !== undefined ? (
                        <s data-mbc-old-price="">
                          <span className="sr-only">{gt`was`} </span>
                          {formatPrice(item.oldPrice, item.currency)}
                        </s>
                      ) : null}
                    </span>
                  ) : null}
                  <span data-mbc-row-actions="">
                    {canPick ? (
                      <CardButton
                        disabled={waiting}
                        busy={busy === "submit"}
                        aria-label={gt`Pick ${{ name: item.name }}`}
                        onClick={() => void act({ action: "submit", ids: [item.id] })}
                      >
                        {gt({ context: "button that picks this product" })`Pick`}
                      </CardButton>
                    ) : picked === item.id ? (
                      <span data-mbc-picked="">
                        <CheckIcon aria-hidden />
                        {gt({ context: "the product the user picked" })`Picked`}
                      </span>
                    ) : null}
                  </span>
                </span>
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
              {gt({ context: "button that declines to pick any product" })`None of these`}
            </CardButton>
          }
        >
          {null}
        </CardFooter>
      ) : null}
    </>
  );
}
