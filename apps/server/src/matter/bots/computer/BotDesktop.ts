// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers -- Owns the Linux display process and its Playwright browser.
import * as NodeChildProcess from "node:child_process";
import * as NodeEvents from "node:events";
import * as NodeFSP from "node:fs/promises";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";
import {
  MATTER_DESKTOP_FILE_BYTES,
  MatterDesktopFilename,
} from "@t3tools/contracts/matterNativeBots";
import * as Schema from "effect/Schema";
import type { BrowserContext, Download, Frame, LaunchOptions, Page } from "playwright-core";
import { MatterBotError } from "../MatterBotStore.ts";
import { botBrowser, botViewport, type BotBrowser } from "./BotBrowser.ts";
import { putDesktopDocument } from "./desktopDocuments.ts";

const require = NodeModule.createRequire(import.meta.url);
const install = "/opt/matter-bot-chrome";

async function within<T>(work: Promise<T>, timeout: number, message: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), timeout);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function focusSignIn(context: BrowserContext, hostname: string, surface?: BotBrowser) {
  // Chromium can restore tabs after launch resolves. A sign-in can also live in an iframe.
  const restored = Promise.withResolvers<Page>();
  const inspect = (frame: Frame) => {
    const url = URL.parse(frame.url());
    if (url?.hostname === hostname && (url.protocol === "https:" || url.protocol === "http:"))
      restored.resolve(frame.page());
  };
  const inspectPage = (page: Page) => {
    for (const frame of page.frames()) inspect(frame);
  };
  context.on("page", inspectPage);
  context.on("framenavigated", inspect);
  try {
    for (const page of context.pages()) inspectPage(page);
    await within(
      restored.promise.then(async (page) => {
        await page.bringToFront();
        surface?.focus(page);
      }),
      2_000,
      "No restored sign-in tab.",
    ).catch(() => undefined);
  } finally {
    context.off("page", inspectPage);
    context.off("framenavigated", inspect);
  }
}

export function startDisplay(documents?: string) {
  const display = NodeChildProcess.spawn(
    "/usr/bin/python3",
    ["-B", NodePath.join(install, "display.py"), ...(documents ? ["--apps", documents] : [])],
    {
      stdio: ["pipe", "pipe", "ignore"],
      env: { PATH: "/usr/bin:/bin", LANG: "C.UTF-8" },
    },
  );
  let ended = false;
  const exited = NodeEvents.EventEmitter.once(display, "close")
    .catch(() => undefined)
    .then(() => {
      ended = true;
    });
  const lines = NodeReadline.createInterface({ input: display.stdout });
  const stop = () => {
    if (!display.stdin.writableEnded) display.stdin.end();
  };
  const close = async () => {
    lines.close();
    stop();
    // The supervisor gives each of its five child processes three seconds to exit.
    await within(exited, 20_000, "The Linux desktop helper did not exit.").catch((error) => {
      display.kill("SIGKILL");
      throw error;
    });
  };
  const ready = async () => {
    const line = await within(
      Promise.race([
        NodeEvents.EventEmitter.once(lines, "line").then(([value]) => String(value)),
        exited.then(() => {
          throw new Error("The Linux desktop helper is unavailable on this host.");
        }),
      ]),
      25_000,
      "The Linux desktop helper did not start.",
    );
    lines.close();
    const endpoints: {
      display: string;
      authority: string;
      watch: string;
      control: string;
      workspace?: boolean;
    } = JSON.parse(line);
    if (
      (endpoints.workspace === true) !== Boolean(documents) ||
      !/^:[0-9]+$/.test(endpoints.display) ||
      !NodePath.isAbsolute(endpoints.authority)
    ) {
      throw new Error("The Linux desktop helper did not open the requested workspace.");
    }
    return endpoints;
  };
  return { ready, stop, close, exited, ended: () => ended };
}

