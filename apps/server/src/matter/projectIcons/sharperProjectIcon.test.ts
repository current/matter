import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { sharperProjectIcon } from "./sharperProjectIcon.ts";

function png(size: number, height = size): Uint8Array {
  const bytes = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(bytes);
  bytes.write("IHDR", 12, "ascii");
  bytes.writeUInt32BE(size, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}
const ico = (...sizes: ReadonlyArray<number>) =>
  Buffer.concat([
    Buffer.from([0, 0, 1, 0, sizes.length, 0]),
    ...sizes.map((size) => Buffer.from([size % 256, size % 256, ...Array(14).fill(0)])),
  ]);
const text = (value: string) => new TextEncoder().encode(value);

const pick = Effect.fnUntraced(function* (
  files: Readonly<Record<string, Uint8Array>>,
  found: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "matter-project-icon-" });
  for (const [name, bytes] of Object.entries(files)) {
    yield* fileSystem.makeDirectory(path.dirname(path.join(cwd, name)), { recursive: true });
    yield* fileSystem.writeFile(path.join(cwd, name), bytes);
  }
  return path.relative(cwd, yield* sharperProjectIcon(cwd, path.join(cwd, found)));
});

it.layer(NodeServices.layer)("sharperProjectIcon", (it) => {
  it.effect("takes the smallest icon that fills a slot over a small one", () =>
    Effect.gen(function* () {
      const files = {
        "public/favicon.ico": ico(16, 32),
        "public/favicon-32x32.png": png(32),
        "public/icon-512x512.png": png(512),
        "public/apple-touch-icon.png": png(180),
        "public/apple-touch-icon-dark.png": png(144),
        "public/logo.png": png(900, 160),
      };
      expect(yield* pick(files, "public/favicon.ico")).toBe("public/apple-touch-icon.png");
      expect(yield* pick({ ...files, "favicon.png": png(256) }, "favicon.png")).toBe("favicon.png");
    }),
  );

  it.effect("reads the web manifest, and takes a vector or the largest where none fills", () =>
    Effect.gen(function* () {
      const manifest = text(
        JSON.stringify({
          icons: [
            { src: "/brand/mask.png", purpose: "maskable" },
            { src: "/brand/mark.png?v=2", sizes: "192x192" },
          ],
        }),
      );
      expect(
        yield* pick(
          {
            "app/favicon.ico": ico(32),
            "public/site.webmanifest": manifest,
            "public/brand/mask.png": png(144),
            "public/brand/mark.png": png(192),
          },
          "app/favicon.ico",
        ),
      ).toBe("public/brand/mark.png");
      const small = { "favicon.ico": ico(16), "assets/icon.png": png(64) };
      expect(yield* pick(small, "favicon.ico")).toBe("assets/icon.png");
      expect(
        yield* pick(
          { ...small, "public/icon.svg": text('<svg viewBox="0 0 24 24"/>') },
          "favicon.ico",
        ),
      ).toBe("public/icon.svg");
    }),
  );

  it.effect("never leaves the project, and keeps an icon it can't better", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const outside = yield* fileSystem.makeTempDirectoryScoped({ prefix: "matter-icon-outside-" });
      yield* fileSystem.writeFile(path.join(outside, "icon.png"), png(512));
      const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "matter-project-icon-" });
      const found = path.join(cwd, "favicon.png");
      yield* fileSystem.writeFile(found, png(32));
      yield* fileSystem.symlink(path.join(outside, "icon.png"), path.join(cwd, "icon.png"));
      yield* fileSystem.writeFile(
        path.join(cwd, "manifest.json"),
        text(JSON.stringify({ icons: [{ src: `../${path.basename(outside)}/icon.png` }] })),
      );
      expect(yield* sharperProjectIcon(cwd, found)).toBe(found);
      expect(yield* pick({ "favicon.ico": text("?") }, "favicon.ico")).toBe("favicon.ico");
    }),
  );
});
