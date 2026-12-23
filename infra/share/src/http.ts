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

/** The body, or null once it is longer than allowed, whatever its length header said. */
export async function readBody(request: Request, limit: number) {
  const parts: Uint8Array[] = [];
  let size = 0;
  if (request.body)
    for await (const part of request.body as ReadableStream<Uint8Array>) {
      size += part.byteLength;
      if (size > limit) return null;
      parts.push(part);
    }
  const body = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    body.set(part, at);
    at += part.byteLength;
  }
  return body;
}
