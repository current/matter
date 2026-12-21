/* oxlint-disable shadcn/no-raw-colors -- third-party brand marks use their official brand colors. */
import type { ReactNode } from "react";

import { cn } from "../../../lib/utils";

const MONOGRAM_TONES = [
  "bg-info/12 text-info-foreground",
  "bg-success/12 text-success-foreground",
  "bg-guest/12 text-guest-foreground",
  "bg-warning/14 text-warning-foreground",
  "bg-destructive/12 text-destructive-foreground",
  "bg-primary/12 text-primary",
  "bg-muted text-foreground",
  "bg-accent text-accent-foreground",
] as const;

function hashKey(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function firstGrapheme(text: string): string {
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
    for (const part of segmenter.segment(text)) return part.segment;
  }
  return Array.from(text)[0] ?? "";
}

function monogramFor(name: string): string {
  const words = name
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2) {
    return `${firstGrapheme(words[0]!)}${firstGrapheme(words[1]!)}`.toUpperCase();
  }
  const single = words[0] ?? name.trim();
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
    return [...segmenter.segment(single)]
      .slice(0, 2)
      .map((part) => part.segment)
      .join("")
      .toUpperCase();
  }
  return Array.from(single).slice(0, 2).join("").toUpperCase();
}

function brandGlyph(id: string): ReactNode | null {
  switch (id) {
    case "gmail":
      return (
        <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
          <path d="M3.5 7.5v9.25A1.25 1.25 0 0 0 4.75 18H7V10.6L3.5 7.5Z" fill="#4285F4" />
          <path d="M20.5 7.5v9.25a1.25 1.25 0 0 1-1.25 1.25H17V10.6l3.5-3.1Z" fill="#34A853" />
          <path d="M17 10.6V6.4l2.12-1.58A1.25 1.25 0 0 1 20.5 5.8v1.7l-3.5 3.1Z" fill="#FBBC04" />
          <path d="M7 10.6V6.4l5 3.75 5-3.75v4.2l-5 3.75-5-3.75Z" fill="#EA4335" />
          <path d="M3.5 7.5V5.8a1.25 1.25 0 0 1 1.38-.98L7 6.4v4.2L3.5 7.5Z" fill="#C5221F" />
        </svg>
      );
    case "google-calendar":
      return (
        <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
          <rect x="3.5" y="3.5" width="17" height="17" rx="3" fill="#4285F4" />
          <path d="M17.5 20.5h-11v-3h11v3Z" fill="#34A853" />
          <path d="M20.5 17.5v-11h-3v11h3Z" fill="#FBBC04" />
          <path d="M17.5 20.5 20.5 17.5h-3v3Z" fill="#EA4335" />
          <rect x="6.5" y="6.5" width="11" height="11" rx="1" fill="#FFFFFF" />
          <path
            d="M9.1 10.4c.55-.45 1.15-.65 1.75-.65.9 0 1.45.45 1.45 1.1 0 .5-.3.85-.8 1 .6.15.95.55.95 1.15 0 .8-.65 1.35-1.7 1.35-.7 0-1.3-.25-1.75-.65l.45-.75c.35.3.8.5 1.25.5.5 0 .8-.2.8-.55s-.3-.55-.9-.55h-.45v-.8h.4c.5 0 .8-.2.8-.5s-.25-.45-.7-.45c-.4 0-.75.15-1.1.45l-.4-.65Zm5.25 3.85v-3.2l-.95.55-.4-.75 1.5-.9h.85v4.3h-1Z"
            fill="#1A73E8"
          />
        </svg>
      );
    case "google-drive":
      return (
        <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
          <path d="M8.7 4.2h6.6l5.4 9.3h-6.6L8.7 4.2Z" fill="#FBBC04" />
          <path d="M3.3 13.5 8.7 4.2 12 9.9l-5.4 9.3-3.3-5.7Z" fill="#34A853" />
          <path d="M6.6 19.2h10.8l3.3-5.7H9.9l-3.3 5.7Z" fill="#4285F4" />
        </svg>
      );
    case "google-docs":
      return (
        <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
          <path
            d="M6.5 3.5h7.2L18.5 8.3v11.2a1.5 1.5 0 0 1-1.5 1.5H6.5A1.5 1.5 0 0 1 5 19.5V5a1.5 1.5 0 0 1 1.5-1.5Z"
            fill="#4285F4"
          />
          <path d="M13.7 3.5v4.8h4.8l-4.8-4.8Z" fill="#A1C2FA" />
          <path d="M8 12h8v1.3H8V12Zm0 2.6h8v1.3H8v-1.3Zm0 2.6h5.5v1.3H8v-1.3Z" fill="#FFFFFF" />
        </svg>
      );
    case "google-sheets":
      return (
        <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
          <path
            d="M6.5 3.5h7.2L18.5 8.3v11.2a1.5 1.5 0 0 1-1.5 1.5H6.5A1.5 1.5 0 0 1 5 19.5V5a1.5 1.5 0 0 1 1.5-1.5Z"
            fill="#0F9D58"
          />
          <path d="M13.7 3.5v4.8h4.8l-4.8-4.8Z" fill="#87CEAC" />
          <path
            d="M8 11.8h8v5.8H8v-5.8Zm1.2 1.2v1.3h2.3V13H9.2Zm3.5 0v1.3h2.1V13h-2.1Zm-3.5 2.4v1h2.3v-1H9.2Zm3.5 0v1h2.1v-1h-2.1Z"
            fill="#FFFFFF"
          />
        </svg>
      );
    case "google-slides":
      return (
        <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
          <path
            d="M6.5 3.5h7.2L18.5 8.3v11.2a1.5 1.5 0 0 1-1.5 1.5H6.5A1.5 1.5 0 0 1 5 19.5V5a1.5 1.5 0 0 1 1.5-1.5Z"
            fill="#F4B400"
          />
          <path d="M13.7 3.5v4.8h4.8l-4.8-4.8Z" fill="#FCE194" />
          <rect x="8" y="12" width="8" height="5" rx="0.8" fill="#FFFFFF" />
        </svg>
      );
    case "slack":
      return (
        <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
          <path
            d="M6.2 14.5a1.8 1.8 0 1 1-1.8-1.8h1.8v1.8Zm.9 0a1.8 1.8 0 1 1 3.6 0v4.5a1.8 1.8 0 1 1-3.6 0v-4.5Z"
            fill="#E01E5A"
          />
          <path
            d="M9.5 6.2a1.8 1.8 0 1 1 1.8-1.8v1.8H9.5Zm0 .9a1.8 1.8 0 1 1 0 3.6H5a1.8 1.8 0 1 1 0-3.6h4.5Z"
            fill="#36C5F0"
          />
          <path
            d="M17.8 9.5a1.8 1.8 0 1 1 1.8 1.8h-1.8V9.5Zm-.9 0a1.8 1.8 0 1 1-3.6 0V5a1.8 1.8 0 1 1 3.6 0v4.5Z"
            fill="#2EB67D"
          />
          <path
            d="M14.5 17.8a1.8 1.8 0 1 1-1.8 1.8v-1.8h1.8Zm0-.9a1.8 1.8 0 1 1 0-3.6H19a1.8 1.8 0 1 1 0 3.6h-4.5Z"
            fill="#ECB22E"
          />
        </svg>
      );
    case "notion":
      return (
        <svg viewBox="0 0 24 24" className="size-5 text-foreground" aria-hidden="true">
          <path
            d="M5.6 5.2 16 4.4c1.1-.1 1.4.2 2.1.7l1.8 1.3c.3.2.4.4.4.7v11.5c0 .7-.3 1.1-1.1 1.2l-11.9.7c-.7.1-1.1-.1-1.5-.6l-1.9-2.5c-.3-.4-.4-.7-.4-1.2V6.3c0-.6.3-1 1.1-1.1h1Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
          <path
            d="M9.4 16.5V9.3l5.2 7.2V9.3"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "github":
      return (
        <svg viewBox="0 0 24 24" className="size-5 text-foreground" aria-hidden="true">
          <path
            fillRule="evenodd"
            clipRule="evenodd"
            fill="currentColor"
            d="M12 3.2A8.8 8.8 0 0 0 9.22 20.35c.44.08.6-.19.6-.42v-1.5c-2.45.53-2.96-1.04-2.96-1.04-.4-1.02-.98-1.29-.98-1.29-.8-.55.06-.54.06-.54.89.06 1.35.91 1.35.91.79 1.35 2.06.96 2.57.73.08-.57.31-.96.56-1.18-1.95-.22-4-.98-4-4.35 0-.96.34-1.74.91-2.36-.09-.22-.39-1.12.09-2.33 0 0 .74-.24 2.42.9a8.4 8.4 0 0 1 4.4 0c1.68-1.14 2.42-.9 2.42-.9.48 1.21.18 2.11.09 2.33.57.62.91 1.4.91 2.36 0 3.38-2.06 4.13-4.02 4.35.32.27.6.81.6 1.63v2.41c0 .24.16.51.61.42A8.8 8.8 0 0 0 12 3.2Z"
          />
        </svg>
      );
    case "linear":
      return (
        <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
          <circle cx="12" cy="12" r="8.5" fill="#5E6AD2" />
          <path
            d="M6.4 13.8 10.2 17.6M5.8 10.6 13.4 18.2M7.3 7.8 16.2 16.7"
            stroke="#FFFFFF"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      );
    case "stripe":
      return (
        <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="4.5" fill="#635BFF" />
          <path
            d="M11.6 9.5c0-.65.54-.98 1.45-.98 1.15 0 2.3.35 3.15.86V6.8c-.92-.38-1.95-.62-3.15-.62-2.45 0-4.1 1.28-4.1 3.42 0 3.35 4.55 2.82 4.55 4.32 0 .75-.64 1.05-1.58 1.05-1.35 0-2.75-.52-3.72-1.1v2.62c1.1.48 2.35.73 3.72.73 2.52 0 4.25-1.22 4.25-3.42 0-3.58-4.57-2.96-4.57-4.3Z"
            fill="#FFFFFF"
          />
        </svg>
      );
    case "figma":
      return (
        <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
          <path d="M9.5 3.5H12v5.5H9.5a2.75 2.75 0 0 1 0-5.5Z" fill="#F24E1E" />
          <path d="M12 3.5h2.5a2.75 2.75 0 0 1 0 5.5H12V3.5Z" fill="#FF7262" />
          <path d="M12 11.75a2.75 2.75 0 1 1 5.5 0 2.75 2.75 0 0 1-5.5 0Z" fill="#1ABCFE" />
          <path d="M9.5 9H12v5.5H9.5a2.75 2.75 0 0 1 0-5.5Z" fill="#A259FF" />
          <path d="M9.5 14.5H12v2.75a2.75 2.75 0 1 1-2.5-2.75Z" fill="#0ACF83" />
        </svg>
      );
    case "sentry":
      return (
        <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
          <path
            d="M12.9 4.5a1.05 1.05 0 0 0-1.8 0L4.4 16.2a1.05 1.05 0 0 0 .9 1.57h2.4a6.4 6.4 0 0 1 6.2-4.8h.3v-1.7a8.1 8.1 0 0 0-7.7 5.1h-.4l5.9-10.2 5.9 10.2h-2.1v1.4h3a1.05 1.05 0 0 0 .9-1.57L12.9 4.5Z"
            fill="#7D6CE0"
          />
          <path d="M9.7 17.77h2.3v-1.4a3.1 3.1 0 0 0-2.3 1.4Z" fill="#7D6CE0" />
        </svg>
      );
    case "supabase":
      return (
        <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
          <path
            d="M13.1 20.1c-.45.57-1.36.25-1.37-.48l-.14-8.2h7.15c1.1 0 1.72 1.26 1.03 2.11L13.1 20.1Z"
            fill="#3ECF8E"
          />
          <path
            d="M10.9 3.9c.45-.57 1.36-.25 1.37.48l.14 8.2H5.26c-1.1 0-1.72-1.26-1.03-2.11L10.9 3.9Z"
            fill="#24B47E"
          />
        </svg>
      );
    case "cal":
      return (
        <svg viewBox="0 0 24 24" className="size-5 text-foreground" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="4" fill="currentColor" />
          <path
            d="M9.7 10.1a2.2 2.2 0 1 0 0 3.8M13.8 10.7a1.55 1.55 0 1 0 0 2.6m0-2.6v3.1m2.9-4.7v4.7"
            fill="none"
            className="stroke-background"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "datadog":
      return (
        <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="4.5" fill="#632CA6" />
          <path
            d="M8.2 9.2 10.6 7l1.4 1.3L13.4 7l2.4 2.2-.8 5.2-3 2.6-3-2.6-.8-5.2Z"
            fill="#FFFFFF"
          />
          <circle cx="10.4" cy="11.4" r="0.9" fill="#632CA6" />
          <circle cx="13.6" cy="11.4" r="0.9" fill="#632CA6" />
          <path d="M11.1 13.6h1.8l-.9 1.1-.9-1.1Z" fill="#632CA6" />
        </svg>
      );
    case "vercel":
      return (
        <svg viewBox="0 0 24 24" className="size-5 text-foreground" aria-hidden="true">
          <path d="M12 4.5 20.5 19H3.5L12 4.5Z" fill="currentColor" />
        </svg>
      );
    case "cloudflare":
    case "cloudflare-workers":
    case "cloudflare-observability":
    case "cloudflare-docs":
      return (
        <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
          <path
            d="M16.9 16.8H7.2a3.3 3.3 0 0 1-.4-6.58A4.8 4.8 0 0 1 16 9.6a3.6 3.6 0 0 1 .9 7.2Z"
            fill="#F38020"
          />
          <path d="M18.3 13.2a2.1 2.1 0 0 1 0 3.6h-2.1v-3.6h2.1Z" fill="#FAAE40" />
        </svg>
      );
    case "posthog":
      return (
        <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
          <rect x="4" y="13" width="3.6" height="6.5" rx="1" fill="#1D4AFF" />
          <rect x="8.8" y="9.5" width="3.6" height="10" rx="1" fill="#F9BD2B" />
          <rect x="13.6" y="6" width="3.6" height="13.5" rx="1" fill="#F54E00" />
          <circle cx="19" cy="7.2" r="1.6" fill="#1D4AFF" />
        </svg>
      );
    case "atlassian":
    case "jira":
      return (
        <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
          <path
            d="M19.3 4.5h-6.8a3.2 3.2 0 0 0 3.2 3.2h1.3v1.3a3.2 3.2 0 0 0 3.2 3.2V5.4a.9.9 0 0 0-.9-.9Z"
            fill="#2684FF"
          />
          <path
            d="M15.4 8.4H8.6a3.2 3.2 0 0 0 3.2 3.2h1.3v1.3a3.2 3.2 0 0 0 3.2 3.2V9.3a.9.9 0 0 0-.9-.9Z"
            fill="#2684FF"
            opacity="0.82"
          />
          <path
            d="M11.5 12.3H4.7a3.2 3.2 0 0 0 3.2 3.2h1.3v1.3a3.2 3.2 0 0 0 3.2 3.2v-6.8a.9.9 0 0 0-.9-.9Z"
            fill="#0052CC"
          />
        </svg>
      );
    case "hubspot":
      return (
        <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
          <circle cx="13.2" cy="12.2" r="3.4" fill="none" stroke="#FF7A59" strokeWidth="2.1" />
          <circle cx="13.2" cy="5.2" r="1.7" fill="#FF7A59" />
          <circle cx="6.2" cy="16.8" r="1.7" fill="#FF7A59" />
          <circle cx="18.6" cy="16.4" r="1.5" fill="#FF7A59" />
          <path
            d="M13.2 6.9v2m-2.7 5.3-3.1 1.9m8.3-1.4 1.8 1.1"
            stroke="#FF7A59"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
        </svg>
      );
    case "gitlab":
      return (
        <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
          <path d="M12 19.6 15.2 9.8H8.8L12 19.6Z" fill="#E24329" />
          <path d="M12 19.6 8.8 9.8H4.3L12 19.6Z" fill="#FC6D26" />
          <path d="M4.3 9.8 3.2 13.1a.9.9 0 0 0 .33 1L12 19.6 4.3 9.8Z" fill="#FCA326" />
          <path d="M4.3 9.8h4.5L6.9 4a.45.45 0 0 0-.86 0L4.3 9.8Z" fill="#E24329" />
          <path d="M12 19.6 15.2 9.8h4.5L12 19.6Z" fill="#FC6D26" />
          <path d="M19.7 9.8 20.8 13.1a.9.9 0 0 1-.33 1L12 19.6l7.7-9.8Z" fill="#FCA326" />
          <path d="M19.7 9.8h-4.5L17.1 4a.45.45 0 0 1 .86 0l1.74 5.8Z" fill="#E24329" />
        </svg>
      );
    case "neon":
      return (
        <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
          <rect x="3.5" y="3.5" width="17" height="17" rx="4" fill="#00E599" />
          <path
            d="M8.5 16.5v-9l6.5 6.4V7.5"
            fill="none"
            stroke="#0A0A0A"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    default:
      return null;
  }
}

export function BotAppBrandIcon({
  id,
  name,
  className,
}: {
  readonly id: string;
  readonly name: string;
  readonly className?: string;
}) {
  const glyph = brandGlyph(id);
  if (glyph) {
    return (
      <span
        aria-hidden="true"
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-background shadow-2xs dark:bg-muted/45",
          className,
        )}
      >
        {glyph}
      </span>
    );
  }
  const tone = MONOGRAM_TONES[hashKey(id) % MONOGRAM_TONES.length]!;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-9 shrink-0 items-center justify-center rounded-lg border border-border/40 text-xs font-semibold tracking-tight",
        tone,
        className,
      )}
    >
      {monogramFor(name)}
    </span>
  );
}
