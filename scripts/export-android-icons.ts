#!/usr/bin/env node

// Android masks a 72dp safe area inside 108dp; full-bleed backgrounds and a separate wordmark avoid double silhouettes/cropping.

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import sharp from "sharp";

const ADAPTIVE_CANVAS = 432;
const OUTPUT_DIRECTORY = "apps/mobile/assets";

export class AndroidIconRenderError extends Schema.TaggedError<AndroidIconRenderError>()(
  "AndroidIconRenderError",
  { layer: Schema.String, cause: Schema.Defect() },
) {}

const render = (layer: string, svg: string, size: number) =>
  Effect.tryPromise({
    try: () => sharp(Buffer.from(svg), { density: 144 }).resize(size, size).png().toBuffer(),
    catch: (cause) => new AndroidIconRenderError({ layer, cause }),
  });

const exportAndroidIcons = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = path.resolve(import.meta.dirname, "..");
  const foreground = yield* fs.readFileString(
    path.join(root, "assets/nightly/app-icon.icon/Assets/dark.svg"),
  );
  const template = yield* fs.readFileString(
    path.join(root, "apps/mobile/assets/widget/T3Mark.svg"),
  );
  // Pad the silhouette inside Android's adaptive safe circle. Notifications use the full square.
  const square = (svg: string, inset: number) =>
    svg.replace(
      /<svg[^>]+>/,
      `<svg xmlns="http://www.w3.org/2000/svg" width="432" height="432" viewBox="${-32 - inset} ${-inset} ${712 + 2 * inset} ${712 + 2 * inset}">`,
    );
  const artwork = yield* render("foreground", square(foreground, 330), ADAPTIVE_CANVAS);
  const background = yield* render(
    "background",
    '<svg xmlns="http://www.w3.org/2000/svg" width="432" height="432"><defs><linearGradient id="ink" x2="0" y2="1"><stop stop-color="#1b1b1c"/><stop offset="1" stop-color="#030304"/></linearGradient></defs><rect width="432" height="432" fill="url(#ink)"/></svg>',
    ADAPTIVE_CANVAS,
  );
  const outputs = [
    ["android-icon-foreground.png", artwork],
    ["android-icon-mark.png", yield* render("monochrome", square(template, 330), ADAPTIVE_CANVAS)],
    ["android-notification-icon.png", yield* render("notification", square(template, 0), 96)],
    ["android-icon-background-dev.png", background],
    ["android-icon-background-nightly.png", background],
  ] as const;
  for (const [name, contents] of outputs) {
    yield* fs.writeFile(path.join(root, OUTPUT_DIRECTORY, name), contents);
    yield* Console.log(`wrote ${OUTPUT_DIRECTORY}/${name}`);
  }
  yield* fs.writeFile(
    path.join(
      root,
      "apps/mobile-nitro/android/app/src/main/res/drawable-nodpi/ic_launcher_foreground.png",
    ),
    artwork,
  );
});

if (import.meta.main) {
  exportAndroidIcons.pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
}
