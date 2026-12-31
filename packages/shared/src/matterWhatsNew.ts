import type { MatterWhatsNewEntry, MatterWhatsNewPlace } from "@t3tools/contracts/matterWhatsNew";

import { MATTER_REPOSITORY } from "./matterLinks.ts";

const MAX_ENTRIES_PER_RELEASE = 40;
const MAX_TITLE_LENGTH = 90;
const MAX_LINE_LENGTH = 200;
const MAX_FALLBACK_CHANGES = 12;

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const VERSION = /^\d+\.\d+\.\d+(?:-[a-z]+(?:\.\d+)*)?$/;
const PLACES: ReadonlyArray<MatterWhatsNewPlace> = ["mac", "iphone"];

// The release body carries the block as a code fence (matter/release-helpers.mjs). The updater
// reads some bodies as Markdown and some as the HTML GitHub made of them, which drops comments.
const MARKDOWN_BLOCK = /```matter-whats-new\s*\n([\s\S]*?)\n\s*```/;
const HTML_BLOCK =
  /<pre\b[^>]*\blang="matter-whats-new"[^>]*>\s*(?:<code\b[^>]*>)?([\s\S]*?)(?:<\/code>)?\s*<\/pre>/;

const unescapeHtml = (text: string) =>
  text
    .replace(/<[^>]*>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#(?:39|x27);/gi, "'")
    .replace(/&amp;/g, "&");

function plainText(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const text = value
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text === "" || text.length > maxLength ? null : text;
}

/** What a release says about itself. Its text is untrusted: anything out of shape is left out. */
export function parseMatterWhatsNew(
  body: string | null | undefined,
  version: string,
): ReadonlyArray<MatterWhatsNewEntry> {
  if (!body || !VERSION.test(version)) return [];
  const markdown = MARKDOWN_BLOCK.exec(body)?.[1];
  const html = markdown === undefined ? HTML_BLOCK.exec(body)?.[1] : undefined;
  const json = markdown ?? (html === undefined ? undefined : unescapeHtml(html));
  if (json === undefined) return [];
  let listed: unknown;
  try {
    listed = JSON.parse(json);
  } catch {
    return [];
  }
  if (!Array.isArray(listed)) return [];
  return listed.slice(0, MAX_ENTRIES_PER_RELEASE).flatMap((value: unknown) => {
    if (typeof value !== "object" || value === null) return [];
    const entry = value as Record<string, unknown>;
    const title = plainText(entry.title, MAX_TITLE_LENGTH);
    const line = plainText(entry.line, MAX_LINE_LENGTH);
    const places = Array.isArray(entry.where) ? entry.where : [];
    const where = PLACES.filter((place) => places.includes(place));
    if (typeof entry.slug !== "string" || !SLUG.test(entry.slug)) return [];
    if (title === null || where.length === 0) return [];
    return [
      {
        slug: entry.slug,
        version,
        title,
        ...(line === null ? {} : { line }),
        where,
        ...(entry.main === true ? { main: true as const } : {}),
        ...(entry.picture === true ? { picture: true as const } : {}),
      },
    ];
  });
}

/** Built here and never read from a release, so a release body cannot name another address. */
export const matterWhatsNewPictureUrl = (
  entry: Pick<MatterWhatsNewEntry, "slug" | "version">,
  theme: "light" | "dark",
) =>
  `https://raw.githubusercontent.com/${MATTER_REPOSITORY}/v${entry.version}/matter/whats-new/${entry.slug}-${theme}.webp`;

export interface MatterWhatsNewChange {
  readonly key: string;
  readonly title: string;
}

export interface MatterWhatsNew {
  /** The change the dialog leads with. */
  readonly main: MatterWhatsNewEntry | null;
  readonly changes: ReadonlyArray<MatterWhatsNewChange>;
}

export interface MatterReleaseNote {
  readonly items: ReadonlyArray<string>;
  readonly whatsNew?: ReadonlyArray<MatterWhatsNewEntry>;
}

/**
 * One list out of every release an update skips, newest first. A change named twice counts once.
 * Releases from before the entries have only their commit titles, used when no release has any.
 */
export function mergeMatterWhatsNew(
  notes: ReadonlyArray<MatterReleaseNote>,
  place: MatterWhatsNewPlace,
): MatterWhatsNew {
  const entries = new Map<string, MatterWhatsNewEntry>();
  for (const entry of notes.flatMap((note) => note.whatsNew ?? [])) {
    if (!entries.has(entry.slug)) entries.set(entry.slug, entry);
  }
  if (entries.size > 0) {
    const here = [...entries.values()].filter((entry) => entry.where.includes(place));
    const main = here.find((entry) => entry.main === true && entry.picture === true) ?? null;
    return {
      main,
      changes: here
        .filter((entry) => entry !== main)
        .map(({ slug, title }) => ({ key: slug, title })),
    };
  }
  const titles = new Set(
    notes
      .flatMap((note) => note.items)
      .map((item) => item.replaceAll("**", "").trim())
      // What came from upstream names builds, not changes. The word stays out of this source,
      // since copy rewriting would turn it into Matter's own name.
      .filter((item) => item !== "" && !/^(?:Brings in|Small changes under the hood)\b/.test(item))
      .filter((item) => place === "iphone" || !/\biP(?:hone|ad)\b/.test(item)),
  );
  return {
    main: null,
    changes: [...titles].slice(0, MAX_FALLBACK_CHANGES).map((title) => ({ key: title, title })),
  };
}
