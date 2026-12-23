// What a window that nobody touches costs while agents work. A `--do` script for ui-shot:
//   node matter/ui-shot.mjs --built --scene subagents --theme dark --do matter/perf/live.mjs
// Prints one JSON line. Per-frame numbers compare between machines and refresh rates better than
// CPU percentages do; a headless browser draws at 60 Hz, the Mac's own display at up to 120.
import * as NodeTimersPromises from "node:timers/promises";

const SECONDS = Number(process.env.MATTER_PERF_SECONDS ?? 5);

async function readProcesses(browser) {
  const { processInfo } = await browser.send("SystemInfo.getProcessInfo");
  const cpu = { renderer: 0, GPU: 0 };
  for (const { type, cpuTime } of processInfo) if (type in cpu) cpu[type] += cpuTime;
  return cpu;
}

const readPage = async (cdp) =>
  Object.fromEntries(
    (await cdp.send("Performance.getMetrics")).metrics.map(({ name, value }) => [name, value]),
  );

/** What the main thread did for each of its frames. */
async function trace(browser, ms) {
  const events = [];
  const onData = ({ value }) => events.push(...value);
  browser.on("Tracing.dataCollected", onData);
  await browser.send("Tracing.start", {
    transferMode: "ReportEvents",
    traceConfig: {
      includedCategories: [
        "devtools.timeline",
        "devtools.timeline.frame",
        "disabled-by-default-devtools.timeline",
      ],
    },
  });
  await NodeTimersPromises.setTimeout(ms);
  const complete = new Promise((resolve) => browser.once("Tracing.tracingComplete", resolve));
  await browser.send("Tracing.end");
  await complete;
  browser.off("Tracing.dataCollected", onData);
  const totals = {};
  for (const { name, ph, dur = 0 } of events) {
    if (ph !== "X") continue;
    const total = (totals[name] ??= { count: 0, ms: 0 });
    total.count += 1;
    total.ms += dur / 1000;
  }
  return totals;
}

export async function measureLive(page) {
  await NodeTimersPromises.setTimeout(2_000);
  const cdp = await page.context().newCDPSession(page);
  const browser = await page.context().browser().newBrowserCDPSession();
  await cdp.send("Performance.enable");
  const [cpuBefore, pageBefore] = [await readProcesses(browser), await readPage(cdp)];
  await NodeTimersPromises.setTimeout(SECONDS * 1000);
  const [cpuAfter, pageAfter] = [await readProcesses(browser), await readPage(cdp)];
  const seconds = pageAfter.Timestamp - pageBefore.Timestamp;
  const percent = (before, after) => Math.round(((after - before) / seconds) * 1000) / 10;
  const animations = await page.evaluate(() => {
    const names = {};
    for (const animation of document.getAnimations()) {
      if (animation.playState !== "running") continue;
      const name = animation.animationName ?? "script";
      names[name] = (names[name] ?? 0) + 1;
    }
    return names;
  });
  const totals = await trace(browser, 3_000);
  const per3s = (name) => Math.round((totals[name]?.count ?? 0) / 3);
  // One Commit per frame the main thread made.
  const perFrame = (name) =>
    Math.round(((totals[name]?.ms ?? 0) / Math.max(1, totals.Commit?.count ?? 0)) * 100) / 100;
  return {
    rendererCpuPct: percent(cpuBefore.renderer, cpuAfter.renderer),
    gpuProcessCpuPct: percent(cpuBefore.GPU, cpuAfter.GPU),
    mainThreadPct: percent(pageBefore.TaskDuration, pageAfter.TaskDuration),
    stylePct: percent(pageBefore.RecalcStyleDuration, pageAfter.RecalcStyleDuration),
    scriptPct: percent(pageBefore.ScriptDuration, pageAfter.ScriptDuration),
    mainThreadFramesPerSecond: per3s("Commit"),
    paintsPerSecond: per3s("Paint"),
    perFrameMs: Object.fromEntries(
      ["UpdateLayoutTree", "PrePaint", "Paint", "Layerize", "Commit", "RasterTask"].map((name) => [
        name,
        perFrame(name),
      ]),
    ),
    animations,
    elements: pageAfter.Nodes,
  };
}

export default async function run(page) {
  console.log(JSON.stringify(await measureLive(page)));
}
