import { asideMediaPathOfViewed } from "@t3tools/client-runtime/matter/aside";
import type { ViewedImage } from "@t3tools/client-runtime/work-log/presentation";
import { useGT } from "gt-react";
import { ImageOffIcon } from "lucide-react";
import { useEffect, useSyncExternalStore } from "react";

import { useMatterApiConfig } from "../../addons/matterApi";
import type { ExpandedImagePreview } from "../chat/ExpandedImagePreview";
import type { MatterHostMediaState } from "../chat/matterHostMedia.matter";
import { Spinner } from "../ui/spinner";
import {
  asideMediaState,
  getAsideMediaVersion,
  loadAsideMedia,
  subscribeAsideMedia,
} from "./asideMedia";
import { useAsideTranscript } from "./asideStore";

/** Aside's tool screenshots, read through the Aside media cache. */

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
  useSyncExternalStore(subscribeAsideMedia, getAsideMediaVersion, getAsideMediaVersion);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads each screenshot from the server once; the cache outlives the row
  useEffect(() => {
    if (config === null) return;
    for (const path of key.split("\n")) if (path !== "") loadAsideMedia(config, path);
  }, [config, key]);
  if (paths.length === 0) return null;
  const ready = paths.flatMap((path) => {
    const state = asideMediaState(path);
    return state._tag === "ready" ? [{ path, src: state.url, name: nameOf(path) }] : [];
  });
  return (
    <div className="flex flex-wrap items-start gap-2 px-0.5" data-image-gallery>
      {paths.map((path) => (
        <AsideToolImage
          key={path}
          path={path}
          state={asideMediaState(path)}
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
  readonly state: MatterHostMediaState;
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
