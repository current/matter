// oxlint-disable effecttsgo/global-date, effecttsgo/node-builtin-import, effecttsgo/extends-native-error -- Small REST client at the adapter boundary; the call session drives it from callbacks.
import * as NodeCrypto from "node:crypto";

import type { PhoneProvider } from "@t3tools/contracts/matterPhone";

/**
 * A Twilio-compatible ("LaML") REST client: SignalWire's compatibility API and Twilio itself
 * take the same requests under a different base URL.
 */
export interface LamlCredentials {
  readonly provider: PhoneProvider;
  /** SignalWire space host, e.g. `example.signalwire.com`. */
  readonly space: string;
  readonly accountId: string;
  readonly token: string;
}

export interface LamlCall {
  readonly sid: string;
  readonly status: string;
  /** When the provider ended the call, as an ISO time; null while it is on or when it won't say. */
  readonly endTime: string | null;
}

/** `status` is the provider's HTTP status; 0 when it never answered (a stall, a dropped line). */
class LamlError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** The provider never answered, so whether it took the request is unknown. */
export const isLamlUnanswered = (error: unknown) =>
  error instanceof LamlError && error.status === 0;

/** How long one request to the provider may take before the call's state moves on without it. */
export const LAML_REQUEST_MS = 10_000;
/**
 * Placing a call waits longer: without the SID the reply carries, a call the provider placed
 * anyway could be neither followed nor hung up.
 */
const PLACE_CALL_MS = 60_000;

function lamlBaseUrl(credentials: Pick<LamlCredentials, "provider" | "space" | "accountId">) {
  const account = encodeURIComponent(credentials.accountId);
  if (credentials.provider === "twilio")
    return `https://api.twilio.com/2010-04-01/Accounts/${account}`;
  const host = credentials.space.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  return `https://${host}/api/laml/2010-04-01/Accounts/${account}`;
}

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** Form-encodes params; an array value repeats its field. */
export function formBody(params: Record<string, string | ReadonlyArray<string>>): string {
  const form = new URLSearchParams();
  for (const [key, value] of Object.entries(params))
    for (const item of typeof value === "string" ? [value] : value) form.append(key, item);
  return form.toString();
}

export function makeLamlClient(
  credentials: LamlCredentials,
  fetchImpl: Fetch = fetch,
  requestMs = LAML_REQUEST_MS,
) {
  const base = lamlBaseUrl(credentials);
  const authorization = `Basic ${Buffer.from(`${credentials.accountId}:${credentials.token}`).toString("base64")}`;

  const request = async (
    method: "GET" | "POST",
    path: string,
    params?: Record<string, string | ReadonlyArray<string>>,
    deadlineMs = requestMs,
  ): Promise<Record<string, unknown>> => {
    // A deadline of Matter's own: a provider that stalls must not hold a call's filing back.
    const signal = AbortSignal.timeout(deadlineMs);
    const response = await fetchImpl(`${base}${path}`, {
      method,
      headers: {
        authorization,
        accept: "application/json",
        ...(params ? { "content-type": "application/x-www-form-urlencoded" } : {}),
      },
      ...(params ? { body: formBody(params) } : {}),
      signal,
    }).catch((error: unknown) => {
      throw new LamlError(
        signal.aborted
          ? "The phone provider didn't answer in time."
          : `The phone provider couldn't be reached (${error instanceof Error ? error.message : "network error"}).`.slice(
              0,
              300,
            ),
        0,
      );
    });
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    // Cut off mid-reply: what the provider did is as unknown as if it never answered.
    if (signal.aborted) throw new LamlError("The phone provider didn't answer in time.", 0);
    if (!response.ok) {
      // Provider messages never echo credentials; keep them short for transcripts and logs.
      const message = typeof body.message === "string" ? body.message : `${method} ${path} failed`;
      throw new LamlError(message.slice(0, 300), response.status);
    }
    return body;
  };

  const toCall = (body: Record<string, unknown>): LamlCall => {
    // LaML dates are RFC 2822 ("Mon, 07 Dec 2026 15:02:00 +0000").
    const ended = typeof body.end_time === "string" ? Date.parse(body.end_time) : Number.NaN;
    return {
      sid: String(body.sid ?? ""),
      status: String(body.status ?? ""),
      endTime: Number.isFinite(ended) ? new Date(ended).toISOString() : null,
    };
  };

  return {
    createCall: async (input: {
      readonly to: string;
      readonly from: string;
      readonly url: string;
      readonly statusCallback: string;
      readonly timeLimitSeconds: number;
      readonly record: boolean;
    }) =>
      toCall(
        await request(
          "POST",
          "/Calls.json",
          {
            To: input.to,
            From: input.from,
            Url: input.url,
            Method: "POST",
            StatusCallback: input.statusCallback,
            StatusCallbackMethod: "POST",
            // A repeated field: SignalWire refuses Twilio's space-separated form.
            StatusCallbackEvent: ["initiated", "ringing", "answered", "completed"],
            Timeout: "30",
            TimeLimit: String(input.timeLimitSeconds),
            ...(input.record ? { Record: "true" } : {}),
          },
          PLACE_CALL_MS,
        ),
      ),
    /** Replaces what the live call is doing with new LaML (ends the media stream). */
    redirectCall: async (sid: string, twiml: string) =>
      toCall(await request("POST", `/Calls/${encodeURIComponent(sid)}.json`, { Twiml: twiml })),
    hangupCall: async (sid: string) =>
      toCall(
        await request("POST", `/Calls/${encodeURIComponent(sid)}.json`, { Status: "completed" }),
      ),
    getCall: async (sid: string) =>
      toCall(await request("GET", `/Calls/${encodeURIComponent(sid)}.json`)),
    /** The leg a `<Dial>` on this call rang; null when it dialed none. */
    dialedCall: async (parentSid: string): Promise<LamlCall | null> => {
      const body = await request(
        "GET",
        `/Calls.json?ParentCallSid=${encodeURIComponent(parentSid)}`,
      );
      const legs = Array.isArray(body.calls) ? (body.calls as Array<Record<string, unknown>>) : [];
      const leg = legs.find((call) => call.parent_call_sid === parentSid);
      return typeof leg?.status === "string" ? toCall(leg) : null;
    },
  };
}

