// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers -- A local file store and Playwright capture beside the bot's browser.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import {
  MATTER_BOT_COMPUTER_STEP_KINDS,
  MATTER_BOT_COMPUTER_STEP_LIMIT,
  MATTER_BOT_COMPUTER_STEP_RETENTION_DAYS,
  MatterBotComputerStep,
  isMatterBotControlStep,
  type MatterBotComputerFrame,
  type MatterBotComputerStepKind,
} from "@t3tools/contracts/matterBotComputerSteps";
import * as Schema from "effect/Schema";
import type { Frame, Page } from "playwright-core";

import { isNewerStateFile, readableEntries } from "../../stateFile.ts";
import { writeFileDurably } from "../../writeFileDurably.ts";

const STEP_FRAME_BYTES = 48 * 1024 * 1024;
const RETENTION_MS = MATTER_BOT_COMPUTER_STEP_RETENTION_DAYS * 24 * 60 * 60_000;
const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
export const isStepId = (value: string) => uuid.test(value);

export const isBrowserStepKind = (kind: string): kind is MatterBotComputerStepKind =>
  (MATTER_BOT_COMPUTER_STEP_KINDS as readonly string[]).includes(kind) &&
  !isMatterBotControlStep(kind as MatterBotComputerStepKind);

/** Raw session ids never reach the disk: control steps keep only a digest. */
export const sessionDigest = (session: string) =>
  NodeCrypto.createHash("sha256").update(session).digest("hex");

const { by: _by, ...publicFields } = MatterBotComputerStep.fields;
const StoredStep = Schema.Struct({
  ...publicFields,
  controller: Schema.optionalKey(Schema.String),
  bytes: Schema.optionalKey(Schema.Number),
});
export type StoredStep = typeof StoredStep.Type;
const decodeIndex = Schema.decodeUnknownSync(
  Schema.Struct({ version: Schema.Literal(1), steps: Schema.Array(StoredStep) }),
);
const indexEntries = { key: "steps", decode: Schema.decodeUnknownSync(StoredStep) };

const missing = (error: unknown) =>
  error instanceof Error && "code" in error && error.code === "ENOENT";

export interface StepQuery {
  readonly threadId?: string | undefined;
  readonly since?: number | undefined;
  readonly until?: number | undefined;
  readonly kinds?: ReadonlySet<"browser" | "control"> | undefined;
  readonly limit: number;
}

