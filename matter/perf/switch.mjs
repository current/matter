// Chat switches and typing, input to paint. A `--do` script for ui-shot:
//   node matter/ui-shot.mjs --built --scene chat --theme dark --do matter/perf/switch.mjs
// Clicks the sidebar's rows like a person and types into the composer. The first visit to a chat
// is left out. Prints one JSON line: milliseconds, and how much work each step gave the page.

import * as NodeTimersPromises from "node:timers/promises";

const ROUNDS = Number(process.env.MATTER_PERF_ROUNDS ?? 6);
const TEXT = "Please check the release notes again before we ship";

const summary = (values) => {
  const sorted = values.filter((value) => !Number.isNaN(value)).toSorted((a, b) => a - b);
  const at = (part) =>
    Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))]);
  return { count: sorted.length, p50: at(0.5), p95: at(0.95) };
};

export async function measureSwitches(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const work = async () => {
    const { metrics } = await cdp.send("Performance.getMetrics");
    const value = (name) => metrics.find((metric) => metric.name === name).value;
    return {
      styles: value("RecalcStyleCount"),
      layouts: value("LayoutCount"),
      task: value("TaskDuration") * 1000,
      script: value("ScriptDuration") * 1000,
      style: value("RecalcStyleDuration") * 1000,
      layout: value("LayoutDuration") * 1000,
    };
  };
  const watchEvents = () =>
    page.evaluate(() => {
      window.perfEvents = [];
      new PerformanceObserver((list) => {
        for (const { name, duration } of list.getEntries())
          window.perfEvents.push({ name, duration });
      }).observe({ type: "event", durationThreshold: 16 });
    });
  const events = (name) =>
    page.evaluate((wanted) => {
      const found = window.perfEvents.filter((event) => event.name === wanted);
      window.perfEvents = [];
      return found.map((event) => event.duration);
    }, name);

  let keys = await page.evaluate(() =>
    [...document.querySelectorAll("[data-matter-timeline-row]")]
      .filter((row) => row.getBoundingClientRect().height > 0)
      .slice(0, 5)
      .map((row) => row.getAttribute("data-matter-timeline-row")),
  );
  const click = async (key) => {
    const box = await page.locator(`[data-matter-timeline-row="${key}"]`).first().boundingBox();
    const before = await work();
    // Set up before the click, so a slow machine can't miss it.
    await page.evaluate(
      (path) => {
        window.perfShown = new Promise((resolve) => {
          const pressed = new Promise((down) =>
            addEventListener("pointerdown", (event) => down(event.timeStamp), {
              capture: true,
              once: true,
            }),
          );
          // The first painted frame that has left the old chat and holds a transcript.
          const look = () => {
            const row = document.querySelector(".messages-timeline-scroll [data-timeline-row-id]");
            if (location.pathname !== path || row === null) return requestAnimationFrame(look);
            setTimeout(async () => resolve(performance.now() - (await pressed)), 0);
          };
          requestAnimationFrame(look);
          setTimeout(() => resolve(Number.NaN), 3_000);
        });
      },
      `/${key.replace(":", "/")}`,
    );
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    const ms = await page.evaluate(() => window.perfShown);
    // What the switch goes on to do once its first frame is up counts as its work too.
    await NodeTimersPromises.setTimeout(400);
    const after = await work();
    return {
      ms,
      ...Object.fromEntries(Object.keys(before).map((name) => [name, after[name] - before[name]])),
    };
  };
  // Twice: the chat already open cannot be switched to, and a row may open something else.
  for (const key of keys) await click(key);
  const usable = [];
  for (const key of keys) if (!Number.isNaN((await click(key)).ms)) usable.push(key);
  keys = usable;
  await NodeTimersPromises.setTimeout(500);
  const switches = [];
  for (let round = 0; round < ROUNDS; round++)
    for (const key of keys) switches.push(await click(key));
  const pick = (name) => summary(switches.map((step) => step[name]));

  // Each time from the request to the first painted frame of what it opens.
  const opens = async (open, close, selector) => {
    const times = [];
    for (let round = 0; round < ROUNDS; round++) {
      const shown = page.evaluate(
        (wanted) =>
          new Promise((resolve) => {
            let asked = 0;
            const start = (event) => (asked ||= event.timeStamp);
            addEventListener("keydown", start, { capture: true, once: true });
            addEventListener("popstate", start, { capture: true, once: true });
            const look = () => {
              if (!asked || !document.querySelector(wanted)?.checkVisibility())
                return requestAnimationFrame(look);
              setTimeout(() => resolve(performance.now() - asked), 0);
            };
            look();
            setTimeout(() => resolve(Number.NaN), 5_000);
          }),
        selector,
      );
      await open();
      times.push(await shown);
      await NodeTimersPromises.setTimeout(300);
      await close();
      await NodeTimersPromises.setTimeout(400);
    }
    // The first one downloads its code.
    return summary(times.slice(1));
  };
  const go = (path) =>
    page.evaluate((to) => {
      history.pushState(null, "", to);
      dispatchEvent(new PopStateEvent("popstate"));
    }, path);
  const chat = new URL(page.url()).pathname;
  const paletteMs = await opens(
    () => page.keyboard.press("ControlOrMeta+k"),
    () => page.keyboard.press("Escape"),
    "[data-command-palette]",
  );
  const settingsMs = await opens(
    () => go("/settings/appearance"),
    () => go(chat),
    ".mla-settings",
  );

  // The app from nothing to a chat's words, its files already in the browser's cache.
  const loads = [];
  for (let round = 0; round < 4; round++) {
    await page.reload({ waitUntil: "commit" });
    loads.push(
      await page.evaluate(
        () =>
          new Promise((resolve) => {
            const look = () => {
              if (!document.querySelector(".messages-timeline-scroll [data-timeline-row-id]"))
                return requestAnimationFrame(look);
              setTimeout(() => resolve(performance.now()), 0);
            };
            look();
            setTimeout(() => resolve(Number.NaN), 20_000);
          }),
      ),
    );
    await NodeTimersPromises.setTimeout(1_000);
  }
  await watchEvents();

  await events("keydown");
  await page.locator('.ProseMirror[contenteditable="true"]').first().click();
  const before = await work();
  await page.keyboard.type(TEXT, { delay: 60 });
  await NodeTimersPromises.setTimeout(200);
  const after = await work();
  return {
    switchMs: pick("ms"),
    switchTaskMs: pick("task"),
    switchScriptMs: pick("script"),
    switchStyleMs: pick("style"),
    switchLayoutMs: pick("layout"),
    switchStyles: pick("styles"),
    switchLayouts: pick("layouts"),
    paletteMs,
    settingsMs,
    loadMs: summary(loads.slice(1)),
    keyToPaintMs: summary(await events("keydown")),
    keyTaskMs: Math.round(((after.task - before.task) / TEXT.length) * 10) / 10,
  };
}

export default async function run(page) {
  console.log(JSON.stringify(await measureSwitches(page)));
}
