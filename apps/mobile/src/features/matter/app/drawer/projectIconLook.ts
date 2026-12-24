import * as Base64 from "effect/encoding/Base64";
import * as Result from "effect/Result";
import { useEffect, useState } from "react";

import { decodePng } from "../../../../lib/matterPng";
import { type IconGround, iconGround, isVectorIcon } from "./projectIconSource";

export interface ProjectIconLook {
  readonly pixels: number;
  readonly ground: IconGround;
}

/** Null where the icon could not be decoded. */
type Read = ProjectIconLook | null;

const NO_GROUND: IconGround = { color: null, light: false };
const VECTOR: ProjectIconLook = { pixels: Number.POSITIVE_INFINITY, ground: NO_GROUND };
/** Enough to tell an icon's edge from what is drawn on it. */
const MAX_SAMPLE = 48;

// Kept for the launch, so a row that mounts again draws its icon at once.
const looks = new Map<string, ProjectIconLook>();
const reading = new Map<string, Promise<Read>>();

async function sampleGround(image: import("expo-image").ImageRef): Promise<IconGround> {
  const [{ ImageManipulator, SaveFormat }, { File }] = await Promise.all([
    import("expo-image-manipulator"),
    import("expo-file-system"),
  ]);
  const context = ImageManipulator.manipulate(image);
  // A small icon is read as it is: scaling shifts the colours along its edge.
  if (Math.max(image.width, image.height) > MAX_SAMPLE) {
    context.resize({ width: MAX_SAMPLE, height: MAX_SAMPLE });
  }
  const sample = await context.renderAsync();
  try {
    const saved = await sample.saveAsync({ format: SaveFormat.PNG, base64: true });
    new File(saved.uri).delete();
    const bytes = Base64.decode(saved.base64 ?? "");
    const pixels = Result.isSuccess(bytes) ? decodePng(bytes.success) : null;
    return pixels === null ? NO_GROUND : iconGround(pixels);
  } finally {
    sample.release();
  }
}

async function readLook(url: string): Promise<Read> {
  const { Image } = await import("expo-image");
  const image = await Image.loadAsync(url).catch(() => null);
  if (image === null) return null;
  try {
    const ground = await sampleGround(image).catch(() => NO_GROUND);
    return { pixels: Math.min(image.width, image.height), ground };
  } finally {
    image.release();
  }
}

/** How a project's icon can be drawn: undefined while it is read, null where it can't be shown. */
export function useProjectIconLook(key: string | null, url: string | null): Read | undefined {
  // In state, since a memoized render would not see the map change.
  const [read, setRead] = useState<{ readonly key: string; readonly look: Read } | null>(null);
  const known: Read | undefined =
    key === null || url === null
      ? null
      : isVectorIcon(url)
        ? VECTOR
        : read?.key === key
          ? read.look
          : looks.get(key);
  const unread = known === undefined;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the native decoder reads the icon outside React
  useEffect(() => {
    if (!unread || key === null || url === null) return;
    let gone = false;
    let task = reading.get(key);
    if (task === undefined) {
      task = readLook(url).finally(() => reading.delete(key));
      reading.set(key, task);
    }
    void task.then((look) => {
      if (look !== null) looks.set(key, look);
      if (!gone) setRead({ key, look });
    });
    return () => {
      gone = true;
    };
  }, [unread, key, url]);
  return known;
}
