// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- Promise-based workspace scan with a wall-clock budget.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import {
  CANVAS_MAX_TOKENS,
  type CanvasProjectTokenFormat,
  type CanvasProjectTokenReport,
  type CanvasTokenKind,
  type CanvasTokenOperation,
  type CanvasWork,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import {
  designTokenCycles,
  designTokenModes,
  designWorkTokens,
  designVariableReferences,
  inferDesignTokenKind,
} from "@t3tools/shared/matterDesign/designCanvasTokens";

import { parseIgnoreFile, type IgnoreFile } from "../../workspace/IgnorePatterns.ts";
import type { makeCanvasLibraryStore } from "./canvasLibraryStore.ts";
import { sanitizeCanvasTokenValue } from "./canvasTokens.ts";
import {
  parseCssTokens,
  parseDtcgTokens,
  parseTailwindConfigTokens,
  type ProjectToken,
} from "./projectTokenParsers.ts";
import { readAuthorizedFileBytes } from "./readAuthorizedFileBytes.ts";

/** Bounds of one scan: files read, bytes read, folders walked, how deep, and how long. */
const PROJECT_TOKEN_LIMITS = {
  files: 40,
  fileBytes: 512 * 1024,
  totalBytes: 4 * 1024 * 1024,
  entries: 5000,
  depth: 5,
  timeoutMs: 5000,
};

const SKIPPED_FOLDERS = new Set([
  "node_modules",
  "bower_components",
  "vendor",
  "dist",
  "build",
  "out",
  "output",
  "coverage",
  "target",
  "tmp",
  "temp",
  "Pods",
  "DerivedData",
  "storybook-static",
]);
const KNOWN_CSS = new Set([
  "globals.css",
  "global.css",
  "app.css",
  "index.css",
  "main.css",
  "style.css",
  "styles.css",
  "tailwind.css",
  "theme.css",
  "tokens.css",
  "variables.css",
  "vars.css",
  "base.css",
  "colors.css",
]);
const STYLE_FOLDERS = new Set([
  "styles",
  "style",
  "css",
  "theme",
  "themes",
  "tokens",
  "design-tokens",
]);
const TAILWIND_CONFIG = /^tailwind\.config\.(?:js|ts|cjs|mjs|cts|mts)$/;
const DTCG_FILE = /^(?:design-)?tokens\.json$|\.tokens\.json$/;

type Candidate = {
  path: string;
  depth: number;
  kind: "css" | "tailwind-v3" | "dtcg";
  known: boolean;
};

function classify(relative: string): Omit<Candidate, "path" | "depth"> | null {
  const name = NodePath.posix.basename(relative);
  const folders = relative.split("/").slice(0, -1);
  if (TAILWIND_CONFIG.test(name)) return { kind: "tailwind-v3", known: true };
  if (DTCG_FILE.test(name)) return { kind: "dtcg", known: true };
  if (
    name.endsWith(".json") &&
    folders.some((folder) => folder === "tokens" || folder === "design-tokens")
  )
    return { kind: "dtcg", known: false };
  if (!name.endsWith(".css")) return null;
  if (KNOWN_CSS.has(name)) return { kind: "css", known: true };
  return folders.some((folder) => STYLE_FOLDERS.has(folder)) ? { kind: "css", known: false } : null;
}

/** The project's root `.gitignore` and `.ignore`: what they ignore is never read. */
async function ignoreFiles(root: string): Promise<IgnoreFile[]> {
  const files: IgnoreFile[] = [];
  for (const name of [".gitignore", ".ignore"]) {
    const bytes = await readAuthorizedFileBytes(
      NodePath.join(root, name),
      root,
      [root],
      256 * 1024,
    );
    if (bytes) files.push(parseIgnoreFile(bytes.toString("utf8")));
  }
  return files;
}

/** Candidate files, nearest first, walking folders breadth-first and never through a link. */
async function findCandidates(root: string, deadline: number, signal?: AbortSignal) {
  const ignores = await ignoreFiles(root);
  const ignored = (relative: string, folder: boolean) =>
    ignores.some((file) => file.decide(relative, folder) === "ignored");
  const found: Candidate[] = [];
  let entries = 0;
  let queue: Array<{ path: string; depth: number }> = [{ path: "", depth: 0 }];
  while (queue.length > 0 && entries < PROJECT_TOKEN_LIMITS.entries) {
    const next: typeof queue = [];
    for (const folder of queue) {
      if (Date.now() > deadline || signal?.aborted) return { found, complete: false };
      const items = await NodeFSP.readdir(NodePath.join(root, folder.path), {
        withFileTypes: true,
      }).catch(() => []);
      for (const item of items) {
        if (++entries > PROJECT_TOKEN_LIMITS.entries) break;
        const relative = folder.path ? `${folder.path}/${item.name}` : item.name;
        if (item.isDirectory()) {
          if (
            item.name.startsWith(".") ||
            SKIPPED_FOLDERS.has(item.name) ||
            folder.depth + 1 >= PROJECT_TOKEN_LIMITS.depth ||
            ignored(relative, true)
          )
            continue;
          next.push({ path: relative, depth: folder.depth + 1 });
        } else if (item.isFile() && !ignored(relative, false)) {
          const kind = classify(relative);
          if (kind) found.push({ path: relative, depth: folder.depth, ...kind });
        }
      }
    }
    queue = next;
  }
  return { found, complete: entries <= PROJECT_TOKEN_LIMITS.entries };
}

