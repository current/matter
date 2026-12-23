import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { symlinksSupported } from "@t3tools/shared/testing/symlinks";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as ServerConfig from "../../config.ts";
import { artifactPage, foldPage, unfoldPage, type ArtifactFiles } from "./artifactPage.ts";

const layer = ServerConfig.layerTest(process.cwd(), { prefix: "matter-artifact-page-" }).pipe(
  Layer.provideMerge(NodeServices.layer),
);
const png = Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), Buffer.alloc(2_000, 7)]);
const mp3 = Buffer.concat([Buffer.from("ID3"), Buffer.alloc(2_000, 9)]);

const setup = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
  const own = path.join(root, "own");
  const other = path.join(root, "other");
  const file = Effect.fnUntraced(function* (name: string, bytes: Uint8Array | string) {
    const target = path.join(root, name);
    yield* fs.makeDirectory(path.dirname(target), { recursive: true });
    yield* fs.writeFile(target, Buffer.from(bytes));
    return target;
  });
  yield* file("own/a.png", png);
  yield* file("other/a.png", png);
  const refused = (
    input: Partial<Parameters<typeof artifactPage>[0]>,
    files: ArtifactFiles = { folders: [own] },
  ) => artifactPage({ kind: "html", ...input }, files).pipe(Effect.flip);
  return { fs, path, own, other, file, refused };
});

it.effect("makes a page from a file, with its local pictures and sound inside", () =>
  Effect.gen(function* () {
    const { own, file } = yield* setup;
    yield* file("own/hi.mp3", mp3);
    const body = `<img src="${own}/a.png"><audio src="${own}/hi.mp3"></audio>`;
    const page = yield* file("own/page.html", `<!doctype html>${body}`);
    const data = [
      `src="data:image/png;base64,${png.toString("base64")}"`,
      `src="data:audio/mpeg;base64,${mp3.toString("base64")}"`,
    ];
    for (const files of ["any", { folders: [own] }] as const) {
      const saved = yield* artifactPage({ kind: "html", path: page }, files);
      for (const src of data) expect(saved).toContain(src);
      const jsx = yield* artifactPage(
        { kind: "react", content: `export default () => <main>${body}</main>` },
        files,
      );
      for (const src of data) expect(jsx).toContain(src);

      // An agent reads names, and an update that keeps them keeps the files.
      const read = foldPage({ content: saved }).content;
      expect(read).toMatch(/src="matter-file:image\/png;[0-9a-f]{14}"/);
      expect(read.length).toBeLessThan(300);
      const versions = [saved, "<!doctype html><p>Gone</p>"];
      const load = (version: number) => Effect.succeed({ content: versions[version - 1]! });
      expect(yield* unfoldPage(read, 2, load)).toBe(saved);
      const lost = yield* unfoldPage(read, 0, load).pipe(Effect.flip);
      expect(lost.message).toContain("No saved version");
    }
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("reads nothing for a chat that asks first, and only a bot's own folders for a bot", () =>
  Effect.gen(function* () {
    const { fs, own, other, file, refused } = yield* setup;
    const { stateDir, secretsDir } = yield* ServerConfig.ServerConfig;
    const outside = yield* file("other/page.html", "<!doctype html><p>Private</p>");
    const inside = yield* file("own/page.html", "<!doctype html><p>Mine</p>");
    const none = { folders: [] };
    expect((yield* refused({ path: inside }, none)).code).toBe("capability_denied");
    expect((yield* refused({ content: `<img src="${own}/a.png">` }, none)).code).toBe(
      "capability_denied",
    );

    const tries = [outside, `${own}/../other/page.html`, `file://${outside}`];
    const pictures = [`${other}/a.png`, `${own}/../other/a.png`];
    if (symlinksSupported) {
      yield* fs.symlink(outside, `${own}/link.html`);
      yield* fs.symlink(other, `${own}/linked`);
      yield* fs.symlink(`${other}/a.png`, `${own}/link.png`);
      tries.push(`${own}/link.html`, `${own}/linked/page.html`);
      pictures.push(`${own}/link.png`, `${own}/linked/a.png`);
    }
    yield* fs.link(outside, `${own}/hard.html`);
    yield* fs.link(`${other}/a.png`, `${own}/hard.png`);
    for (const path of [...tries, `${own}/hard.html`])
      expect((yield* refused({ path })).message).toContain(own);
    for (const src of [...pictures, `${own}/hard.png`])
      expect((yield* refused({ content: `<img src="${src}">` })).message).toContain(own);

    // The host's own secrets stay out of every page, full access or not.
    yield* fs.makeDirectory(secretsDir, { recursive: true });
    yield* fs.writeFile(`${secretsDir}/a.png`, png);
    yield* fs.writeFileString(`${secretsDir}/a.html`, "<!doctype html>secret");
    for (const files of ["any", { folders: [stateDir] }] as const) {
      yield* refused({ path: `${secretsDir}/a.html` }, files);
      yield* refused({ content: `<img src="${secretsDir}/a.png">` }, files);
    }
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("judges files by their bytes, and says what a page can't hold", () =>
  Effect.gen(function* () {
    const { own, file, refused } = yield* setup;
    const said = (input: Parameters<typeof refused>[0]) =>
      refused(input, "any").pipe(Effect.map((error) => error.message));
    yield* file("own/env.png", "API_KEY=1");
    yield* file("own/env.mp3", Buffer.from("\ufeffAPI_KEY=1", "utf16le"));
    yield* file("own/env.html", "API_KEY=1");
    yield* file("own/v.svg", "<svg><script>1</script></svg>");
    yield* file("own/big.png", Buffer.concat([png, Buffer.alloc(2_500_000)]));
    expect(yield* said({ content: `<img src="${own}/env.png">` })).toContain("could not be read");
    expect(yield* said({ content: `<audio src="${own}/env.mp3">` })).toContain("could not be read");
    expect(yield* said({ path: `${own}/env.html` })).toContain("not a readable HTML document");
    expect(yield* said({ content: `<img src="${own}/v.svg">` })).toContain("can't show svg");
    expect(yield* said({ content: `<img src="${own}/big.png">` })).toContain("The limit is 3 MB");
    expect(yield* said({ kind: "doc", path: `${own}/env.html` })).toContain("html page");
    expect(yield* said({})).toContain("exactly one");
    // A document may quote a path. Only a page's own markup loads one.
    const doc = `![Plan](${own}/a.png)`;
    expect(yield* artifactPage({ kind: "doc", content: doc }, { folders: [] })).toBe(doc);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);
