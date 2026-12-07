// @effect-diagnostics globalFetch:off globalFetchInEffect:off globalDate:off -- A watch is one plain conditional GET.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

const WATCH_TIMEOUT_MS = 15_000;
const WATCH_MAX_BYTES = 2 * 1024 * 1024;

export interface WatchRequest {
  readonly url: string;
  readonly etag: string | null;
  readonly lastModified: string | null;
}

export type WatchResponse =
  | { readonly status: "not_modified" }
  | {
      readonly status: "ok";
      readonly body: string;
      readonly contentType: string;
      readonly etag: string | null;
      readonly lastModified: string | null;
    }
  | {
      readonly status: "error";
      readonly message: string;
      /** From Retry-After, when the server asked to wait. */
      readonly retryAfterMs?: number;
    };

function retryAfter(header: string | null): number | undefined {
  if (header === null) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const at = Date.parse(header);
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : undefined;
}

async function readBounded(response: Response): Promise<string | null> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > WATCH_MAX_BYTES) {
    await response.body?.cancel();
    return null;
  }
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > WATCH_MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

const fetchWatch = (request: WatchRequest): Effect.Effect<WatchResponse> =>
  Effect.promise(async (): Promise<WatchResponse> => {
    try {
      const response = await fetch(request.url, {
        headers: {
          "user-agent": "Matter routine watch (+https://github.com/current/matter)",
          accept: "text/html,application/json;q=0.9,*/*;q=0.8",
          ...(request.etag ? { "if-none-match": request.etag } : {}),
          ...(request.lastModified ? { "if-modified-since": request.lastModified } : {}),
        },
        redirect: "follow",
        signal: AbortSignal.timeout(WATCH_TIMEOUT_MS),
      });
      if (response.status === 304) {
        await response.body?.cancel();
        return { status: "not_modified" };
      }
      if (!response.ok) {
        await response.body?.cancel();
        const wait = retryAfter(response.headers.get("retry-after"));
        return {
          status: "error",
          message: `The page answered ${response.status}.`,
          ...(wait === undefined ? {} : { retryAfterMs: wait }),
        };
      }
      const body = await readBounded(response);
      if (body === null) return { status: "error", message: "The page is over 2 MB." };
      return {
        status: "ok",
        body,
        contentType: response.headers.get("content-type") ?? "",
        etag: response.headers.get("etag"),
        lastModified: response.headers.get("last-modified"),
      };
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      return {
        status: "error",
        message:
          name === "TimeoutError" || name === "AbortError"
            ? "The page took over 15 seconds to answer."
            : "Could not reach the page.",
      };
    }
  });

/** Swapped in tests so no check touches the network. */
export class MatterRoutineWatchFetch extends Context.Reference<
  (request: WatchRequest) => Effect.Effect<WatchResponse>
>("t3/matter/bots/MatterRoutineWatchFetch", { defaultValue: () => fetchWatch }) {}
