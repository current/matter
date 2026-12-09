import { asideFileNameOfPath, isAsideFilePath } from "@t3tools/client-runtime/matter/aside";

import { fetchAsideMedia } from "../../addons/asideApi";
import type { MatterApiConfig } from "../../addons/matterApi";
import type { MatterHostMediaSource, MatterHostMediaState } from "../chat/matterHostMedia.matter";
import { asideErrorText } from "./asideStore";

/**
 * Images behind the Aside routes (tool screenshots, files an answer embeds), read with the
 * connection's credentials (an `<img>` can't send them) and kept as object URLs, so a lightbox
 * outlives the row that opened it.
 */

const CACHE_LIMIT = 120;
const LOADING: MatterHostMediaState = { _tag: "loading" };
const media = new Map<string, MatterHostMediaState>();
const listeners = new Set<() => void>();
let version = 0;

export const getAsideMediaVersion = () => version;

export function subscribeAsideMedia(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function settle(path: string, state: MatterHostMediaState) {
  media.set(path, state);
  // Oldest first: a long chat keeps only its newest images in memory.
  while (media.size > CACHE_LIMIT) {
    const [oldest, value] = media.entries().next().value!;
    if (value._tag === "ready") URL.revokeObjectURL(value.url);
    media.delete(oldest);
  }
  version += 1;
  for (const listener of listeners) listener();
}

export function loadAsideMedia(config: MatterApiConfig, path: string) {
  const known = media.get(path);
  if (known !== undefined && known._tag !== "failed") return;
  // A retry shows as loading at once rather than keeping the failure up until it settles.
  if (known === undefined) media.set(path, LOADING);
  else settle(path, LOADING);
  fetchAsideMedia(config, path).then(
    (blob) => settle(path, { _tag: "ready", url: URL.createObjectURL(blob) }),
    (cause: unknown) => settle(path, { _tag: "failed", error: asideErrorText(cause) }),
  );
}

export const asideMediaState = (path: string): MatterHostMediaState => media.get(path) ?? LOADING;

/** Saves a file an answer links, under its own name. */
async function downloadAsideFile(config: MatterApiConfig, path: string) {
  const url = URL.createObjectURL(await fetchAsideMedia(config, path));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = asideFileNameOfPath(path);
  anchor.click();
  // Browsers start the download stream before letting go of the URL.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const sources = new WeakMap<MatterApiConfig, MatterHostMediaSource>();

/** What markdown in an Aside chat reads its answers' files through; one per connection. */
export function asideHostMediaSource(config: MatterApiConfig): MatterHostMediaSource {
  const known = sources.get(config);
  if (known !== undefined) return known;
  const source: MatterHostMediaSource = {
    serves: isAsideFilePath,
    subscribe: subscribeAsideMedia,
    state: asideMediaState,
    load: (path) => loadAsideMedia(config, path),
    download: (path) => downloadAsideFile(config, path),
    fileName: asideFileNameOfPath,
  };
  sources.set(config, source);
  return source;
}
