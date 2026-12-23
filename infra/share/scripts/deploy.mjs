import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";

// Deploys the page host. docs/operations/matter-share.md says what each value is and where it comes from.
const WRANGLER = "wrangler@4.177.0";
const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");

const required = ["MATTER_SHARE_RELAY_ISSUER", "MATTER_SHARE_RELAY_PUBLIC_KEYS"];
if (!dryRun) required.push("CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN");
const missing = required.filter((name) => !process.env[name]?.trim());
if (missing.length) {
  console.error(`Set ${missing.join(", ")} first.`);
  process.exit(1);
}
const issuer = process.env.MATTER_SHARE_RELAY_ISSUER.trim().replace(/\/+$/, "");
const keys = process.env.MATTER_SHARE_RELAY_PUBLIC_KEYS.trim().replaceAll("\n", "\\n");
if (!URL.canParse(issuer) || new URL(issuer).origin !== issuer || !issuer.startsWith("https://")) {
  console.error("MATTER_SHARE_RELAY_ISSUER must be the relay's HTTPS origin, without a path.");
  process.exit(1);
}
if (!keys.includes("BEGIN PUBLIC KEY") || keys.includes("PRIVATE KEY")) {
  console.error("MATTER_SHARE_RELAY_PUBLIC_KEYS must hold the relay's public mint key, in PEM.");
  process.exit(1);
}
const vars = [`RELAY_ISSUER:${issuer}`, `RELAY_MINT_PUBLIC_KEYS:${keys}`];
const termsDate = process.env.MATTER_SHARE_TERMS_DATE?.trim();
if (termsDate) vars.push(`TERMS_DATE:${termsDate}`);
else
  console.warn("MATTER_SHARE_TERMS_DATE is not set: /terms and /privacy will say they are drafts.");

const { status } = NodeChildProcess.spawnSync(
  "pnpm",
  ["dlx", WRANGLER, "deploy", ...vars.flatMap((value) => ["--var", value]), ...args],
  { cwd: NodePath.join(import.meta.dirname, ".."), stdio: "inherit" },
);
process.exit(status ?? 1);
