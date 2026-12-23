import {
  SHARE_ERASE_TYP,
  SHARE_PROOF_HEADER,
  SHARE_PROOF_SECONDS,
  SHARE_PROOF_TYP,
  SHARE_TOKEN_TYP,
} from "@t3tools/shared/matterShareHost";
import { importSPKI, jwtVerify, type JWTPayload, type JWTVerifyOptions } from "jose";
import type { Env } from "./env.ts";

export interface Caller {
  readonly account: string;
  readonly environmentId: string;
  readonly environmentKey: string;
  readonly token: string;
}

// A laptop's clock can be minutes off. A used proof is remembered for longer than this allows.
const CLOCK_SKEW_SECONDS = 300;
export const PROOF_MEMORY_MS = (SHARE_PROOF_SECONDS + CLOCK_SKEW_SECONDS) * 2 * 1000;

const text = (value: unknown, max: number) =>
  typeof value === "string" && value.length > 0 && value.length <= max ? value : null;

export async function sha256(value: string | Uint8Array<ArrayBuffer>) {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return btoa(String.fromCharCode(...digest))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

/** Compares digests, so how long it takes says nothing about where two secrets differ. */
export async function sameSecret(left: string, right: string) {
  const [a, b] = await Promise.all([sha256(left), sha256(right)]);
  let difference = 0;
  for (let at = 0; at < a.length; at++) difference |= a.charCodeAt(at) ^ b.charCodeAt(at);
  return difference === 0;
}

export function bearer(request: Request) {
  return /^Bearer ([\w.~+/=-]+)$/.exec(request.headers.get("authorization") ?? "")?.[1] ?? null;
}

async function verified(token: string, pem: string, options: JWTVerifyOptions) {
  try {
    const key = await importSPKI(pem, "EdDSA");
    return (await jwtVerify(token, key, { ...options, algorithms: ["EdDSA"] })).payload;
  } catch {
    return null;
  }
}

async function fromRelay(env: Env, token: string, typ: string): Promise<JWTPayload | null> {
  const keys = env.RELAY_MINT_PUBLIC_KEYS.replaceAll("\\n", "\n").match(
    /-----BEGIN PUBLIC KEY-----[^-]+-----END PUBLIC KEY-----/g,
  );
  for (const pem of keys ?? []) {
    const claims = await verified(token, pem, {
      typ,
      issuer: env.RELAY_ISSUER,
      audience: env.SHARE_ORIGIN,
      maxTokenAge: "10 minutes",
      clockTolerance: 60,
      requiredClaims: ["sub", "exp"],
    });
    if (claims) return claims;
  }
  return null;
}

/** Who the relay says is asking. The signature on the request itself is checked by `checkProof`. */
export async function identify(env: Env, token: string): Promise<Caller | null> {
  const claims = await fromRelay(env, token, SHARE_TOKEN_TYP);
  const account = text(claims?.sub, 200);
  const environmentId = text(claims?.env, 200);
  const environmentKey = text(claims?.key, 1_000);
  return account && environmentId && environmentKey
    ? { account, environmentId, environmentKey, token }
    : null;
}

export async function identifyErasure(env: Env, token: string) {
  return text((await fromRelay(env, token, SHARE_ERASE_TYP))?.sub, 200);
}

/** The one use this proof allows, or null when it was not made for exactly this request. */
export async function checkProof(
  env: Env,
  caller: Caller,
  request: { method: string; path: string; body: Uint8Array<ArrayBuffer>; proof: string | null },
) {
  if (!request.proof) return null;
  const claims = await verified(request.proof, caller.environmentKey, {
    typ: SHARE_PROOF_TYP,
    issuer: caller.environmentId,
    audience: env.SHARE_ORIGIN,
    maxTokenAge: SHARE_PROOF_SECONDS,
    clockTolerance: CLOCK_SKEW_SECONDS,
    requiredClaims: ["exp", "jti"],
  });
  const fits =
    claims?.htm === request.method &&
    claims.htu === request.path &&
    claims.ath === (await sha256(caller.token)) &&
    claims.bdh === (await sha256(request.body));
  return fits ? text(claims.jti, 100) : null;
}

export { SHARE_PROOF_HEADER };
