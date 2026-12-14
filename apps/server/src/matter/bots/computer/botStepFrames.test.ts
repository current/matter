// oxlint-disable effecttsgo/node-builtin-import -- Exercises the on-disk trail and a real Chromium page.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as DateTime from "effect/DateTime";
import { chromium, type Browser } from "playwright-core";
import { afterAll, beforeAll, expect, it } from "vite-plus/test";
import { botStepFrames, captureStep } from "./botStepFrames.ts";

const day = 24 * 60 * 60_000;
const step = (at: number, threadId = "chat") => ({
  at: DateTime.formatIso(DateTime.makeUnsafe(at)),
  kind: "click" as const,
  ok: true,
  host: "example.org",
  threadId,
});

it("keeps a week, the step limit and the byte budget per bot, deleting dropped frames", async () => {
  const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "bot-frames-"));
  const bot = NodeCrypto.randomUUID();
  let now = 10 * day;
  const trail = botStepFrames(dir, () => now, { steps: 5, bytes: 10 });
  const folder = NodePath.join(dir, "matter-bot-frames", bot);
  const jpeg = new Uint8Array(4);
  const old = await trail.add(bot, step(now - 8 * day), { frame: "saved", jpeg });
  const first = await trail.add(bot, step(now - 2), { frame: "saved", jpeg });
  // Settled earlier than the step before it: ordered by time, not by arrival.
  const second = await trail.add(bot, step(now - 3, "other"), { frame: "saved", jpeg });
  const third = await trail.add(bot, step(now - 1), { frame: "secure" });
  expect((await trail.list(bot, { limit: 500 })).map((entry) => entry.id)).toEqual([
    second.id,
    first.id,
    third.id,
  ]);
  expect(await trail.frame(bot, old.id)).toBeNull();
  expect(await trail.list(bot, { limit: 500, threadId: "other" })).toEqual([second]);
  // A third 4-byte frame passes the 10-byte budget and drops the oldest step with its file.
  await trail.add(bot, step(now), { frame: "saved", jpeg });
  expect(await trail.frame(bot, second.id)).toBeNull();
  expect(await trail.frame(bot, first.id)).toEqual(Buffer.from(jpeg));
  expect((await NodeFSP.readdir(folder)).filter((name) => name.endsWith(".jpg"))).toHaveLength(2);
  for (let index = 0; index < 5; index++) await trail.add(bot, step(now + 1), { frame: "none" });
  const kept = await trail.list(bot, { limit: 500 });
  expect(kept).toHaveLength(5);
  expect(kept.every((entry) => entry.frame === "none")).toBe(true);
  now += 8 * day;
  expect(await trail.list(bot, { limit: 500 })).toEqual([]);
  expect(await NodeFSP.readdir(folder)).toEqual(["index.json"]);

  await NodeFSP.writeFile(NodePath.join(folder, "index.json"), "{");
  expect(await trail.list(bot, { limit: 500 })).toEqual([]);
  expect((await NodeFSP.readdir(folder)).some((name) => name.includes(".corrupt-"))).toBe(true);
  await expect(trail.list("../escape", { limit: 1 })).rejects.toThrow();
  await NodeFSP.rm(dir, { recursive: true, force: true });
});

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
});
afterAll(async () => {
  await browser?.close();
});

it("never keeps a frame while a password, code or card field shows in any frame", async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const pages: Record<string, string> = {
    "http://shop.test/": "<h1>Cart</h1>",
    "http://shop.test/login": '<input TYPE="PASSWORD">',
    "http://shop.test/pay": '<iframe src="http://pay.test/card"></iframe>',
    "http://pay.test/card": '<input autocomplete="cc-number">',
    "http://shop.test/hidden": '<input type="password" style="display:none">',
  };
  await page.route("**/*", (route) =>
    route.fulfill({ contentType: "text/html", body: pages[route.request().url()] ?? "" }),
  );
  await page.goto("http://shop.test/");
  const plain = await captureStep(page, 640);
  expect(plain).toMatchObject({ host: "shop.test", frame: "saved" });
  // A JPEG at the requested width: 640 × 400 for a 1280 × 800 viewport.
  const jpeg = Buffer.from(plain.jpeg!);
  expect(jpeg.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
  for (const path of ["login", "pay"]) {
    await page.goto("http://shop.test/" + path);
    expect(await captureStep(page, 640)).toEqual({
      host: "shop.test",
      frame: "secure",
      viewport: { width: 1280, height: 800 },
    });
  }
  await page.goto("http://shop.test/hidden");
  expect((await captureStep(page, 320)).frame).toBe("saved");
  // Zero-sized, so not visible, but focused: typing would still show in later frames.
  await page.evaluate(`{
    const input = document.querySelector("input");
    input.style.cssText = "width:0;height:0;padding:0;border:0";
    input.focus();
  }`);
  expect((await captureStep(page, 320)).frame).toBe("secure");
  await page.goto("about:blank");
  expect(await captureStep(page, 640)).toEqual({ host: null, frame: "none" });
  await context.close();
});
