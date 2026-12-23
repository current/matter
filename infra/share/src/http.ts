import { concatBytes } from "@t3tools/shared/matterHostedPage";
import type { HostedPageRefusal } from "@t3tools/shared/matterShareHost";

const HEADERS = {
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex, nofollow, noarchive",
  "x-frame-options": "DENY",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
  "permissions-policy":
    "accelerometer=(), camera=(), display-capture=(), geolocation=(), gyroscope=(), hid=(), microphone=(), midi=(), payment=(), publickey-credentials-get=(), serial=(), usb=()",
  "strict-transport-security": "max-age=31536000",
} as const;

export const html = (body: string | ReadableStream<Uint8Array>, csp: string, status = 200) =>
  new Response(body, {
    status,
    headers: {
      ...HEADERS,
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": csp,
    },
  });

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...HEADERS, "content-type": "application/json" },
  });

const STATUS: Record<HostedPageRefusal, number> = {
  invalid: 400,
  sign_in: 401,
  not_yours: 403,
  disabled: 403,
  stale: 409,
  ended: 410,
  too_large: 413,
  too_often: 429,
  full: 507,
};
export const refuse = (error: HostedPageRefusal) => json({ error }, STATUS[error]);

// Uploads still arriving share this Worker's 128 MB with the pages visitors are reading. Only what is
// here counts, not what a sender says will come, and one account can't take the others' part.
const MAX_ARRIVING_BYTES = 48 * 1024 * 1024;
const MAX_ARRIVING_BYTES_EACH = 16 * 1024 * 1024;
const BLOCK_BYTES = 64 * 1024;
const MAX_SILENCE_MS = 5_000;
const arriving = new Map<string, number>();

function hasRoomFor(account: string, bytes: number) {
  const own = arriving.get(account) ?? 0;
  const all = [...arriving.values()].reduce((sum, other) => sum + other, bytes);
  if (own + bytes > MAX_ARRIVING_BYTES_EACH || all > MAX_ARRIVING_BYTES) return false;
  arriving.set(account, own + bytes);
  return true;
}
function release(account: string, bytes: number) {
  const left = (arriving.get(account) ?? 0) - bytes;
  if (left > 0) arriving.set(account, left);
  else arriving.delete(account);
}

interface BodyLimits {
  readonly max: number;
  readonly milliseconds?: number;
  readonly silence?: number;
  /** Who sends an upload. Without it `max` has to be small. */
  readonly account?: string;
}

/**
 * The whole body, or why there is none. Fails when it isn't here in time, or stops coming. Only the
 * Worker may read one: an object that waits for a slow sender spends the day's running time of the
 * whole service.
 */
export async function readBody(
  request: Request,
  { max, milliseconds = 10_000, silence = MAX_SILENCE_MS, account }: BodyLimits,
): Promise<Uint8Array<ArrayBuffer> | "too_large" | "too_often"> {
  if (!request.body) return new Uint8Array();
  const announced = Number(request.headers.get("content-length") ?? max);
  if (!(announced <= max)) return "too_large";
  // Filled block by block, which takes a third of the processor time of reading it as it comes.
  const reader = request.body.getReader({ mode: "byob" });
  const blocks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  let held = 0;
  let isLate = false;
  const stop = () => {
    isLate = true;
    // Ends the read that is waiting.
    void reader.cancel().catch(() => undefined);
  };
  const deadline = setTimeout(stop, milliseconds);
  let quiet = setTimeout(stop, silence);
  try {
    while (true) {
      const bytes = Math.max(1, Math.min(BLOCK_BYTES, announced - size));
      if (account !== undefined && !hasRoomFor(account, bytes)) return "too_often";
      held += bytes;
      let buffer = new ArrayBuffer(bytes);
      let filled = 0;
      while (filled < bytes) {
        const read = await reader.read(new Uint8Array(buffer, filled));
        const value = read.value as Uint8Array<ArrayBuffer> | undefined;
        // Every read hands the buffer back. Only one that was cut off comes without it.
        if (isLate || !value) throw new Error("The request took too long to arrive.");
        ({ buffer } = value);
        if (read.done) return concatBytes([...blocks, new Uint8Array(buffer, 0, filled)]);
        clearTimeout(quiet);
        quiet = setTimeout(stop, silence);
        filled += value.byteLength;
        size += value.byteLength;
        if (size > max) return "too_large";
      }
      blocks.push(new Uint8Array(buffer));
    }
  } finally {
    clearTimeout(deadline);
    clearTimeout(quiet);
    if (account !== undefined) release(account, held);
  }
}