export type ProjectTokenScan = {
  tokens: Array<{
    name: string;
    value: string;
    modes: Record<string, string>;
    kind?: CanvasTokenKind;
    description?: string;
  }>;
  sources: CanvasProjectTokenReport["sources"];
  /** Files read, for the "no design system found" answer. */
  checked: string[];
  /** Why the scan stopped early, if it did. */
  stopped: string | null;
};

/**
 * Reads the design system of the project at `root`: CSS custom properties, Tailwind v4
 * `@theme`, a Tailwind v3 config (as text) and DTCG token files. Read-only and bounded by
 * `PROJECT_TOKEN_LIMITS`; the first definition of a name wins.
 */
async function scanProjectTokens(root: string, signal?: AbortSignal): Promise<ProjectTokenScan> {
  const deadline = Date.now() + PROJECT_TOKEN_LIMITS.timeoutMs;
  const realRoot = await NodeFSP.realpath(root).catch(() => null);
  if (!realRoot) throw new Error("The project folder is not available on this machine.");
  const { found, complete } = await findCandidates(realRoot, deadline, signal);
  const ranked = found.toSorted(
    (a, b) =>
      Number(b.known) - Number(a.known) || a.depth - b.depth || a.path.localeCompare(b.path),
  );
  let stopped: string | null = complete
    ? null
    : "the project is large; only part of it was searched";
  if (ranked.length > PROJECT_TOKEN_LIMITS.files)
    stopped = `only the first ${PROJECT_TOKEN_LIMITS.files} style files were read`;
  const byName = new Map<string, ProjectTokenScan["tokens"][number]>();
  const sources: Array<ProjectTokenScan["sources"][number]> = [];
  const checked: string[] = [];
  let bytesRead = 0;
  for (const candidate of ranked.slice(0, PROJECT_TOKEN_LIMITS.files)) {
    if (Date.now() > deadline || signal?.aborted) {
      stopped = `stopped after ${PROJECT_TOKEN_LIMITS.timeoutMs / 1000} s`;
      break;
    }
    const bytes = await readAuthorizedFileBytes(
      NodePath.join(realRoot, candidate.path),
      realRoot,
      [realRoot],
      PROJECT_TOKEN_LIMITS.fileBytes,
    );
    if (!bytes) continue;
    bytesRead += bytes.length;
    if (bytesRead > PROJECT_TOKEN_LIMITS.totalBytes) {
      stopped = "the style files are too large to read in full";
      break;
    }
    checked.push(candidate.path);
    const text = bytes.toString("utf8");
    const parsed: ProjectToken[] =
      candidate.kind === "css"
        ? parseCssTokens(text)
        : candidate.kind === "tailwind-v3"
          ? parseTailwindConfigTokens(text)
          : text.includes("$value")
            ? parseDtcgTokens(text)
            : [];
    const counts = new Map<CanvasProjectTokenFormat, number>();
    for (const token of parsed) {
      const entry = byName.get(token.name);
      if (token.theme !== "light") {
        if (entry && entry.modes[token.theme] === undefined) entry.modes[token.theme] = token.value;
        else continue;
      } else if (!entry) {
        byName.set(token.name, {
          name: token.name,
          value: token.value,
          modes: {},
          ...(token.kind ? { kind: token.kind } : {}),
          ...(token.description ? { description: token.description } : {}),
        });
      } else continue;
      counts.set(token.format, (counts.get(token.format) ?? 0) + 1);
    }
    for (const [format, tokens] of counts)
      if (sources.length < 50) sources.push({ path: candidate.path, format, tokens });
  }
  return { tokens: [...byName.values()], sources, checked, stopped };
}

/** `222.2 47.4% 11.2%`: shadcn-style colour channels, a colour only inside `hsl()`. */
const HSL_CHANNELS = /^-?[\d.]+(?:deg)?\s+[\d.]+%\s+[\d.]+%(?:\s*\/\s*[\d.]+%?)?$/;

/**
 * Imports the project's design system into a work: creates tokens it lacks, updates the ones
 * it has, and leaves the others. Values that fail the token rules, and aliases of names the
 * project does not define, are skipped and reported.
 */