export function botStepFrames(
  stateDir: string,
  now: () => number,
  limits = { steps: MATTER_BOT_COMPUTER_STEP_LIMIT, bytes: STEP_FRAME_BYTES },
) {
  const root = NodePath.join(stateDir, "matter-bot-frames");
  const queues = new Map<string, Promise<unknown>>();
  const directory = (botId: string) => {
    if (!isStepId(botId)) throw new Error("Invalid bot id.");
    const dir = NodePath.join(root, botId.toLowerCase());
    if (NodePath.dirname(dir) !== root) throw new Error("Invalid bot id.");
    return dir;
  };
  // Every read and write of a bot's trail runs in order, so pruning never races a new frame.
  const serial = <A>(botId: string, work: (dir: string) => Promise<A>): Promise<A> => {
    let dir: string;
    try {
      dir = directory(botId);
    } catch (error) {
      return Promise.reject(error);
    }
    const previous = queues.get(dir) ?? Promise.resolve();
    const next = previous.then(
      () => work(dir),
      () => work(dir),
    );
    const settled = next.then(
      () => undefined,
      () => undefined,
    );
    queues.set(dir, settled);
    void settled.then(() => {
      if (queues.get(dir) === settled) queues.delete(dir);
    });
    return next;
  };
  const load = async (dir: string) => {
    const file = NodePath.join(dir, "index.json");
    let raw: string;
    try {
      raw = await NodeFSP.readFile(file, "utf8");
    } catch (error) {
      if (missing(error)) return [];
      throw error;
    }
    if (isNewerStateFile(raw)) throw new Error("A newer version of Matter saved these steps.");
    try {
      return [...decodeIndex(readableEntries(JSON.parse(raw), indexEntries).json).steps];
    } catch {
      await NodeFSP.rename(file, `${file}.corrupt-${NodeCrypto.randomUUID()}`);
      return [];
    }
  };
  const save = (dir: string, steps: readonly StoredStep[]) =>
    writeFileDurably(NodePath.join(dir, "index.json"), JSON.stringify({ version: 1, steps }));
  const retained = (steps: readonly StoredStep[]) => {
    const oldest = now() - RETENTION_MS;
    const kept: StoredStep[] = [];
    let bytes = 0;
    for (const step of steps.toReversed()) {
      const at = Date.parse(step.at);
      if (!(at >= oldest) || kept.length >= limits.steps) break;
      bytes += step.bytes ?? 0;
      if (bytes > limits.bytes) break;
      kept.push(step);
    }
    return kept.reverse();
  };
  // Deletes frames of dropped steps, plus any left by a crash or a corrupt index.
  const sweep = async (dir: string, steps: readonly StoredStep[]) => {
    const keep = new Set(steps.map((step) => `${step.id}.jpg`));
    const names = await NodeFSP.readdir(dir).catch(() => []);
    await Promise.all(
      names
        .filter((name) => name.endsWith(".jpg") && !keep.has(name))
        .map((name) => NodeFSP.rm(NodePath.join(dir, name), { force: true })),
    );
  };
  const pruned = async (dir: string) => {
    const steps = await load(dir);
    const kept = retained(steps);
    if (kept.length !== steps.length) {
      await save(dir, kept);
      await sweep(dir, kept);
    }
    return kept;
  };
  return {
    add: (
      botId: string,
      step: Omit<StoredStep, "id" | "bytes" | "frame">,
      capture: { readonly frame: MatterBotComputerFrame; readonly jpeg?: Uint8Array | undefined },
    ) =>
      serial(botId, async (dir) => {
        await NodeFSP.mkdir(dir, { recursive: true, mode: 0o700 });
        const id = NodeCrypto.randomUUID();
        const jpeg = capture.frame === "saved" ? capture.jpeg : undefined;
        if (jpeg)
          await NodeFSP.writeFile(NodePath.join(dir, `${id}.jpg`), jpeg, {
            mode: 0o600,
            flush: true,
          });
        const entry: StoredStep = {
          ...step,
          id,
          frame: jpeg ? "saved" : capture.frame === "saved" ? "none" : capture.frame,
          ...(jpeg ? { bytes: jpeg.byteLength } : {}),
        };
        const steps = await load(dir);
        // Captures finish out of order. Keep the trail ordered by when each step settled.
        const at = Date.parse(entry.at);
        let index = steps.length;
        while (index > 0 && Date.parse(steps[index - 1]!.at) > at) index--;
        steps.splice(index, 0, entry);
        const kept = retained(steps);
        await save(dir, kept);
        await sweep(dir, kept);
        return entry;
      }),
    list: (botId: string, query: StepQuery) =>
      serial(botId, async (dir) => {
        const matches = (await pruned(dir)).filter((step) => {
          const at = Date.parse(step.at);
          const control = isMatterBotControlStep(step.kind);
          return (
            (query.since === undefined || at >= query.since) &&
            (query.until === undefined || at <= query.until) &&
            (!query.kinds || query.kinds.has(control ? "control" : "browser")) &&
            (query.threadId === undefined || control || step.threadId === query.threadId)
          );
        });
        return matches.slice(Math.max(0, matches.length - query.limit));
      }),
    frame: (botId: string, stepId: string) =>
      isStepId(stepId)
        ? serial(botId, async (dir) => {
            const step = (await pruned(dir)).find((entry) => entry.id === stepId.toLowerCase());
            if (step?.frame !== "saved") return null;
            return NodeFSP.readFile(NodePath.join(dir, `${step.id}.jpg`)).catch((error) => {
              if (missing(error)) return null;
              throw error;
            });
          })
        : Promise.resolve(null),
  };
}
export type BotStepFrames = ReturnType<typeof botStepFrames>;

