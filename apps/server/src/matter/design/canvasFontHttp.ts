// oxlint-disable effecttsgo/extends-native-error, effecttsgo/global-fetch -- A plain promise client the font service awaits.
export type FontHttpErrorCode =
  | "aborted"
  | "dns"
  | "invalid-redirect"
  | "request"
  | "response-too-large"
  | "timeout";

export class FontHttpError extends Error {
  readonly code: FontHttpErrorCode;
  constructor(code: FontHttpErrorCode, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "FontHttpError";
    this.code = code;
  }
}

export interface FontHttpPolicy {
  readonly service: string;
  readonly allowedOrigins: ReadonlyArray<string>;
  readonly timeoutMs: number;
  readonly maxResponseBytes: number;
  readonly maxRedirects: number;
}

export interface FontHttpRequest {
  readonly policy: FontHttpPolicy;
  readonly url: string;
  readonly headers?: Record<string, string>;
  readonly signal?: AbortSignal;
}

export interface FontHttpResponse {
  readonly status: number;
  readonly body: Uint8Array;
}

export interface FontHttpClient {
  readonly request: (request: FontHttpRequest) => Promise<FontHttpResponse>;
}

export const decodeFontHttpText = (response: FontHttpResponse) =>
  new TextDecoder().decode(response.body);

async function readBounded(response: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel();
    throw new FontHttpError("response-too-large", "The response is too large.");
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new FontHttpError("response-too-large", "The response is too large.");
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

/**
 * Matter Design's only outbound traffic: GETs to Google Fonts' fixed origins. Redirects are
 * followed by hand so each hop is checked against the policy's origins.
 */
export const fontHttp: FontHttpClient = {
  async request({ policy, url, headers, signal }) {
    const timeout = AbortSignal.timeout(policy.timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let target = new URL(url);
    for (let hop = 0; ; hop++) {
      if (target.protocol !== "https:" || !policy.allowedOrigins.includes(target.origin)) {
        throw new FontHttpError("invalid-redirect", `${target.origin} is not an allowed origin.`);
      }
      let response: Response;
      try {
        response = await fetch(target, {
          headers: { ...headers, "accept-encoding": "identity" },
          redirect: "manual",
          signal: combined,
        });
      } catch (cause) {
        const code = timeout.aborted ? "timeout" : signal?.aborted ? "aborted" : "request";
        throw new FontHttpError(code, `${policy.service} request failed.`, cause);
      }
      const location = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && location) {
        await response.body?.cancel();
        if (hop >= policy.maxRedirects) {
          throw new FontHttpError("invalid-redirect", "Too many redirects.");
        }
        target = new URL(location, target);
        continue;
      }
      return {
        status: response.status,
        body: await readBounded(response, policy.maxResponseBytes),
      };
    }
  },
};