export type LamlClient = ReturnType<typeof makeLamlClient>;

/**
 * Twilio's request signature: HMAC-SHA1 over the full URL followed by each POST parameter's
 * name and value in name order, base64, keyed by the auth token (SignalWire: its signing key).
 */
export function lamlSignature(key: string, url: string, params: Record<string, string>): string {
  const data = Object.keys(params)
    .sort()
    .reduce((acc, name) => acc + name + params[name], url);
  return NodeCrypto.createHmac("sha1", key).update(data, "utf8").digest("base64");
}

export function isValidLamlSignature(
  key: string,
  url: string,
  params: Record<string, string>,
  signature: string | undefined,
): boolean {
  if (!signature) return false;
  const expected = Buffer.from(lamlSignature(key, url, params));
  const given = Buffer.from(signature);
  return expected.length === given.length && NodeCrypto.timingSafeEqual(expected, given);
}

/**
 * What Twilio may have signed for the media stream's handshake: the socket's own address, which it
 * writes with or without a closing slash and a nonstandard port.
 */
export const mediaSignatureUrls = (publicBaseUrl: string, path: string): ReadonlyArray<string> => {
  const base = publicBaseUrl.replace(/^http/, "ws");
  return [base, base.replace(/:\d+$/, "")].flatMap((origin) => [
    `${origin}${path}`,
    `${origin}${path}/`,
  ]);
};

const escapeXml = (value: string) =>
  value.replace(/[<>&"']/g, (c) =>
    c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === "&" ? "&amp;" : c === '"' ? "&quot;" : "&apos;",
  );

export const streamTwiml = (mediaUrl: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><Response><Connect><Stream url="${escapeXml(mediaUrl)}"/></Connect></Response>`;

/**
 * Rings `to` and bridges it to the call. `callbackUrl` hears the dialed leg answer and end
 * (`<Number statusCallback>`) and how the dial went once it is over (`<Dial action>`).
 */
export const dialTwiml = (to: string, callerId: string, callbackUrl: string) => {
  const url = escapeXml(callbackUrl);
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Dial callerId="${escapeXml(callerId)}" action="${url}" method="POST"><Number statusCallback="${url}" statusCallbackEvent="answered completed" statusCallbackMethod="POST">${escapeXml(to)}</Number></Dial></Response>`;
};

export const hangupTwiml = `<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>`;

/**
 * Starts verifying a number as caller ID. SignalWire calls it and reads a code the user types
 * back; Twilio calls it and asks the user to key in the code it returns here.
 */
export async function startCallerIdVerification(
  credentials: LamlCredentials,
  number: string,
  fetchImpl: Fetch = fetch,
): Promise<{ readonly verificationId: string; readonly code: string | null }> {
  const authorization = `Basic ${Buffer.from(`${credentials.accountId}:${credentials.token}`).toString("base64")}`;
  if (credentials.provider === "twilio") {
    const response = await fetchImpl(`${lamlBaseUrl(credentials)}/OutgoingCallerIds.json`, {
      method: "POST",
      headers: { authorization, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ PhoneNumber: number }).toString(),
    });
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok)
      throw new LamlError(
        String(body.message ?? "Verification failed.").slice(0, 300),
        response.status,
      );
    return {
      verificationId: String(body.call_sid ?? number),
      code: String(body.validation_code ?? ""),
    };
  }
  const host = credentials.space.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  const response = await fetchImpl(`https://${host}/api/relay/rest/verified_caller_ids`, {
    method: "POST",
    headers: { authorization, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ number, name: "Matter" }),
  });
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const errors = Array.isArray(body.errors) ? (body.errors as Array<{ detail?: unknown }>) : [];
    throw new LamlError(
      String(errors[0]?.detail ?? "Verification failed.").slice(0, 300),
      response.status,
    );
  }
  return { verificationId: String(body.id ?? ""), code: null };
}

/** Finishes a SignalWire verification with the code the user heard. */
export async function confirmCallerIdVerification(
  credentials: LamlCredentials,
  verificationId: string,
  code: string,
  fetchImpl: Fetch = fetch,
): Promise<boolean> {
  if (credentials.provider === "twilio") return true;
  const authorization = `Basic ${Buffer.from(`${credentials.accountId}:${credentials.token}`).toString("base64")}`;
  const host = credentials.space.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  const response = await fetchImpl(
    `https://${host}/api/relay/rest/verified_caller_ids/${encodeURIComponent(verificationId)}/verification`,
    {
      method: "PUT",
      headers: { authorization, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ verification_code: code }),
    },
  );
  return response.ok;
}
