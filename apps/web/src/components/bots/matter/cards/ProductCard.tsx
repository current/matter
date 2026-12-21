import type { MatterBotProduct } from "@t3tools/contracts";
import { formatPrice } from "@t3tools/client-runtime/matter/bot-cards";
import { faviconUrlForOrigin } from "@t3tools/shared/favicon";
import { useGT } from "gt-react";
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon, ShoppingBagIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { observeResize } from "../../../../lib/observeResize";
import { CardButton, CardField, CardFooter, type BotCardViewProps } from "./botCardParts";
import {
  CardDetail,
  CardLinkButton,
  Gallery,
  hostOf,
  Rating,
  RemoteImage,
  uniqueImages,
} from "./botResultParts";

const storeOf = (item: Pick<MatterBotProduct, "store" | "url">) =>
  item.store ?? (item.url ? hostOf(item.url) : undefined);

function Price({ item }: { readonly item: MatterBotProduct }) {
  const gt = useGT();
  if (item.price === undefined) return null;
  const sale = item.oldPrice !== undefined && item.oldPrice > item.price;
  return (
    <span data-mbc-price="" data-sale={sale ? "" : undefined}>
      {formatPrice(item.price, item.currency)}
      {sale && item.oldPrice !== undefined ? (
        <s data-mbc-old-price="">
          <span className="sr-only">{gt`was`} </span>
          {formatPrice(item.oldPrice, item.currency)}
        </s>
      ) : null}
    </span>
  );
}

function Meta({ item }: { readonly item: MatterBotProduct }) {
  const store = storeOf(item);
  const favicon = faviconUrlForOrigin(item.url);
  if (!store && item.rating === undefined) return null;
  return (
    <span data-mbc-row-meta="">
      {store ? (
        <span data-mbc-store="" dir="auto">
          {favicon ? <RemoteImage src={favicon} ratio="1" /> : null}
          {store}
        </span>
      ) : null}
      {item.rating !== undefined ? (
        <Rating
          value={item.rating}
          {...(item.reviewCount !== undefined ? { count: item.reviewCount } : {})}
        />
      ) : null}
    </span>
  );
}

function PickedMark() {
  const gt = useGT();
  return (
    <span data-mbc-picked="">
      <CheckIcon aria-hidden />
      {gt({ context: "the product the user picked" })`Picked`}
    </span>
  );
}

/** The carousel's edges, so its arrows show only where there is more to scroll to. */
function useScrollEdges() {
  const [edges, setEdges] = useState({ start: true, end: true });
  const measure = (el: HTMLElement) => {
    const offset = Math.abs(el.scrollLeft);
    const start = offset <= 1;
    const end = offset + el.clientWidth >= el.scrollWidth - 1;
    setEdges((current) =>
      current.start === start && current.end === end ? current : { start, end },
    );
  };
  const ref = (el: HTMLElement | null) => {
    if (!el) return;
    measure(el);
    return observeResize(el, () => measure(el));
  };
  return { edges, ref, measure };
}

const scrollPage = (el: HTMLElement | null, direction: 1 | -1) => {
  if (!el) return;
  const rtl = getComputedStyle(el).direction === "rtl" ? -1 : 1;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollBy({
    left: direction * rtl * el.clientWidth * 0.8,
    behavior: reduce ? "instant" : "smooth",
  });
};

/**
 * Products the bot found, as inset rows or a row of tiles. Each opens in full (pictures, specs,
 * where to buy); with `pickable`, the user's pick goes to the bot. Nothing is ever bought.
 */