async function within<T>(work: Promise<T>, timeout: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Timed out.")), timeout);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const SECURE_AUTOCOMPLETE = [
  "current-password",
  "new-password",
  "one-time-code",
  "cc-number",
  "cc-csc",
  "cc-exp",
];
// Playwright's engine pierces open shadow roots and decides `:visible` in its own world.
const secureFields = [
  'input[type="password" i]',
  ...SECURE_AUTOCOMPLETE.map((token) => `input[autocomplete*="${token}" i]`),
]
  .map((selector) => `${selector}:visible`)
  .join(",");
const focusedSecure = `(() => {
  let field = document.activeElement;
  while (field && field.shadowRoot && field.shadowRoot.activeElement) field = field.shadowRoot.activeElement;
  if (!field || field.tagName !== "INPUT") return false;
  const type = String(field.getAttribute("type") || "").toLowerCase();
  const auto = String(field.getAttribute("autocomplete") || "").toLowerCase();
  return type === "password" || ${JSON.stringify(SECURE_AUTOCOMPLETE)}.some((token) => auto.includes(token));
})()`;

const frameSecure = async (frame: Frame) => {
  const [visible, focused] = await Promise.all([
    frame.locator(secureFields).count(),
    frame.evaluate<unknown>(focusedSecure),
  ]);
  return visible !== 0 || focused !== false;
};

/**
 * True when any frame shows a password, one-time code or card field, or one has focus. A check
 * that fails or runs out of time counts as secure: a frame is kept only when every frame says no.
 */
async function showsSecureField(page: Page, timeout = 1_500) {
  try {
    const results = await within(Promise.all(page.frames().map(frameSecure)), timeout);
    return results.some(Boolean);
  } catch {
    return true;
  }
}

export const webHost = (address: string) => {
  const url = URL.parse(address);
  return url && (url.protocol === "http:" || url.protocol === "https:") ? url.hostname : null;
};

export interface StepCapture {
  readonly host: string | null;
  readonly frame: MatterBotComputerFrame;
  readonly jpeg?: Uint8Array;
  readonly viewport?: { readonly width: number; readonly height: number };
}

/** One JPEG of the visible viewport, about `width` pixels wide, or why there is none. */
export async function captureStep(page: Page, width: number): Promise<StepCapture> {
  let host: string | null = null;
  let viewport: StepCapture["viewport"];
  let detach = () => {};
  try {
    host = webHost(page.url());
    // Browser pages (settings, saved passwords) and local documents are never captured.
    if (!host || page.isClosed()) return { host, frame: "none" };
    const session = await within(page.context().newCDPSession(page), 2_000);
    detach = () => void session.detach().catch(() => undefined);
    const { cssVisualViewport: view } = await within(session.send("Page.getLayoutMetrics"), 2_000);
    viewport = { width: Math.round(view.clientWidth), height: Math.round(view.clientHeight) };
    if (await showsSecureField(page)) return { host, frame: "secure", viewport };
    const { data } = await within(
      session.send("Page.captureScreenshot", {
        format: "jpeg",
        quality: 60,
        clip: {
          x: view.pageX,
          y: view.pageY,
          width: view.clientWidth,
          height: view.clientHeight,
          scale: Math.min(1, width / view.clientWidth),
        },
      }),
      3_000,
    );
    // A field can appear, or the page can change, while the image is taken.
    if (await showsSecureField(page)) return { host, frame: "secure", viewport };
    if (webHost(page.url()) !== host) return { host, frame: "none", viewport };
    return { host, frame: "saved", jpeg: Buffer.from(data, "base64"), viewport };
  } catch {
    return { host, frame: "none", ...(viewport ? { viewport } : {}) };
  } finally {
    detach();
  }
}
