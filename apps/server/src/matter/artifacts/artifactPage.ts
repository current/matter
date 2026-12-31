import {
  exceedsMatterArtifactLimit,
  MATTER_ARTIFACT_MAX_BYTES,
  type MatterBotArtifact,
} from "@t3tools/contracts/matterBotArtifacts";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { foldArtifactMedia, unfoldArtifactMedia } from "@t3tools/shared/matterArtifactMedia";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { makeIsServerInternalPath } from "../../auth/serverInternalPaths.ts";
import { inlineLocalImages, MEDIA_RULES, readPageFile } from "../../htmlRender/HtmlRender.ts";
import { ServerConfig } from "../../config.ts";
import { threadWorkspaceRoot } from "../../project/threadWorkspaceRoot.ts";
import { isWithinRoot } from "../../workspace/KnownWorkspaces.ts";

/**
 * Whose files a page may be made from. `any` is what html_render allows a full-access chat; a bot
 * has folders of its own, and a chat that asks before it reads has none.
 */
export type ArtifactFiles = "any" | { readonly folders: readonly string[] };

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });
const denied = (message: string) =>
  new OrchestratorMcpFailure({ code: "capability_denied", message });

/** The page to save: read from `path` if one is named, with its local pictures and sound inside. */
export const artifactPage = Effect.fn("artifactPage")(function* (
  input: {
    readonly kind: MatterBotArtifact["kind"];
    readonly content?: string | undefined;
    readonly path?: string | undefined;
  },
  files: ArtifactFiles,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const isServerInternalPath = yield* makeIsServerInternalPath;
  const { kind } = input;
  if ((input.content === undefined) === (input.path === undefined))
    return yield* invalid("Pass exactly one of content or path.");
  const isPage = kind === "html" || kind === "react";
  if (input.path !== undefined && kind !== "html")
    return yield* invalid("path takes an html page. Pass content for other kinds.");

  const folders = files === "any" ? [] : files.folders;
  const localFiles = files === "any" || folders.length > 0;
  const where = folders.length
    ? `This bot can use files in ${folders.join(" or ")}.`
    : "Only full-access chats may name local files. Pass content, with files as data: URIs.";
  if (input.path !== undefined && !localFiles) return yield* denied(where);

  const roots = yield* Effect.forEach(folders, (folder) =>
    fileSystem.realPath(folder).pipe(Effect.option),
  ).pipe(Effect.map((all) => all.flatMap(Option.toArray)));
  const inFolders = (realPath: string) => roots.some((root) => isWithinRoot(path, realPath, root));
  const explain = (message: string) => invalid(folders.length ? `${message} ${where}` : message);

  const source =
    input.path === undefined
      ? input.content!
      : yield* readPageFile(input.path, files === "any" ? undefined : inFolders).pipe(
          Effect.mapError((error) =>
            error._tag === "HtmlRenderFileTooLargeError"
              ? invalid(error.message)
              : explain(error.message.replace("pass html instead", "pass content instead")),
          ),
        );
  if (!isPage) return source;

  const resolve = Effect.fnUntraced(function* (named: string) {
    const real = yield* fileSystem.realPath(named).pipe(Effect.option);
    if (Option.isNone(real) || (yield* isServerInternalPath(real.value))) return undefined;
    if (files === "any") return real.value;
    // A second hard link could bring a file from outside in under another name.
    const info = yield* fileSystem.stat(real.value).pipe(Effect.option);
    const links = Option.flatMap(info, ({ nlink }) => nlink);
    return inFolders(real.value) && Option.getOrElse(links, () => 1n) === 1n
      ? real.value
      : undefined;
  });
  const { html, missing } = yield* inlineLocalImages(source, localFiles, {
    ...MEDIA_RULES,
    resolve,
  }).pipe(
    Effect.mapError((error) =>
      error._tag === "HtmlRenderLocalImagesDeniedError"
        ? denied(`This page names local files: ${error.paths.join(", ")}. ${where}`)
        : invalid(error.message),
    ),
  );
  if (missing.length)
    return yield* explain(
      `These local files could not be read as pictures, sound or video: ${missing.join(", ")}.`,
    );
  if (html !== source) {
    const unsupported = /["'(]data:image\/(avif|svg|bmp|x-icon)/i.exec(html)?.[1];
    if (unsupported && !source.includes(`data:image/${unsupported}`))
      return yield* invalid(
        `Pages can't show ${unsupported} pictures. Use PNG, JPEG, GIF or WebP, or an inline <svg>.`,
      );
  }
  if (exceedsMatterArtifactLimit(html)) {
    const size = (Buffer.byteLength(html) / 1024 / 1024).toFixed(1);
    return yield* invalid(
      Buffer.byteLength(html) > MATTER_ARTIFACT_MAX_BYTES
        ? `The page is ${size} MB with its pictures and sound. The limit is 3 MB. Use smaller files.`
        : "The page's own text is over 256 KB. Make it shorter.",
    );
  }
  return html;
});

/** The folders a bot's pages may come from: its Documents, and where it works if it may read there. */
export const botArtifactFiles = Effect.fn("botArtifactFiles")(function* (
  botId: string,
  thread: Pick<OrchestrationV2ThreadShell, "id" | "runtimeMode"> | undefined,
) {
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig;
  const workspace =
    thread?.runtimeMode === "full-access" ? yield* threadWorkspaceRoot(thread.id) : undefined;
  return {
    folders: [
      path.join(stateDir, "matter-bot-desktops", botId, "Documents"),
      ...(workspace ? [workspace] : []),
    ],
  } satisfies ArtifactFiles;
});

/** What an agent reads: its own markup, with each inline file as a short name it can keep. */
export const foldPage = <A extends { readonly content: string }>(artifact: A): A => ({
  ...artifact,
  content: foldArtifactMedia(artifact.content).text,
});

/** Puts back the files a page names, from the newest saved version that has them. */
export const unfoldPage = Effect.fn("unfoldPage")(function* <E>(
  text: string,
  newest: number,
  read: (version: number) => Effect.Effect<{ readonly content: string }, E>,
) {
  const files = new Map<string, string>();
  let page = unfoldArtifactMedia(text, files);
  for (let version = newest; page.missing.length > 0 && version > 0; version--) {
    const saved = foldArtifactMedia((yield* read(version)).content);
    for (const [name, file] of saved.files) files.set(name, file);
    page = unfoldArtifactMedia(text, files);
  }
  if (page.missing.length)
    return yield* invalid(
      `No saved version of this artifact holds ${page.missing.join(", ")}. Read it again, or name a local file.`,
    );
  return page.content;
});
