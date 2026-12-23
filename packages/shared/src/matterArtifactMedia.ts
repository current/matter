/** Media a page may play: inline, in a format browsers play as a plain file. No SVG, no streams. */
const PLAYABLE = {
  audio: /^data:audio\/(?:mpeg|mp3|mp4|x-m4a|aac|wav|x-wav|ogg);base64,[a-z0-9+/=\s]+$/i,
  video: /^data:video\/(?:mp4|webm);base64,[a-z0-9+/=\s]+$/i,
} as const;

export const isArtifactPlayer = (tag: string): tag is keyof typeof PLAYABLE =>
  tag === "audio" || tag === "video";

export const isPlayableArtifactMedia = (tag: keyof typeof PLAYABLE, src: string) =>
  PLAYABLE[tag].test(src);

const INLINE_MEDIA = /data:(?:image|audio|video)\/[\w.+-]{1,64};base64,[A-Za-z0-9+/]{1024,}={0,2}/g;

/**
 * Takes the long inline files out of a page, so parsing it, and the limits on its text, see only
 * what someone wrote. `restore` puts them back; base64 needs no escaping anywhere in a page.
 */
export function liftArtifactMedia(content: string) {
  const files: string[] = [];
  let mark = "matter-media-";
  while (content.includes(mark)) mark += "x-";
  const text = content.replace(INLINE_MEDIA, (file) => `${mark}${files.push(file) - 1};`);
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