export async function launchBotDesktop(
  directory: string,
  proxy?: LaunchOptions["proxy"],
  signInHost?: string | null,
  documents?: () => Promise<string>,
) {
  const display = startDisplay();
  let context: BrowserContext | undefined;
  let closing: Promise<void> | undefined;
  const shutdown = async () => {
    try {
      // Let Chromium flush the persistent profile before EOF tears down X and VNC.
      if (context && !context.isClosed())
        await within(context.close(), 10_000, "The bot browser did not close.");
    } finally {
      await display.close();
    }
  };
  const close = () => (closing ??= shutdown());
  try {
    const endpoints = await display.ready();
    const { chromium } = require("playwright-core") as typeof import("playwright-core");
    await NodeFSP.mkdir(directory, { mode: 0o700, recursive: true });
    context = await chromium.launchPersistentContext(directory, {
      executablePath: NodePath.join(install, "chrome"),
      headless: false,
      chromiumSandbox: true,
      viewport: null,
      timeout: 30_000,
      // Otherwise every restart appends another blank tab to the restored session.
      ignoreDefaultArgs: ["about:blank"],
      env: { ...process.env, DISPLAY: endpoints.display, XAUTHORITY: endpoints.authority },
      args: [
        "--start-maximized",
        "--restore-last-session",
        "--hide-crash-restore-bubble",
        ...(proxy
          ? ["--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--disable-quic"]
          : []),
      ],
      ...(proxy ? { proxy } : {}),
    });
    context.once("close", display.stop);
    if (documents) keepDownloads(context, documents);
    void display.exited.then(() => close().catch(() => undefined));
    if (signInHost) await focusSignIn(context, signInHost);
    if (display.ended() || context.isClosed())
      throw new Error("The bot desktop stopped during startup.");
    return { context, watch: endpoints.watch, control: endpoints.control, close };
  } catch (error) {
    await close().catch(() => undefined);
    throw error;
  }
}
export async function launchBotBrowser(
  directory: string,
  executablePath: string,
  proxy?: LaunchOptions["proxy"],
  signInHost?: string | null,
  documents?: () => Promise<string>,
) {
  const { chromium } = require("playwright-core") as typeof import("playwright-core");
  await NodeFSP.mkdir(directory, { mode: 0o700, recursive: true });
  const context = await chromium.launchPersistentContext(directory, {
    executablePath,
    headless: true,
    chromiumSandbox: true,
    viewport: botViewport,
    timeout: 30_000,
    args: [
      "--restore-last-session",
      "--hide-crash-restore-bubble",
      ...(proxy
        ? ["--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--disable-quic"]
        : []),
    ],
    ...(proxy ? { proxy } : {}),
  });
  const close = () => within(context.close(), 10_000, "The bot browser did not close.");
  if (documents) keepDownloads(context, documents);
  try {
    const surface = botBrowser(context);
    if (signInHost) await focusSignIn(context, signInHost, surface);
    if (context.isClosed()) throw new Error("The bot browser stopped during startup.");
    return { context, surface, close };
  } catch (error) {
    await close().catch(() => undefined);
    throw error;
  }
}
const isDocumentName = Schema.is(MatterDesktopFilename);
const isBotError = Schema.is(MatterBotError);

async function keepDownload(download: Download, documents: () => Promise<string>) {
  const suggested = download.suggestedFilename().trim();
  const path = await download.path();
  // Only the kinds of file Documents holds; anything else stays in Playwright's temporary folder.
  if (!isDocumentName(suggested) || (await NodeFSP.stat(path)).size > MATTER_DESKTOP_FILE_BYTES)
    return;
  const data = (await NodeFSP.readFile(path)).toString("base64");
  const dir = await documents();
  const dot = suggested.lastIndexOf(".");
  for (let copy = 1; copy <= 20; copy++) {
    const name =
      copy === 1 ? suggested : `${suggested.slice(0, dot)} (${copy})${suggested.slice(dot)}`;
    try {
      return await putDesktopDocument(dir, { name, data });
    } catch (error) {
      if (!(isBotError(error) && error.reason === "conflict")) throw error;
    }
  }
}

/**
 * Files the bot's browser downloads go to its Documents, which its Computer lists and the user
 * can export or drop into a draft. Playwright would otherwise keep them in a temporary folder
 * that nobody can reach and that goes when the browser closes.
 */
function keepDownloads(context: BrowserContext, documents: () => Promise<string>) {
  const watch = (page: Page) =>
    page.on("download", (download) => {
      void keepDownload(download, documents).catch(() => undefined);
    });
  for (const page of context.pages()) watch(page);
  context.on("page", watch);
}

export type BotDesktop = Awaited<ReturnType<typeof launchBotDesktop | typeof launchBotBrowser>>;
