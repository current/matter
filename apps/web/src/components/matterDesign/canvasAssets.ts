import type { CanvasAsset } from "@t3tools/contracts/matterDesign/canvasLibrary";
import { useEffect, useState } from "react";
import {
  acquireAssetUrl,
  designFontFamily,
  designFontMap,
  isDesignFontRegistered,
  registerDesignFont,
  releaseAssetUrl,
  type DesignRenderContext,
  type LoadedCanvasAsset,
} from "./lib/designCanvas";
import { useCanvasCache } from "./canvasWorkCache";
import { ensureMatterDesignApi, type MatterDesignApi } from "./lib/matterDesignApi";

/** Base64 bytes by SHA-256. Content-addressed, so an entry never goes stale. */
const loaded = new Map<string, { data: Promise<string>; bytes: number }>();
const MAX_CACHED_BYTES = 64 * 1024 * 1024;

function evict() {
  let total = 0;
  for (const entry of loaded.values()) total += entry.bytes;
  for (const [hash, entry] of loaded) {
    if (total <= MAX_CACHED_BYTES) break;
    loaded.delete(hash);
    total -= entry.bytes;
  }
}

/** One asset's bytes, fetched once per content hash and shared by every work that has it. */
function loadCanvasAsset(
  workId: string,
  asset: CanvasAsset,
  api: Pick<MatterDesignApi, "getAsset"> = ensureMatterDesignApi(),
): Promise<LoadedCanvasAsset> {
  let entry = loaded.get(asset.sha256);
  if (entry) {
    // Most recently used last, so eviction drops the oldest.
    loaded.delete(asset.sha256);
  } else {
    const data = api.getAsset({ workId, assetId: asset.id }).then((result) => {
      if (result.sha256 !== asset.sha256) throw new Error("Canvas asset changed.");
      return result.data;
    });
    entry = { data, bytes: asset.sizeBytes };
    const current = entry;
    data.catch(() => {
      if (loaded.get(asset.sha256) === current) loaded.delete(asset.sha256);
    });
  }
  loaded.set(asset.sha256, entry);
  evict();
  return entry.data.then((data) => ({ ...asset, data }));
}

/** Every asset that could be loaded; a missing one renders as absent, as before. */
export async function loadCanvasAssets(
  workId: string,
  assets: readonly CanvasAsset[] | undefined,
  api: Pick<MatterDesignApi, "getAsset"> = ensureMatterDesignApi(),
): Promise<LoadedCanvasAsset[]> {
  const settled = await Promise.allSettled(
    (assets ?? []).map((asset) => loadCanvasAsset(workId, asset, api)),
  );
  return settled.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
}

/** Blob URLs for a work's images; the resolver changes once the images have loaded. */
export function useCanvasAssetUrls(workId: string, assets: readonly CanvasAsset[] | undefined) {
  const { api } = useCanvasCache();
  const images = (assets ?? []).filter((asset) => asset.mimeType !== "font/woff2");
  const [urls, setUrls] = useState<ReadonlyMap<string, string>>(() => new Map());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads asset bytes from the host and owns their blob URLs.
  useEffect(() => {
    let active = true;
    const acquired: CanvasAsset[] = [];
    void loadCanvasAssets(workId, images, api).then((ready) => {
      if (!active) return;
      const next = new Map<string, string>();
      for (const asset of ready) {
        next.set(asset.id, acquireAssetUrl(asset));
        acquired.push(asset);
      }
      // An unchanged set keeps the resolver, so frames are not rewritten for nothing.
      setUrls((current) =>
        current.size === next.size && [...next].every(([id, url]) => current.get(id) === url)
          ? current
          : next,
      );
    });
    return () => {
      active = false;
      acquired.forEach(releaseAssetUrl);
    };
  }, [api, images, workId]);
  return (id: string) => urls.get(id) ?? null;
}

/** The design-name mapping of a work's fonts; each face registers once its bytes arrive. */
export function useCanvasFonts(workId: string, assets: readonly CanvasAsset[] | undefined) {
  const { api } = useCanvasCache();
  const fonts = designFontMap(assets ?? []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers font faces with the document once their bytes arrive.
  useEffect(() => {
    for (const asset of assets ?? []) {
      if (asset.mimeType !== "font/woff2") continue;
      const family = fonts.get(designFontFamily(asset).toLowerCase())!;
      if (!isDesignFontRegistered(asset, family))
        void loadCanvasAsset(workId, asset, api).then(
          (loaded) => registerDesignFont(loaded, family),
          () => {
            /* A font that cannot load falls back to the next family in the stack. */
          },
        );
    }
  }, [api, assets, fonts, workId]);
  return fonts;
}

/**
 * What a thumbnail outside the editor (a chat turn card) needs to draw a work's frames as the
 * canvas does: its fonts registered and named, its images as URLs.
 */
export function useCanvasPreviewContext(
  workId: string,
  assets: readonly CanvasAsset[] | undefined,
  /** The work's token declarations; a library summary's preview already carries them. */
  tokens: DesignRenderContext["tokens"] = "",
): DesignRenderContext {
  const fonts = useCanvasFonts(workId, assets);
  const assetUrl = useCanvasAssetUrls(workId, assets);
  return { fonts, assetUrl, tokens };
}
