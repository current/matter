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

// Bodies still arriving share this Worker's 128 MB with the pages visitors are reading, and one
// sender can't take the others' part.
const MAX_ARRIVING_BYTES = 48 * 1024 * 1024;
const MAX_ARRIVING_BYTES_EACH = 16 * 1024 * 1024;
const arriving = new Map<string, number>();

/**
 * The whole body, or why there is none. Fails when it isn't here in time. Only the Worker may read
 * one: an object that waits for a slow sender spends the day's running time of the whole service.
 */
export async function readBody(
  request: Request,
  { max, milliseconds = 10_000, from }: { max: number; milliseconds?: number; from: string },
): Promise<Uint8Array<ArrayBuffer> | "too_large" | "too_often"> {
  if (!request.body) return new Uint8Array();
  // Read in one go, since taking it piece by piece costs three times the processor time. Every
  // client says how long its body is, and HTTP ends the body there.
  const size = Number(request.headers.get("content-length") ?? Infinity);
  if (!(size <= max)) return "too_large";
  const own = arriving.get(from) ?? 0;
  const all = [...arriving.values()].reduce((sum, bytes) => sum + bytes, size);
  if (own + size > MAX_ARRIVING_BYTES_EACH || all > MAX_ARRIVING_BYTES) return "too_often";
  arriving.set(from, own + size);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error("The request took too long to arrive.")),
        milliseconds,
      );
    });
    const body = new Uint8Array(await Promise.race([request.arrayBuffer(), late]));
    return body.byteLength > max ? "too_large" : body;
  } finally {
    clearTimeout(timer);
    const left = arriving.get(from)! - size;
    if (left) arriving.set(from, left);
    else arriving.delete(from);
  }
}
