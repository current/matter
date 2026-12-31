import {
  matterRecapProblem,
  type MatterRecapProblem,
} from "@t3tools/client-runtime/matter/thread-recap";
import { MatterThreadRecapResponse } from "@t3tools/contracts/matterThreadRecap";
import * as Schema from "effect/Schema";

/** A recap request that came back without one, already read as what the sheet says. */
export class MatterRecapFailure extends Schema.TaggedError<MatterRecapFailure>()(
  "MatterRecapFailure",
  {
    problem: Schema.Literals([
      "not_found",
      "nothing_to_recap",
      "no_account",
      "failed",
      "unsupported",
      "offline",
    ]),
  },
) {}

const failure = (problem: MatterRecapProblem) => new MatterRecapFailure({ problem });
const isMatterRecapFailure = Schema.is(MatterRecapFailure);

const decodeResponse = Schema.decodeUnknownSync(MatterThreadRecapResponse);

function errorCodeOf(body: unknown): string | null {
  if (typeof body !== "object" || body === null || !("error" in body)) return null;
  const error = (body as { readonly error: unknown }).error;
  return typeof error === "string" ? error : null;
}

/** Reads the route's answer; a server without the route answers with the app's HTML page. */
export function parseMatterRecapResponse(
  response: { readonly status: number; readonly ok: boolean },
  text: string,
): MatterThreadRecapResponse {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw failure(response.ok ? "unsupported" : matterRecapProblem({ status: response.status }));
  }
  if (!response.ok) {
    throw failure(matterRecapProblem({ status: response.status, code: errorCodeOf(body) }));
  }
  try {
    return decodeResponse(body);
  } catch {
    throw failure("failed");
  }
}

/** Anything else (no connection, a dropped request, a timeout) means the server is out of reach. */
export function matterRecapErrorProblem(error: unknown): MatterRecapProblem {
  return isMatterRecapFailure(error) ? error.problem : "offline";
}
