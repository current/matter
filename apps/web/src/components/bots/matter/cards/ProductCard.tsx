// Adapted from Rakazo for Matter. Apache-2.0, see matter/NOTICE.
import type { MatterBotProduct } from "@t3tools/contracts/matterBotCards";
import { formatPrice } from "@t3tools/client-runtime/matter/bot-cards";
import { faviconUrlForOrigin } from "@t3tools/shared/favicon";
import { useGT } from "gt-react";
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon, ShoppingBagIcon } from "lucide-react";
import { useRef, useLayoutEffect, useState, type RefObject, type ReactNode } from "react";

import { cn } from "../../../../lib/utils";
import { productIllustration } from "../rakazo/productArt";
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

type RowEdges = { start: boolean; end: boolean; rtl: boolean };

function ProductsBlockView({ children }: { children: ReactNode }) {
  const gt = useGT();
  const row = useRef<HTMLUListElement>(null);
  const startArrow = useRef<HTMLButtonElement>(null);
  const endArrow = useRef<HTMLButtonElement>(null);
  const refocus = useRef<RefObject<HTMLButtonElement | null>>(null);
  const [edges, setEdges] = useState<RowEdges>({ start: false, end: false, rtl: false });
  const measure = () => {
    const element = row.current;
    if (!element) return;
    // Right-to-left rows scroll into negative offsets.
    const offset = Math.abs(element.scrollLeft);
    const next = {
      start: offset > 1,
      end: offset + element.clientWidth < element.scrollWidth - 1,
      rtl: directionSign(element) === -1,
    };
    // An arrow goes away at its end of the row, so its keyboard focus moves to the other one.
    const focused = element.ownerDocument.activeElement;
    if (focused === endArrow.current && !next.end) refocus.current = startArrow;
    if (focused === startArrow.current && !next.start) refocus.current = endArrow;
    setEdges((edges) =>
      edges.start === next.start && edges.end === next.end && edges.rtl === next.rtl ? edges : next,
    );
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep arrows aligned with the scroll viewport and tile count.
  useLayoutEffect(() => {
    const element = row.current;
    if (!element) return;
    return observeResize(element, measure);
  }, [measure]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Restore keyboard focus after the focused arrow unmounts.
  useLayoutEffect(() => {
    refocus.current?.current?.focus();
    refocus.current = null;
  });
  const page = (toEnd: boolean) => {
    const element = row.current;
    if (!element) return;
    const step = element.clientWidth * (toEnd ? 1 : -1) * directionSign(element);
    element.scrollBy({
      left: step,
      behavior: element.ownerDocument.defaultView?.matchMedia("(prefers-reduced-motion: reduce)")
        .matches
        ? "instant"
        : "smooth",
    });
  };

  return (
    <div className="group relative w-full min-w-0">
      <ul
        ref={row}
        aria-label={gt`Products`}
        onScroll={measure}
        style={{ maskImage: edgeFade(edges) }}
        className="flex list-none snap-x snap-mandatory gap-4 overflow-x-auto [scrollbar-width:none]"
      >
        {children}
      </ul>
      {edges.start && (
        <ArrowButton
          ref={startArrow}
          label={gt`Earlier products`}
          side="start"
          onClick={() => page(false)}
        />
      )}
      {edges.end && (
        <ArrowButton
          ref={endArrow}
          label={gt`More products`}
          side="end"
          onClick={() => page(true)}
        />
      )}
    </div>
  );
}
function ArrowButton({
  ref,
  label,
  side,
  onClick,
}: {
  ref: RefObject<HTMLButtonElement | null>;
  label: string;
  side: "start" | "end";
  onClick: () => void;
}) {
  const Icon = side === "start" ? ChevronLeftIcon : ChevronRightIcon;
  return (
    <button
      type="button"
      ref={ref}

      aria-label={label}
      onClick={onClick}
      // Centred on the photos. Touch screens swipe instead.
      className={cn(
        "absolute top-24 z-10 grid size-9 place-items-center rounded-full border border-border bg-background opacity-0 shadow-sm transition-opacity group-hover:opacity-100 focus-visible:opacity-100 -translate-y-1/2 [@media(hover:none)]:hidden",
        side === "start" ? "start-2" : "end-2",
      )}
    >
      <Icon className="rtl:rotate-180" aria-hidden="true" />
    </button>
  );
}

function directionSign(element: HTMLElement): number {
  return getComputedStyle(element).direction === "rtl" ? -1 : 1;
}

/** Fades the side that has more cards, so the row reads as scrollable. */
// Cards snap flush to the row's start, so only the cut-off end fades.
function edgeFade({ end, rtl }: RowEdges): string | undefined {
  if (!end) return undefined;
  return `linear-gradient(to ${rtl ? "left" : "right"}, black calc(100% - 3rem), transparent)`;
}

function Illustration({ item, index }: { item: MatterBotProduct; index: number }) {
  return (
    <img
      src={productIllustration(item.isHotel, index)}
      alt=""
      loading="lazy"
      decoding="async"
      className="size-full object-cover"
    />
  );
}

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
      className={
        attr === "tile"
          ? "line-clamp-2 text-start text-base font-semibold wrap-anywhere"
          : undefined
      }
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
          <ProductsBlockView key={items.map((item) => item.id).join(":")}>
            {items.map((item, index) => {
              const action = pickButton(item);
              return (
                <li
                  key={item.id}
                  data-mbc-tile=""
                  className={cn(
                    "relative flex max-w-[85%] shrink-0 snap-start flex-col overflow-hidden rounded-2xl bg-card outline outline-border -outline-offset-1",
                    item.isHotel ? "w-68" : "w-56",
                    picked === item.id && "outline-2 outline-primary",
                  )}
                >
                  <RemoteImage
                    src={item.imageUrl ?? item.images?.[0]}
                    ratio={item.isHotel ? "1.7" : "0.875"}
                    label={item.name}
                    fit={item.isHotel ? "cover" : "contain"}
                    fallback={<Illustration item={item} index={index} />}
                  />
                  {item.inStock !== undefined ? (
                    <span className="pointer-events-none absolute start-3 top-3 rounded-full bg-card px-2.5 py-1 text-xs font-medium text-card-foreground shadow-sm">
                      {item.inStock ? gt`In stock` : gt`Out of stock`}
                    </span>
                  ) : null}
                  <div className="flex flex-1 flex-col gap-1 p-4">
                    {openButton(item, "tile")}
                    {item.note ? (
                      <span
                        className="line-clamp-2 text-sm wrap-anywhere text-muted-foreground"
                        dir="auto"
                      >
                        {item.note}
                      </span>
                    ) : null}
                    <Price item={item} />
                    <div className="mt-auto pt-2">
                      <Meta item={item} />
                    </div>
                  </div>
                  {item.url || action ? (
                    <div
                      data-mbc-tile-actions=""
                      className="flex flex-wrap items-center gap-2 px-4 pb-4"
                    >
                      {item.url ? (
                        <CardLinkButton href={item.url}>{gt({
                          context: "button that opens a seller's page",
                        })`View`}</CardLinkButton>
                      ) : null}
                      {action}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ProductsBlockView>
        ) : (
          <ul data-mbc-rows="" aria-label={gt`Products`}>
            {items.map((item, index) => (
              <li
                key={item.id}
                data-mbc-row=""
                data-mbc-product=""
                data-selected={picked === item.id ? "" : undefined}
              >
                <RemoteImage
                  src={item.imageUrl ?? item.images?.[0]}
                  ratio="1"
                  label={item.name}
                  fallback={<Illustration item={item} index={index} />}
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
