// Photographs the notch on its own: the real island page, handed what it would get from the app.
// `node matter/site/notch.mjs <out folder>` writes notch-<step>.png for its three sizes.

import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { buildIslandHtml } from "../island/islandHtml.ts";
import { DEFAULT_ISLAND_SETTINGS } from "../island/types.ts";
import { SITE_ICONS } from "../ui-shot-site.mjs";

const out = NodePath.resolve(process.argv[2] ?? ".t3/site-shots");
const root = NodePath.dirname(NodePath.dirname(import.meta.dirname));
const { chromium } = NodeModule.createRequire(NodePath.join(root, "scripts/package.json"))(
  "playwright-core",
);
const cache = NodePath.join(NodeOS.homedir(), ".cache/ms-playwright");
const [executable] = NodeFS.globSync("chromium-*/chrome-linux*/chrome", { cwd: cache })
  .toSorted()
  .toReversed();

const now = Date.now();
const image = (name) => ({
  kind: "image",
  src: `data:image/svg+xml;base64,${Buffer.from(SITE_ICONS[name]).toString("base64")}`,
});
const thread = (id, project, title, provider, minutes, rest) => ({
  key: `local:${id}`,
  environmentId: "local",
  threadId: id,
  title,
  projectTitle: project,
  projectIcon: image(project),
  providerKind: provider,
  providerName: { claudeAgent: "Claude", codex: "Codex", cursor: "Cursor" }[provider],
  status: "running",
  phase: "running",
  phaseLabel: "Running",
  detail: null,
  startedAt: now - minutes * 60_000,
  finishedAt: null,
  plan: null,
  requests: [],
  ...rest,
});
const snapshot = {
  theme: "dark",
  mainWindowFocused: false,
  settings: { ...DEFAULT_ISLAND_SETTINGS, enabled: true },
  threads: [
    thread("cache", "harbor", "Deploy the new cache", "codex", 9, {
      status: "needs-you",
      phase: "input",
      phaseLabel: "Needs your input",
      requests: [
        {
          kind: "approval",
          environmentId: "local",
          threadId: "cache",
          threadTitle: "Deploy the new cache",
          requestId: "deploy",
          requestKind: "command",
          title: "Command approval",
          detail: "scripts/deploy.sh staging",
          reason: null,
          canRespond: true,
          options: [
            { decision: "decline", label: "Deny" },
            { decision: "accept", label: "Allow" },
          ],
        },
      ],
    }),
    thread("review", "harbor", "Review the 2.4 release", "claudeAgent", 3, {
      phase: "delegating",
      phaseLabel: "Delegating",
      detail: "4 subagents",
    }),
    thread("upload", "mugshot", "Fix the flaky upload test", "cursor", 6, {
      detail: "pnpm test upload",
    }),
  ],
  selectedThread: { environmentId: "local", threadId: "cache", title: "Deploy the new cache" },
  canStartThread: true,
  canCreateTask: true,
  localEnvironmentId: "local",
  voice: {
    phase: "idle",
    level: 0,
    previewCommitted: "",
    previewTentative: "",
    draftText: "",
    draftRevision: 0,
    error: null,
    available: true,
  },
  assistant: {
    mode: "capture",
    phase: "idle",
    handsFreeActive: false,
    muted: false,
    speaking: false,
    outputLevel: 0,
    liveTranscript: "",
    statusLabel: null,
    lastReply: null,
    lastToolResults: [],
    recentTurns: [],
    activeBriefingLabel: null,
    pendingBriefingCount: 0,
    error: null,
  },
  voiceSession: null,
};

NodeFS.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: NodePath.join(cache, executable) });
const page = await browser.newPage({
  viewport: { width: 520, height: 420 },
  deviceScaleFactor: 3,
});
await page.addInitScript(() => {
  const listeners = {};
  globalThis.island = listeners;
  globalThis.matterIsland = new Proxy(
    {},
    {
      get: (_, name) =>
        name.startsWith("on") ? (listener) => ((listeners[name] = listener), () => {}) : () => {},
    },
  );
});
await page.route("https://notch.invalid/", (route) =>
  route.fulfill({ contentType: "text/html", body: buildIslandHtml() }),
);
await page.goto("https://notch.invalid/");
// The notch uses the Mac's own font, which this machine lacks. Inter is the closest free one.
const inter = NodeFS.readFileSync(
  NodeFS.globSync(
    NodePath.join(
      root,
      "node_modules/.pnpm/@fontsource-variable+inter@*/node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
    ),
  )[0],
);
await page.addStyleTag({
  content: `@font-face{font-family:Notch;src:url(data:font/woff2;base64,${inter.toString("base64")});font-weight:100 900}
    *{font-family:Notch,sans-serif!important} .cmd,code,pre{font-family:ui-monospace,monospace!important}`,
});
const shot = async (step) => {
  await page.waitForTimeout(1_200);
  await page.screenshot({ path: NodePath.join(out, `notch-${step}.png`), omitBackground: true });
};
const send = (name, value) =>
  page.evaluate(([to, what]) => globalThis.island[to](what), [name, value]);
await send("onDisplayMetrics", {
  hasNotch: true,
  notchWidth: 200,
  notchHeight: 32,
  windowWidth: 520,
});
await send("onSnapshot", { ...snapshot, threads: snapshot.threads.slice(1) });
await shot("working");
await send("onSnapshot", snapshot);
await shot("asks");
await page.mouse.move(260, 16);
await shot("list");
await send("onCommand", { type: "open", reason: "click" });
await shot("open");
await browser.close();
