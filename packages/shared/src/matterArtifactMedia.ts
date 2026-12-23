import { matterArtifactFiles } from "@t3tools/contracts/matterBotArtifacts";

/** Media a page may play: inline, in a format browsers play as a plain file. No SVG, no streams. */
const PLAYABLE = {
  audio: /^data:audio\/(?:mpeg|mp3|mp4|x-m4a|aac|wav|x-wav|ogg);base64,/i,
  video: /^data:video\/(?:mp4|webm);base64,/i,
} as const;

export const isArtifactPlayer = (tag: string): tag is keyof typeof PLAYABLE =>
  tag === "audio" || tag === "video";

export function isPlayableArtifactMedia(tag: keyof typeof PLAYABLE, src: string) {
  const start = PLAYABLE[tag].exec(src)?.[0].length;
  return start !== undefined && start < src.length && !/[^a-z0-9+/=\s]/i.test(src.slice(start));
}

function replaceFiles(content: string, name: (file: string, type: string) => string) {
  const parts: string[] = [];
  let at = 0;
  for (const { start, end, type } of matterArtifactFiles(content)) {
    parts.push(content.slice(at, start), name(content.slice(start, end), type));
    at = end;
  }
  return at ? parts.join("") + content.slice(at) : content;
}

/**
 * Takes the long inline files out of a page, so parsing it, and the limits on its text, see only
 * what someone wrote. `restore` puts them back; base64 needs no escaping anywhere in a page.
 */
export function liftArtifactMedia(content: string) {
  const files: string[] = [];
  // Nothing written before now can hold it.
  const mark = `matter-media-${Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => byte.toString(16).padStart(2, "0")).join("")}-`;
  const text = replaceFiles(content, (file) => `${mark}${files.push(file) - 1};`);
  const marks = new RegExp(`${mark}(\\d+);`, "g");
  return {
    text,
    restore: (value: string) =>
      files.length ? value.replace(marks, (whole, index) => files[Number(index)] ?? whole) : value,
    /** How long `value` gets once restored. A list can repeat one file in every row. */
    restoredLength: (value: string) =>
      [...value.matchAll(marks)].reduce(
        (total, [, index]) => total + (files[Number(index)]?.length ?? 0),
        value.length,
      ),
  };
}

// cyrb53: tells a page's files apart, nothing more.
function fingerprint(text: string) {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(16).padStart(14, "0");
}

const NAMED_FILE = /matter-file:(?:image|audio|video)\/[\w.+-]{1,64};[0-9a-f]{14}/g;

/**
 * The page as people and agents read and edit it: each long inline file is a short name that stays
 * the same between versions. `unfoldArtifactMedia` turns the names back into the files.
 */
export function foldArtifactMedia(content: string) {
  const files = new Map<string, string>();
  const text = replaceFiles(content, (file, type) => {
    const name = `matter-file:${type};${fingerprint(file)}`;
    files.set(name, file);
    return name;
  });
  return { text, files };
}

export function unfoldArtifactMedia(text: string, files: ReadonlyMap<string, string>) {
  const missing = new Set<string>();
  const content = text.replace(NAMED_FILE, (name) => {
    const file = files.get(name);
    if (file === undefined) missing.add(name);
    return file ?? name;
  });
  return { content, missing: [...missing] };
}

/**
 * A source field's view of a page: names in place of its files. It remembers every file it has
 * shown, so one that is cut and pasted back later is still there.
 */
export function artifactSourceView() {
  const files = new Map<string, string>();
  let shown = { content: "", text: "" };
  return {
    show(content: string) {
      if (content !== shown.content) {
        const folded = foldArtifactMedia(content);
        for (const [name, file] of folded.files) files.set(name, file);
        shown = { content, text: folded.text };
      }
      return shown.text;
    },
    edited: (text: string) => unfoldArtifactMedia(text, files).content,
  };
}
