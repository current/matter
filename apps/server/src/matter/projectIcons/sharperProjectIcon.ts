import { routineSpan } from "@t3tools/shared/observability";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { isWithinRoot } from "../../workspace/KnownWorkspaces.ts";
import { ICON_HEADER_BYTES, iconPixels } from "./iconPixels.ts";

/** Fills the largest slot a client draws (44pt at 3x), so nothing larger is worth sending. */
const ENOUGH_PIXELS = 132;
const MANIFEST_BYTES = 64 * 1024;
const MAX_CANDIDATES = 48;
const ICON_FOLDERS = [".", "public", "web/public", "app", "src/app", "static", "web", "assets"];
const MANIFESTS = ["manifest.webmanifest", "site.webmanifest", "manifest.json"];
// Names tools give a project's own icon, with at most a size after them: not a dark, maskable or
// notification variant.
const ICON_NAME =
  /^(?:favicon|icon|logo|app-?icon|apple-(?:touch-)?icon|android-chrome)(?:-precomposed)?[-_@.]?(?:\d+(?:x\d+)?)?\.(?:png|svg|webp|ico)$/i;

const Manifest = Schema.fromJsonString(
  Schema.Struct({
    icons: Schema.Array(
      Schema.Struct({ src: Schema.String, purpose: Schema.optional(Schema.String) }),
    ),
  }),
);
const decodeManifest = Schema.decodeEffect(Manifest);

interface Measured {
  readonly file: string;
  readonly pixels: number;
  readonly vector: boolean;
}

/** An .ico carries sizes that decoders pick from differently, so it is enough only when alone. */
const isEnough = (icon: Measured) =>
  icon.vector || (icon.pixels >= ENOUGH_PIXELS && !/\.ico$/i.test(icon.file));

/** The best of a project's icons: the smallest bitmap that is enough, a vector, then the largest. */
function best(icons: ReadonlyArray<Measured>): Measured | undefined {
  const enough = icons.filter(isEnough);
  const bitmaps = enough.filter((icon) => !icon.vector).toSorted((a, b) => a.pixels - b.pixels);
  return bitmaps[0] ?? enough[0] ?? icons.toSorted((a, b) => b.pixels - a.pixels)[0];
}

/**
 * The icon to show for a project whose lookup by name found `found`: that one while it is large
 * enough, else the best its usual icon files and web manifests offer. It reads headers only, never
 * outside the project, and keeps `found` whenever it can't tell.
 */
export const sharperProjectIcon = Effect.fn("sharperProjectIcon", { attributes: routineSpan })(
  function* (projectCwd: string, found: string) {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    if (/\.(?:svg|icns)$/i.test(found)) return found;

    const readStart = (file: string, bytes: number) =>
      fileSystem.open(file, { flag: "r" }).pipe(
        Effect.flatMap((handle) => handle.readAlloc(bytes)),
        Effect.scoped,
        Effect.map(Option.getOrElse(() => new Uint8Array())),
      );
    const measure = Effect.fnUntraced(
      function* (file: string) {
        const size = iconPixels(yield* readStart(file, ICON_HEADER_BYTES));
        if (size === null) return null;
        return {
          file,
          pixels: Math.min(size.width, size.height),
          vector: size.vector,
          square: Math.max(size.width, size.height) <= Math.min(size.width, size.height) * 1.1,
        };
      },
      Effect.orElseSucceed(() => null),
    );

    const current = (yield* measure(found)) ?? { file: found, pixels: 0, vector: false };
    if (isEnough(current)) return found;

    const root = yield* fileSystem.realPath(projectCwd);
    const folders = [
      ...new Set([path.dirname(found), ...ICON_FOLDERS.map((name) => path.join(projectCwd, name))]),
    ];
    const named = yield* Effect.forEach(
      folders,
      (folder) =>
        Effect.gen(function* () {
          const names = yield* fileSystem.readDirectory(folder);
          const icons = names.filter((name) => ICON_NAME.test(name));
          const manifest = MANIFESTS.find((name) => names.includes(name));
          const declared =
            manifest === undefined
              ? []
              : yield* readStart(path.join(folder, manifest), MANIFEST_BYTES).pipe(
                  Effect.flatMap((bytes) => decodeManifest(new TextDecoder().decode(bytes))),
                  Effect.map(({ icons: entries }) =>
                    entries
                      .filter(({ purpose }) => purpose === undefined || /\bany\b/.test(purpose))
                      .map(({ src }) => src.split(/[?#]/, 1)[0]!)
                      .filter((src) => src !== "" && !/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(src)),
                  ),
                  Effect.orElseSucceed(() => []),
                );
          return [...icons, ...declared].map((name) => path.join(folder, name));
        }).pipe(Effect.orElseSucceed((): Array<string> => [])),
      { concurrency: 4 },
    );
    const others = yield* Effect.forEach(
      [...new Set(named.flat())].filter((file) => file !== found).slice(0, MAX_CANDIDATES),
      (file) =>
        fileSystem.realPath(file).pipe(
          Effect.flatMap((real) =>
            isWithinRoot(path, real, root) ? measure(file) : Effect.succeed(null),
          ),
          Effect.orElseSucceed(() => null),
        ),
      { concurrency: 8 },
    );
    const chosen = best([
      current,
      ...others.filter((icon) => icon !== null).filter((icon) => icon.square),
    ]);
    return chosen !== undefined && (isEnough(chosen) || chosen.pixels > current.pixels)
      ? chosen.file
      : found;
  },
);