export async function importProjectTokens(input: {
  store: ReturnType<typeof makeCanvasLibraryStore>;
  workId: string;
  root: string;
  authorize?: (() => Promise<void>) | undefined;
  signal?: AbortSignal | undefined;
}): Promise<{ work: CanvasWork; report: CanvasProjectTokenReport }> {
  const current = await input.store.get(input.workId);
  const defaultMode = designTokenModes(current)[0]!.id;
  const scan = await scanProjectTokens(input.root, input.signal);
  const skipped: CanvasProjectTokenReport["skipped"][number][] = [];
  const skip = (name: string, reason: string) => {
    if (skipped.length < 50) skipped.push({ name, reason: reason.slice(0, 500) });
  };
  const candidates = scan.tokens.flatMap((token) => {
    try {
      const value = sanitizeCanvasTokenValue(token.name, token.value);
      const modes = Object.fromEntries(
        Object.entries(token.modes)
          .filter(([mode]) => mode !== defaultMode)
          .map(([mode, item]) => [mode, sanitizeCanvasTokenValue(token.name, item)]),
      );
      const channels = HSL_CHANNELS.test(value);
      return [
        {
          ...token,
          value,
          modes,
          kind: channels
            ? ("other" as const)
            : (token.kind ?? inferDesignTokenKind(token.name, value)),
          ...(channels && !token.description
            ? { description: `HSL channels: use hsl(var(${token.name}))` }
            : {}),
        },
      ];
    } catch (error) {
      skip(token.name, error instanceof Error ? error.message : "invalid value");
      return [];
    }
  });
  // Keep only tokens whose aliases resolve, repeating until nothing more drops out.
  const existing = new Set(designWorkTokens(current).map((token) => token.name));
  let kept = candidates;
  for (let changed = true; changed;) {
    const names = new Set([...existing, ...kept.map((token) => token.name)]);
    const next = kept.filter((token) => {
      const missing = [token.value, ...Object.values(token.modes)]
        .flatMap(designVariableReferences)
        .find((name) => !names.has(name));
      if (missing) skip(token.name, `aliases ${missing}, which the project does not define here`);
      return !missing;
    });
    changed = next.length !== kept.length;
    kept = next;
  }
  const looped = new Set(designTokenCycles(kept.map((token) => ({ ...token, kind: token.kind }))));
  for (const name of looped) skip(name, "aliases itself through other tokens");
  kept = kept.filter((token) => !looped.has(token.name));
  const room =
    CANVAS_MAX_TOKENS -
    (current.tokens ?? []).filter((own) => !kept.some((token) => token.name === own.name)).length;
  if (kept.length > room) {
    for (const token of kept.slice(room))
      skip(token.name, `a work holds at most ${CANVAS_MAX_TOKENS} tokens`);
    kept = kept.slice(0, room);
  }
  const before = new Map((current.tokens ?? []).map((token) => [token.name, token]));
  const created: string[] = [];
  const updated: string[] = [];
  let unchanged = 0;
  const operations: CanvasTokenOperation[] = kept.flatMap((token): CanvasTokenOperation[] => {
    const previous = before.get(token.name);
    // Modes the project leaves out keep their values here: the work may have its own modes.
    const modes = token.modes;
    if (
      previous &&
      previous.value === token.value &&
      Object.entries(token.modes).every(([mode, item]) => previous.modes?.[mode] === item) &&
      (token.description === undefined || previous.description === token.description)
    ) {
      unchanged++;
      return [];
    }
    (previous ? updated : created).push(token.name);
    return [
      {
        type: "set",
        name: token.name,
        value: token.value,
        ...(Object.keys(modes).length > 0 ? { modes } : {}),
        ...(previous ? {} : { kind: token.kind }),
        ...(token.description === undefined ? {} : { description: token.description }),
      },
    ];
  });
  const found = kept.length;
  const where = scan.sources.map((source) => source.path).join(", ");
  const message =
    scan.tokens.length === 0
      ? `No design system found in this project${scan.checked.length > 0 ? ` (checked ${scan.checked.slice(0, 8).join(", ")}${scan.checked.length > 8 ? ", …" : ""})` : ": no globals.css, Tailwind config or token files"}${scan.stopped ? `; ${scan.stopped}` : ""}. Nothing was imported.`
      : `Imported ${found} token${found === 1 ? "" : "s"} from ${where}: ${created.length} new, ${updated.length} updated, ${unchanged} unchanged${skipped.length > 0 ? `, ${skipped.length} skipped` : ""}${scan.stopped ? `; ${scan.stopped}` : ""}.`;
  const known = new Set(designTokenModes(current).map((mode) => mode.id));
  const newModes = [
    ...new Set(
      kept.flatMap((token) => Object.keys(token.modes)).filter((mode) => !known.has(mode)),
    ),
  ];
  const modeOperations: CanvasTokenOperation[] = newModes.map((mode) => ({
    type: "add_mode",
    mode,
  }));
  const work =
    operations.length > 0
      ? await input.store.setTokens(
          { workId: input.workId, operations: [...modeOperations, ...operations] },
          input.authorize,
        )
      : current;
  return {
    work,
    report: {
      found,
      created,
      updated,
      unchanged,
      skipped,
      sources: scan.sources,
      message: message.slice(0, 500),
    },
  };
}
