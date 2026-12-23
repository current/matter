import { type ArtifactRevision, prepareSourcePage } from "@t3tools/shared/matterArtifactReader";
import { assembleReaderPage, type ReaderParts } from "@t3tools/shared/matterArtifactReaderPage";
import * as Effect from "effect/Effect";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- A synchronous key for a map in memory.
import * as NodeCrypto from "node:crypto";
import type * as NodeWorkerThreads from "node:worker_threads";

// Reading a page takes milliseconds, but a few kilobytes of odd Markdown can keep the parser busy
// for minutes. It runs in a thread, so nothing else waits, and the limit is the processor time the
// page itself used: a busy computer makes a page slower, not worse.
const LIMIT_MS = 20_000;
const CHECK_MS = 50;
const IDLE_MS = 60_000;
const MAX_HEAP_MB = 1_024;
type Thread = NodeWorkerThreads.Worker;

let thread: Promise<Thread> | null = null;
let turn: Promise<unknown> = Promise.resolve();
let idle: NodeJS.Timeout | undefined;
/** Pages that ran out of time. Each visit to one would otherwise make the next page wait again. */
const tooSlow = new Set<string>();

const nextMessage = <A>(worker: Thread) =>
  new Promise<A>((resolve, reject) => {
    const onMessage = (message: A) => {
      worker.off("exit", onExit);
      resolve(message);
    };
    const onExit = () => {
      worker.off("message", onMessage);
      reject(new Error("The reader thread stopped."));
    };
    worker.once("message", onMessage).once("exit", onExit);
  });

async function start() {
  // In a build this holds the whole worker as text, so only a computer that shares pages loads it.
  const { startReaderThread } = await import("./readerPageThread.ts");
  const worker = startReaderThread({ resourceLimits: { maxOldGenerationSizeMb: MAX_HEAP_MB } });
  // An error, such as running out of memory, is always followed by the exit.
  worker.on("error", () => undefined).unref();
  await nextMessage(worker);
  return worker;
}
const forget = () => {
  thread = null;
};
const running = () => {
  thread ??= start();
  thread.catch(forget);
  return thread;
};

/** How many milliseconds the thread has worked since. Node before 22.19 only has the time that went by. */
async function stopwatch(worker: Thread) {
  if (typeof worker.cpuUsage !== "function") {
    const start = performance.now();
    return async () => performance.now() - start;
  }
  const before = await worker.cpuUsage();
  return async () => {
    const { user, system } = await worker.cpuUsage(before);
    return (user + system) / 1_000;
  };
}

async function prepare(worker: Thread, revision: ArtifactRevision, limit: number) {
  const worked = await stopwatch(worker);
  // oxlint-disable-next-line effecttsgo/global-timers -- It watches a thread, whatever clock the caller has.
  const check = setInterval(() => {
    worked().then(
      (milliseconds) => milliseconds > limit && void worker.terminate(),
      () => undefined,
    );
  }, CHECK_MS);
  try {
    const parts = nextMessage<ReaderParts<string>>(worker);
    worker.postMessage(revision, []);
    return await parts;
  } finally {
    clearInterval(check);
  }
}

export function prepareWithin(
  { kind, title, content, version, followLatest }: ArtifactRevision,
  limit = LIMIT_MS,
): Promise<ReaderParts<string>> {
  const revision = { kind, title, content, version, followLatest };
  const result = turn.then(async () => {
    const key = NodeCrypto.hash("sha256", `${kind}\n${title}\n${content}`);
    if (tooSlow.has(key)) return prepareSourcePage(revision);
    clearTimeout(idle);
    const worker = await running();
    try {
      return await prepare(worker, revision, limit);
    } catch {
      void worker.terminate();
      forget();
      if (tooSlow.size >= 1_000) tooSlow.clear();
      tooSlow.add(key);
      return prepareSourcePage(revision);
    } finally {
      // oxlint-disable-next-line effecttsgo/global-timers -- The thread outlives every caller.
      idle = setTimeout(() => {
        void thread?.then((worker) => worker.terminate());
        forget();
      }, IDLE_MS).unref();
    }
  });
  turn = result.catch(() => undefined);
  return result;
}

export const renderReaderPage = (revision: ArtifactRevision) =>
  Effect.map(
    Effect.promise(() => prepareWithin(revision)),
    (parts) => {
      const { pieces, csp } = assembleReaderPage(parts);
      return { html: pieces.join(""), csp };
    },
  );

export const readerResponse = (revision: ArtifactRevision) =>
  Effect.map(renderReaderPage(revision), ({ html, csp }) =>
    HttpServerResponse.text(html, {
      contentType: "text/html; charset=utf-8",
      headers: {
        "content-security-policy": csp,
        "referrer-policy": "no-referrer",
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        "x-robots-tag": "noindex, nofollow, noarchive",
      },
    }),
  );
