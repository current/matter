import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

const reserved = new Set([
  "api",
  "ws",
  "oauth",
  "pair",
  "settings",
  "assets",
  "attachments",
  "webhooks",
  "t",
  "a",
  ".well-known",
  "connect",
  "connect-agent",
  "approve-agent",
  "guest",
  "login",
  "logout",
  "auth",
  "mcp",
  "admin",
  "static",
  "health",
  "healthz",
  "robots",
  "favicon",
  "threads",
  "projects",
  "new",
  "share",
  "preview",
  "app",
  "bots",
  "tasks",
  "issues",
  "pull-requests",
  "usage",
  "workflows",
  "cloud",
  "design",
  "aside",
  "welcome",
]);

export const MatterArtifactSlug = Schema.String.check(
  Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9-]{1,62}[a-zA-Z0-9]$/),
).pipe(
  Schema.decodeTo(
    Schema.String.check(
      Schema.isLowercased(),
      Schema.makeFilter((s) => !reserved.has(s)),
    ),
    SchemaTransformation.transform<string, string>({
      decode: (s) => s.toLowerCase(),
      encode: (s) => s,
    }),
  ),
);
export const MatterArtifactShareOrigin = Schema.String.check(
  Schema.makeFilter((value) => {
    const match = /^https:\/\/([a-z0-9.-]+)(?::([1-9][0-9]{0,4}))?$/i.exec(value);
    if (!match || !URL.canParse(value)) return false;
    const url = new URL(value);
    if (url.origin !== value.toLowerCase() || url.hostname.length > 253) return false;
    return url.hostname
      .split(".")
      .every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
  }),
);
export type MatterArtifactShareOrigin = typeof MatterArtifactShareOrigin.Type;

export const MatterArtifactLinkHost = Schema.Literals(["matter", "computer"]);
export type MatterArtifactLinkHost = typeof MatterArtifactLinkHost.Type;

/** What this host can offer on Matter's page host. Absent when it can't, or has its own domain. */
export const MatterArtifactHosting = Schema.Struct({
  origin: Schema.String,
  /** Whether the host is linked to a Matter account, which publishing needs. */
  signedIn: Schema.Boolean,
  /** The host's "links open from" setting. */
  preferred: MatterArtifactLinkHost,
});
export type MatterArtifactHosting = typeof MatterArtifactHosting.Type;
