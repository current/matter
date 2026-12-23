import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { type ArtifactRevision, prepareReaderPage } from "@t3tools/shared/matterArtifactReader";
import { encodeHostedPage, type HostedPageMeta } from "@t3tools/shared/matterHostedPage";
import {
  makeHostedPageId,
  SHARE_ERASE_TYP,
  SHARE_PROOF_HEADER,
  SHARE_PROOF_TYP,
  SHARE_TOKEN_TYP,
} from "@t3tools/shared/matterShareHost";
import { build } from "esbuild";
import { SignJWT } from "jose";

const ISSUER = "https://relay.example.test";
const workerdPath = (NodeModule.createRequire(import.meta.url)("workerd") as { default: string })
  .default;
const root = NodePath.join(import.meta.dirname, "..");

const digest = (value: string | Uint8Array) =>
  NodeCrypto.createHash("sha256").update(value).digest("base64url");
const keyPair = () => {
  const { publicKey, privateKey } = NodeCrypto.generateKeyPairSync("ed25519");
  return { privateKey, pem: publicKey.export({ type: "spki", format: "pem" }).toString() };
};
export const pageKey = () => NodeCrypto.randomBytes(32).toString("base64url");

const samplePage: ArtifactRevision & HostedPageMeta = {
  kind: "doc",
  title: "Report",
  content: "# Report\n\nFirst words",
  version: 1,
  followLatest: false,
  name: null,
  expiresAt: null,
  key: pageKey(),
};
/** What a computer uploads for a page, prepared as Matter does. */
export function uploadOf(changes: Partial<typeof samplePage> = {}) {
  const page = { ...samplePage, ...changes };
  return encodeHostedPage(prepareReaderPage(page), page);
}

