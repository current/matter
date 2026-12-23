import { useGT, part, plural } from "gt-react";
import { CheckIcon, CopyIcon, StarIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { useCopyToClipboard } from "../../../../hooks/useCopyToClipboard";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../../ui/dialog";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../../ui/tooltip";

/**
 * A picture the bot linked: https only, no referrer, loaded lazily into a fixed box so nothing
 * moves when it arrives. A missing or broken image shows `fallback` in the same box.
 */
export function RemoteImage({
  src,
  ratio,
  fallback,
  label,
  fit = "cover",
}: {
  readonly src: string | undefined;
  readonly ratio: string;
  readonly fallback?: ReactNode;
  readonly label?: string;
  /** `contain` shows a whole product or photo on the card's own surface. */
  readonly fit?: "cover" | "contain";
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const shown = src !== undefined && src.startsWith("https://") && failed !== src;
  return (
    <span
      data-mbc-image=""
      data-empty={shown ? undefined : ""}
      data-fit={fit === "contain" ? "contain" : undefined}
      style={{ aspectRatio: ratio }}
    >
      {shown ? (
        <img
          src={src}
          alt={label ?? ""}
          referrerPolicy="no-referrer"
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setFailed(src)}
        />
      ) : (
        fallback
      )}
    </span>
  );
}

/** A small square push button that copies `value` and shows a check for a moment. */
export function CopyButton({ value, label }: { readonly value: string; readonly label: string }) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            data-mbc-copy=""
            aria-label={isCopied ? gt`Copied` : label}
            onClick={() => copyToClipboard(value, undefined)}
          />
        }
      >
        {isCopied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
      </TooltipTrigger>
      <TooltipPopup side="top">{isCopied ? gt`Copied` : label}</TooltipPopup>
    </Tooltip>
  );
}

/** "4.6 ★ (1,204)": the stars are one glyph, so the number carries the rating. */
export function Rating({ value, count }: { readonly value: number; readonly count?: number }) {
  const gt = useGT();
  const shown = value.toLocaleString(undefined, { maximumFractionDigits: 1 });
  return (
    <span
      data-mbc-rating=""
      aria-label={
        count !== undefined
          ? gt`${plural({ count }, { one: part`Rated ${{ rating: shown }} out of 5 from ${{ reviews: count.toLocaleString() }} review`, other: part`Rated ${{ rating: shown }} out of 5 from ${{ reviews: count.toLocaleString() }} reviews` })}`
          : gt`Rated ${{ rating: shown }} out of 5`
      }
    >
      <StarIcon aria-hidden />
      <span aria-hidden>{shown}</span>
      {count !== undefined ? <span aria-hidden>{` (${count.toLocaleString()})`}</span> : null}
    </span>
  );
}

/** Saves text as a file the user's own app opens (.ics, .vcf). */
export function downloadText(fileName: string, body: string, type: string) {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

/** The host of a URL without `www.`; the URL as written when it doesn't parse. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** A link styled as a card push button; external pages open in the browser. */
export function CardLinkButton({
  href,
  variant = "secondary",
  children,
}: {
  readonly href: string;
  readonly variant?: "primary" | "secondary";
  readonly children: ReactNode;
}) {
  const external = /^https?:/.test(href);
  return (
    <a
      data-mbc-button={variant}
      href={href}
      {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
    >
      {children}
    </a>
  );
}

/** One large picture with the rest as thumbnails under it; a single picture shows alone. */
export function Gallery({
  images,
  label,
  fallback,
  ratio = "4 / 3",
}: {
  readonly images: readonly string[];
  readonly label: string;
  readonly fallback: ReactNode;
  readonly ratio?: string;
}) {
  const gt = useGT();
  const [index, setIndex] = useState(0);
  const shown = images[Math.min(index, images.length - 1)];
  return (
    <div data-mbc-gallery="">
      <RemoteImage src={shown} ratio={ratio} label={label} fallback={fallback} fit="contain" />
      {images.length > 1 ? (
        <div data-mbc-thumbs="" role="group" aria-label={gt`Pictures`}>
          {images.map((src, i) => (
            <button
              key={src}
              type="button"
              data-mbc-thumb=""
              aria-pressed={i === index}
              aria-label={gt`Picture ${{ number: i + 1 }} of ${{ count: images.length }}`}
              onClick={() => setIndex(i)}
            >
              <RemoteImage src={src} ratio="1" fit="contain" />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * The full view of one thing a card lists (a product, a place). It renders outside the card, so
 * `data-mbc-detail` gives it the card's inks and blocks.
 */
/**
 * A detail dialog opens on its default (primary) button, as a macOS sheet does, else on the dialog
 * itself, never on the first link in its body. Only one detail dialog is open at a time.
 */
export const focusDetailDefault = () => {
  const popup = [...document.querySelectorAll<HTMLElement>("[data-mbc-detail][data-open]")].at(-1);
  return (
    popup?.querySelector<HTMLElement>('[data-mbc-button="primary"]:not(:disabled)') ?? popup ?? true
  );
};

export function CardDetail({
  open,
  onOpenChange,
  title,
  description,
  footer,
  children,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: string;
  readonly description?: ReactNode;
  readonly footer?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup data-mbc-detail="" className="max-w-xl" initialFocus={focusDetailDefault}>
        <DialogHeader>
          <DialogTitle dir="auto">{title}</DialogTitle>
          {description ? (
            <DialogDescription render={<div data-mbc-detail-meta="" />}>
              {description}
            </DialogDescription>
          ) : null}
        </DialogHeader>
        <DialogPanel>
          <div data-mbc-detail-body="">{children}</div>
        </DialogPanel>
        {footer ? <DialogFooter data-mbc-detail-footer="">{footer}</DialogFooter> : null}
      </DialogPopup>
    </Dialog>
  );
}

/** Pictures without repeats, the main one first. */
export const uniqueImages = (...sources: ReadonlyArray<string | undefined | readonly string[]>) => [
  ...new Set(
    sources
      .flatMap((source) => (typeof source === "string" ? [source] : (source ?? [])))
      .filter((src) => src.startsWith("https://")),
  ),
];
