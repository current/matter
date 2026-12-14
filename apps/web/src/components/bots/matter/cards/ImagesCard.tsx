import { useGT } from "gt-react";
import { ChevronLeftIcon, ChevronRightIcon, ImageIcon } from "lucide-react";
import { useState, type KeyboardEvent } from "react";

import { Dialog, DialogDescription, DialogPopup, DialogTitle } from "../../../ui/dialog";
import type { BotCardViewProps } from "./botCardParts";
import { CardLinkButton, focusDetailDefault, hostOf, RemoteImage } from "./botResultParts";

/** The grid shows six; the sixth tile counts the rest, which the viewer pages through. */
const SHOWN = 6;

/** Pictures the bot found, as a grid; each opens large with its caption and where it came from. */
export function ImagesCard({ card }: BotCardViewProps<"images">) {
  const gt = useGT();
  const { items } = card.payload;
  const [open, setOpen] = useState<number | null>(null);
  const shown = items.slice(0, SHOWN);
  const hidden = items.length - shown.length;
  const layout = items.length === 1 ? "one" : items.length === 2 ? "two" : "grid";
  return (
    <>
      <div data-mbc-body="">
        <ul data-mbc-images="" data-layout={layout} aria-label={gt`Images`}>
          {shown.map((image, index) => {
            const more = index === shown.length - 1 && hidden > 0;
            return (
              // oxlint-disable-next-line react/no-array-index-key -- a bot may repeat a picture; the list only changes as a whole
              <li key={`${image.url}-${index}`}>
                <button
                  type="button"
                  data-mbc-image-button=""
                  aria-haspopup="dialog"
                  aria-label={
                    more ? gt`${{ alt: image.alt }}, and ${{ count: hidden }} more` : image.alt
                  }
                  onClick={() => setOpen(index)}
                >
                  <RemoteImage
                    src={image.url}
                    ratio={layout === "one" ? "16 / 9" : "1"}
                    label={image.alt}
                    fallback={<ImageIcon aria-hidden />}
                  />
                  {more ? (
                    <span data-mbc-image-more="" aria-hidden>
                      {`+${hidden}`}
                    </span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
        {layout === "one" && (items[0]?.caption || items[0]?.source) ? (
          <span data-mbc-subtle="" dir="auto">
            {[items[0].caption, items[0].source].filter(Boolean).join(" · ")}
          </span>
        ) : null}
      </div>
      {open !== null ? (
        <ImageViewer items={items} start={open} onClose={() => setOpen(null)} />
      ) : null}
    </>
  );
}

function ImageViewer({
  items,
  start,
  onClose,
}: {
  readonly items: BotCardViewProps<"images">["card"]["payload"]["items"];
  readonly start: number;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const [index, setIndex] = useState(start);
  const image = items[index]!;
  const many = items.length > 1;
  const step = (by: 1 | -1) => setIndex((current) => (current + by + items.length) % items.length);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!many || event.metaKey || event.ctrlKey || event.altKey) return;
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl" ? -1 : 1;
    if (event.key === "ArrowLeft") step(-rtl as 1 | -1);
    else if (event.key === "ArrowRight") step(rtl as 1 | -1);
    else return;
    event.preventDefault();
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup
        data-mbc-detail=""
        className="max-w-3xl"
        initialFocus={focusDetailDefault}
        onKeyDown={onKeyDown}
      >
        <div data-mbc-viewer="">
          <DialogTitle className="sr-only">{image.alt}</DialogTitle>
          <div data-mbc-viewer-head="">
            <span data-mbc-subtle="" dir="auto">
              {[
                many ? gt`${{ number: index + 1 }} of ${{ count: items.length }}` : null,
                image.source ?? (image.pageUrl ? hostOf(image.pageUrl) : null),
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </div>
          <div data-mbc-viewer-stage="">
            <RemoteImage
              key={image.url}
              src={image.url}
              ratio="4 / 3"
              label={image.alt}
              fit="contain"
              fallback={<ImageIcon aria-hidden />}
            />
            {many ? (
              <>
                <button
                  type="button"
                  data-mbc-viewer-nav="previous"
                  aria-label={gt`Previous image`}
                  onClick={() => step(-1)}
                >
                  <ChevronLeftIcon aria-hidden />
                </button>
                <button
                  type="button"
                  data-mbc-viewer-nav="next"
                  aria-label={gt`Next image`}
                  onClick={() => step(1)}
                >
                  <ChevronRightIcon aria-hidden />
                </button>
              </>
            ) : null}
          </div>
          <div data-mbc-viewer-foot="">
            <DialogDescription data-mbc-viewer-text="" dir="auto">
              {image.caption ?? image.alt}
            </DialogDescription>
            {image.pageUrl ? (
              <CardLinkButton href={image.pageUrl}>
                {gt({ context: "button that opens the web page a picture came from" })`Open page`}
              </CardLinkButton>
            ) : null}
          </div>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