async function freePort() {
  const server = NodeNet.createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as NodeNet.AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

export async function bundleWorker(minify = false) {
  const { outputFiles } = await build({
    entryPoints: [NodePath.join(root, "src/worker.ts")],
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    conditions: ["workerd", "worker", "browser"],
    external: ["cloudflare:workers"],
    minify,
  });
  return outputFiles[0]!.text;
}

/** The Worker as Cloudflare runs it, with a stand-in for the relay's sign-in. */
export async function startShareService({ spaceBytes = 4_000_000_000 } = {}) {
  const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "matter-share-"));
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const relay = keyPair();
  const adminToken = pageKey();
  NodeFS.mkdirSync(NodePath.join(directory, "data"));
  NodeFS.writeFileSync(NodePath.join(directory, "worker.js"), await bundleWorker());
  const vars = {
    SHARE_ORIGIN: origin,
    RELAY_ISSUER: ISSUER,
    RELAY_MINT_PUBLIC_KEYS: keyPair().pem + relay.pem,
    ADMIN_TOKEN: adminToken,
    ABUSE_EMAIL: "abuse@example.test",
    SPACE_BYTES: String(spaceBytes),
  };
  const objects = { ACCOUNTS: "Account", PAGES: "Page", DESK: "Desk", SPACE: "Space" };
  NodeFS.writeFileSync(
    NodePath.join(directory, "config.capnp"),
    `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [(name = "main", worker = .share), (name = "data", disk = (path = ${JSON.stringify(NodePath.join(directory, "data"))}, writable = true))],
  sockets = [(name = "http", address = "127.0.0.1:${port}", http = (), service = "main")]
);
const share :Workerd.Worker = (
  modules = [(name = "worker.js", esModule = embed "worker.js")],
  compatibilityDate = "2026-11-17",
  durableObjectNamespaces = [${Object.values(objects)
    .map((name) => `(className = "${name}", uniqueKey = "${name}", enableSql = true)`)
    .join(", ")}],
  durableObjectStorage = (localDisk = "data"),
  bindings = [${[
    ...Object.entries(objects).map(
      ([name, type]) => `(name = "${name}", durableObjectNamespace = "${type}")`,
    ),
    ...Object.entries(vars).map(
      ([name, value]) => `(name = "${name}", text = ${JSON.stringify(value)})`,
    ),
  ].join(", ")}]
);
`,
  );
  let process_: NodeChildProcess.ChildProcess;
  const start = async () => {
    process_ = NodeChildProcess.spawn(
      workerdPath,
      ["serve", NodePath.join(directory, "config.capnp")],
      {
        stdio: ["ignore", "ignore", "inherit"],
      },
    );
    for (let tries = 0; ; tries++) {
      try {
        await fetch(origin);
        return;
      } catch (error) {
        if (tries > 100 || process_.exitCode !== null) throw error;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
  };
  const stop = async () => {
    if (process_.exitCode !== null) return;
    const exited = new Promise((resolve) => process_.once("exit", resolve));
    process_.kill("SIGTERM");
    await exited;
  };
  await start();

  const data = NodePath.join(directory, "data");
  const databases = (extension: string) =>
    NodeFS.readdirSync(data, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(extension))
      .map((file) => NodePath.join(data, file));

  const relayToken = (typ: string, claims: Record<string, unknown>) => {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({ iss: ISSUER, aud: origin, iat: now, exp: now + 300, ...claims })
      .setProtectedHeader({ alg: "EdDSA", typ })
      .sign(relay.privateKey);
  };

  /** A computer signed in to `account`. Anything in `claims` replaces what an honest one would say. */
  function computer(account: string, environmentId = `computer-of-${account}`) {
    const own = keyPair();
    const token = (claims: Record<string, unknown> = {}) =>
      relayToken(SHARE_TOKEN_TYP, { sub: account, env: environmentId, key: own.pem, ...claims });
    async function signed(
      method: string,
      path: string,
      body: string | Uint8Array<ArrayBuffer> = "",
      { proof = {}, ...changes }: { token?: string; proof?: Record<string, unknown> } = {},
    ) {
      const bearer = changes.token ?? (await token());
      const now = Math.floor(Date.now() / 1000);
      return {
        method,
        headers: {
          authorization: `Bearer ${bearer}`,
          [SHARE_PROOF_HEADER]: await new SignJWT({
            iss: environmentId,
            aud: origin,
            iat: now,
            exp: now + 60,
            jti: NodeCrypto.randomUUID(),
            htm: method,
            htu: path,
            ath: digest(bearer),
            bdh: digest(body),
            ...proof,
          })
            .setProtectedHeader({ alg: "EdDSA", typ: SHARE_PROOF_TYP })
            .sign(own.privateKey),
        },
        ...(body.length ? { body } : {}),
      } satisfies RequestInit;
    }
    const send = async (...request: Parameters<typeof signed>) =>
      fetch(origin + request[1], await signed(...request));
    const publish = (id: string, page?: Parameters<typeof uploadOf>[0]) =>
      send("PUT", `/v1/pages/${id}`, uploadOf(page));
    return { token, signed, send, publish };
  }

  return {
    origin,
    computer,
    open: (path: string) => fetch(origin + path, { redirect: "manual" }),
    erase: async (account: string) =>
      fetch(`${origin}/v1/account`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${await relayToken(SHARE_ERASE_TYP, { sub: account })}` },
      }),
    admin: (method: string, path: string, token = adminToken) =>
      fetch(`${origin}/admin/${path}`, { method, headers: { authorization: `Bearer ${token}` } }),
    /** `alarmsDue` brings what every object planned for later to now. */
    restart: async ({ alarmsDue = false } = {}) => {
      await stop();
      if (alarmsDue)
        for (const file of databases(".sqlite")) {
          const database = new NodeSqlite.DatabaseSync(file);
          const table = database.prepare("SELECT 1 FROM sqlite_master WHERE name=?");
          const now = `${Date.now()}000000`;
          if (table.get("_cf_ALARM")) database.exec(`UPDATE _cf_ALARM SET scheduled_time=${now}`);
          if (table.get("_cf_METADATA"))
            database.exec(`UPDATE _cf_METADATA SET value=${now} WHERE key=1`);
          database.close();
        }
      await start();
    },
    close: async () => {
      await stop();
      NodeFS.rmSync(directory, { recursive: true, force: true });
    },
    /** What the relay answers a linked computer that asks to publish as `account`. */
    vouch: async (account: string, environmentId: string, key: string) => ({
      token: await relayToken(SHARE_TOKEN_TYP, { sub: account, env: environmentId, key }),
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
    }),
    /** What every database here has written since the start, by the length of its write log. */
    written: () =>
      databases(".sqlite-wal")
        .map((file) => [NodePath.basename(file), NodeFS.statSync(file).size] as const)
        .filter(([, size]) => size > 0)
        .toSorted(),
    newId: makeHostedPageId,
    fromNow: (milliseconds: number) => new Date(Date.now() + milliseconds),
  };
}

export type ShareService = Awaited<ReturnType<typeof startShareService>>;
