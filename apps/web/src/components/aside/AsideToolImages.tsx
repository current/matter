import { asideMediaPathOfViewed } from "@t3tools/client-runtime/matter/aside";
import type { ViewedImage } from "@t3tools/client-runtime/work-log/presentation";
import { useGT } from "gt-react";
import { ImageOffIcon } from "lucide-react";
import { useEffect, useSyncExternalStore } from "react";

import { fetchAsideMedia } from "../../addons/asideApi";
import { type MatterApiConfig, useMatterApiConfig } from "../../addons/matterApi";
import type { ExpandedImagePreview } from "../chat/ExpandedImagePreview";
import { Spinner } from "../ui/spinner";
import { asideErrorText, useAsideTranscript } from "./asideStore";

/**
 * Aside's tool screenshots, read with the connection's credentials (an `<img>` can't send them)
 * and kept as object URLs, so a lightbox outlives the row that opened it.
 */

type MediaState =
  | { readonly _tag: "loading" }
  | { readonly _tag: "ready"; readonly url: string }
  | { readonly _tag: "failed"; readonly error: string };

const CACHE_LIMIT = 120;
const media = new Map<string, MediaState>();
const listeners = new Set<() => void>();
let version = 0;
const getVersion = () => version;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function settle(path: string, state: MediaState) {
  media.set(path, state);
  // Oldest first: a long chat keeps only its newest screenshots in memory.
  while (media.size > CACHE_LIMIT) {
    const [oldest, value] = media.entries().next().value!;
    if (value._tag === "ready") URL.revokeObjectURL(value.url);
    media.delete(oldest);
  }
  version += 1;
  for (const listener of listeners) listener();
}

function load(config: MatterApiConfig, path: string) {
  if (media.has(path)) return;
  media.set(path, { _tag: "loading" });
  fetchAsideMedia(config, path).then(
    (blob) => settle(path, { _tag: "ready", url: URL.createObjectURL(blob) }),
    (cause: unknown) => settle(path, { _tag: "failed", error: asideErrorText(cause) }),
  );
}

const nameOf = (path: string) => decodeURIComponent(path.split("/").at(-1) ?? path);

export function AsideToolImages({
  sessionId,
  images,
  onImageExpand,
}: {
  readonly sessionId: string;
  readonly images: ReadonlyArray<ViewedImage>;
  readonly onImageExpand: (preview: ExpandedImagePreview) => void;
}) {
  const config = useMatterApiConfig();
  const stored = useAsideTranscript(sessionId).images;
  // A row carries its first screenshot; the transcript lists every one its tool took.
  const paths = [
    ...new Set(
      images.flatMap((image) => {
        const path = image.pending ? null : asideMediaPathOfViewed(image.path);
        if (path === null) return [];
        const itemId = stored.find((entry) => entry.path === path)?.itemId;
        const all = stored.filter((entry) => entry.itemId === itemId).map((entry) => entry.path);
        return all.length > 0 ? all : [path];
      }),
    ),
  ].filter((path) => asideMediaPathOfViewed(path) !== null);
  const key = paths.join("\n");
  useSyncExternalStore(subscribe, getVersion, getVersion);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads each screenshot from the server once; the cache outlives the row
  useEffect(() => {
    if (config === null) return;
    for (const path of key.split("\n")) if (path !== "") load(config, path);
  }, [config, key]);
  if (paths.length === 0) return null;
  const ready = paths.flatMap((path) => {
    const state = media.get(path);
    return state?._tag === "ready" ? [{ path, src: state.url, name: nameOf(path) }] : [];
  });
  return (
    <div className="flex flex-wrap items-start gap-2 px-0.5" data-image-gallery>
      {paths.map((path) => (
        <AsideToolImage
          key={path}
          path={path}
          state={media.get(path) ?? { _tag: "loading" }}
          onExpand={() => {
            const index = ready.findIndex((image) => image.path === path);
            if (index === -1) return;
            onImageExpand({
              images: ready.map(({ src, name }) => ({ src, name })),
              index,
            });
          }}
        />
      ))}
    </div>
  );
}

function AsideToolImage({
  path,
  state,
  onExpand,
}: {
  readonly path: string;
  readonly state: MediaState;
  readonly onExpand: () => void;
}) {
  const gt = useGT();
  const name = nameOf(path);
  if (state._tag === "ready") {
    return (
      <button
        type="button"
        className="overflow-hidden rounded-lg border border-border/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        aria-label={gt`Expand ${{ name }}`}
        onClick={onExpand}
      >
        <img src={state.url} alt={name} className="block max-h-40 max-w-full object-contain" />
      </button>
    );
  }
  return (
    <span className="flex h-24 w-36 items-center justify-center rounded-lg border border-border/60 text-muted-foreground">
      {state._tag === "loading" ? (
        <Spinner size="sm" aria-label={gt`Loading screenshot`} />
      ) : (
        <ImageOffIcon
          aria-label={gt`Screenshot unavailable: ${{ error: state.error }}`}
          className="size-4"
        />
      )}
    </span>
  );
}