export function ProductCard({ card, actions, busy, act }: BotCardViewProps<"product">) {
  const gt = useGT();
  const { items, layout } = card.payload;
  const canPick = actions.includes("submit");
  const picked = card.result?.action === "submit" ? card.result.ids?.[0] : undefined;
  const waiting = busy !== null;
  const [openId, setOpenId] = useState<string | null>(null);
  const opened = items.find((item) => item.id === openId);
  const carousel = useScrollEdges();
  const [track, setTrack] = useState<HTMLElement | null>(null);
  const pick = (id: string) => {
    setOpenId(null);
    void act({ action: "submit", ids: [id] });
  };
  const pickButton = (item: MatterBotProduct) =>
    canPick ? (
      <CardButton
        disabled={waiting}
        busy={busy === "submit"}
        aria-label={gt`Pick ${{ name: item.name }}`}
        onClick={() => pick(item.id)}
      >
        {gt({ context: "button that picks this product" })`Pick`}
      </CardButton>
    ) : picked === item.id ? (
      <PickedMark />
    ) : null;
  const openButton = (item: MatterBotProduct, attr: "title" | "tile") => (
    <button
      type="button"
      data-mbc-row-open=""
      data-mbc-row-title={attr === "title" ? "" : undefined}
      data-mbc-tile-name={attr === "tile" ? "" : undefined}
      aria-haspopup="dialog"
      dir="auto"
      onClick={() => setOpenId(item.id)}
    >
      {item.name}
    </button>
  );

  return (
    <>
      <div data-mbc-body="">
        {layout === "carousel" || (!layout && items.length > 1) ? (
          <div data-mbc-carousel-wrap="" data-more={!carousel.edges.end || undefined}>
            <ul
              data-mbc-carousel=""
              aria-label={gt`Products`}
              ref={(el) => {
                setTrack(el);
                return carousel.ref(el);
              }}
              onScroll={(event) => carousel.measure(event.currentTarget)}
            >
              {items.map((item) => {
                const action = pickButton(item);
                return (
                  <li
                    key={item.id}
                    data-mbc-tile=""
                    data-selected={picked === item.id ? "" : undefined}
                  >
                    <RemoteImage
                      src={item.imageUrl}
                      ratio="1"
                      label={item.name}
                      fit="contain"
                      fallback={<ShoppingBagIcon aria-hidden />}
                    />
                    <span data-mbc-tile-text="">
                      {openButton(item, "tile")}
                      <Price item={item} />
                      <Meta item={item} />
                    </span>
                    {action ? <span data-mbc-tile-actions="">{action}</span> : null}
                  </li>
                );
              })}
            </ul>
            {carousel.edges.start ? null : (
              <button
                type="button"
                data-mbc-carousel-arrow="start"
                aria-label={gt`Earlier products`}
                onClick={() => scrollPage(track, -1)}
              >
                <ChevronLeftIcon aria-hidden />
              </button>
            )}
            {carousel.edges.end ? null : (
              <button
                type="button"
                data-mbc-carousel-arrow="end"
                aria-label={gt`More products`}
                onClick={() => scrollPage(track, 1)}
              >
                <ChevronRightIcon aria-hidden />
              </button>
            )}
          </div>
        ) : (
          <ul data-mbc-rows="" aria-label={gt`Products`}>
            {items.map((item) => (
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
                  {openButton(item, "title")}
                  <Meta item={item} />
                  {item.note ? (
                    <span data-mbc-row-note="" dir="auto">
                      {item.note}
                    </span>
                  ) : null}
                </span>
                <span data-mbc-row-end="">
                  <Price item={item} />
                  <span data-mbc-row-actions="">{pickButton(item)}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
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
      {opened ? (
        <ProductDetail
          item={opened}
          onClose={() => setOpenId(null)}
          pick={
            canPick ? (
              <CardButton
                variant="primary"
                disabled={waiting}
                busy={busy === "submit"}
                onClick={() => pick(opened.id)}
              >
                {gt({ context: "button that picks this product" })`Pick`}
              </CardButton>
            ) : picked === opened.id ? (
              <PickedMark />
            ) : null
          }
        />
      ) : null}
    </>
  );
}

function ProductDetail({
  item,
  onClose,
  pick,
}: {
  readonly item: MatterBotProduct;
  readonly onClose: () => void;
  readonly pick: ReactNode;
}) {
  const gt = useGT();
  const images = uniqueImages(item.imageUrl, item.images);
  const offers = item.offers ?? [];
  const specs = item.specs ?? [];
  // Each listed offer carries its own View, so the footer's store link would repeat one.
  const storeUrl = offers.length > 0 ? undefined : item.url;
  return (
    <CardDetail
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={item.name}
      description={<Meta item={item} />}
      footer={
        storeUrl || pick ? (
          <>
            {storeUrl ? (
              <CardLinkButton href={storeUrl}>
                {gt({ context: "button that opens the store's page for a product" })`View in store`}
              </CardLinkButton>
            ) : null}
            {pick}
          </>
        ) : null
      }
    >
      {images.length > 0 ? (
        <Gallery images={images} label={item.name} fallback={<ShoppingBagIcon aria-hidden />} />
      ) : null}
      {item.price !== undefined || item.note ? (
        <div data-mbc-detail-price="">
          <Price item={item} />
          {item.note ? (
            <span data-mbc-row-note="" dir="auto">
              {item.note}
            </span>
          ) : null}
        </div>
      ) : null}
      {item.description ? (
        <p data-mbc-detail-text="" dir="auto">
          {item.description}
        </p>
      ) : null}
      {specs.length > 0 ? (
        <section data-mbc-detail-section="">
          <h3 data-mbc-detail-heading="">{gt({
            context: "a product's specifications",
          })`Details`}</h3>
          <div data-mbc-fields="">
            {specs.map((spec) => (
              <CardField key={`${spec.label}-${spec.value}`} label={spec.label}>
                <span dir="auto">{spec.value}</span>
              </CardField>
            ))}
          </div>
        </section>
      ) : null}
      {offers.length > 0 ? (
        <section data-mbc-detail-section="">
          <h3 data-mbc-detail-heading="">{gt`Where to buy`}</h3>
          <ul data-mbc-rows="" data-mbc-offers="">
            {offers.map((offer) => (
              <li key={`${offer.seller}-${offer.url ?? ""}`} data-mbc-row="">
                <span data-mbc-row-text="">
                  <span data-mbc-row-title="" dir="auto">
                    {offer.seller}
                  </span>
                  {offer.note || offer.inStock !== undefined ? (
                    <span data-mbc-row-meta="">
                      {offer.inStock !== undefined ? (
                        <span data-mbc-stock={offer.inStock ? "in" : "out"}>
                          {offer.inStock ? gt`In stock` : gt`Out of stock`}
                        </span>
                      ) : null}
                      {offer.note ? <span dir="auto">{offer.note}</span> : null}
                    </span>
                  ) : null}
                </span>
                <span data-mbc-row-end="" data-inline="">
                  {offer.price !== undefined ? (
                    <span data-mbc-price="">{formatPrice(offer.price, offer.currency)}</span>
                  ) : null}
                  {offer.url ? (
                    <a
                      data-mbc-button="secondary"
                      href={offer.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={gt`View at ${{ seller: offer.seller }}`}
                    >
                      {gt({ context: "button that opens a seller's page" })`View`}
                    </a>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </CardDetail>
  );
}
