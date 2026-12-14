import { useGT } from "gt-react";
import { CheckIcon, CopyIcon, StarIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { useCopyToClipboard } from "../../../../hooks/useCopyToClipboard";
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
}: {
  readonly src: string | undefined;
  readonly ratio: string;
  readonly fallback?: ReactNode;
  readonly label?: string;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const shown = src !== undefined && src.startsWith("https://") && failed !== src;
  return (
    <span data-mbc-image="" data-empty={shown ? undefined : ""} style={{ aspectRatio: ratio }}>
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
          ? gt`Rated ${{ rating: shown }} out of 5 from ${{ count: count.toLocaleString() }} reviews`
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
