// @effect-diagnostics nodeBuiltinImport:off globalTimers:off -- Owns the Linux display process and its Playwright browser.
import * as NodeChildProcess from "node:child_process";
import * as NodeEvents from "node:events";
import * as NodeFSP from "node:fs/promises";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";
import type { BrowserContext, LaunchOptions } from "playwright-core";

const require = NodeModule.createRequire(import.meta.url);
const install = "/opt/matter-bot-chrome";

export async function launchBotDesktop(
  directory: string,
  proxy?: LaunchOptions["proxy"],
  signInHost?: string | null,
) {
  const display = NodeChildProcess.spawn(
    "/usr/bin/python3",
    [NodePath.join(install, "display.py")],
    {
      stdio: ["pipe", "pipe", "ignore"],
    },
  );
  const exited = NodeEvents.EventEmitter.once(display, "close").catch(() => undefined);
  const lines = NodeReadline.createInterface({ input: display.stdout });
  let context: BrowserContext | undefined;
  const close = async () => {
    try {
      await context?.close();
    } finally {
      display.stdin.end();
      await exited;
    }
  };
  try {
    const line = await Promise.race([
      NodeEvents.EventEmitter.once(lines, "line").then(([value]) => String(value)),
      exited.then(() => {
        throw new Error("The Linux desktop helper is unavailable on this host.");
      }),
    ]);
    lines.close();
    const endpoints: { display: string; authority: string; watch: string; control: string } =
      JSON.parse(line);
    const { chromium } = require("playwright-core") as typeof import("playwright-core");
    await NodeFSP.mkdir(directory, { mode: 0o700, recursive: true });
    context = await chromium.launchPersistentContext(directory, {
      executablePath: NodePath.join(install, "chrome"),
      headless: false,
      chromiumSandbox: true,
      viewport: null,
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
    if (signInHost) {
      // Playwright adds a blank startup tab beside Chromium's restored tabs.
      const restored = await Promise.any(
        context.pages().map(async (page) => {
          await page.waitForURL((url) => url.hostname === signInHost, {
            timeout: 2_000,
            waitUntil: "commit",
          });
          return page;
        }),
      ).catch(() => null);
      if (restored) await restored.bringToFront();
    }
    const browser = context;
    void exited.then(() => browser.close().catch(() => undefined));
    browser.once("close", () => display.stdin.end());
    return { context: browser, watch: endpoints.watch, control: endpoints.control, close };
  } catch (error) {
    await close();
    throw error;
  }
}
export type BotDesktop = Awaited<ReturnType<typeof launchBotDesktop>>;
