// Renders every completion sound family to WAV, prints the checks and draws contact-sheet.png.
// Run from the repo root: node sound-options/render.mjs [--sheet]
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import {
  MATTER_COMPLETION_SOUND_FAMILIES,
  encodeMatterCompletionSoundWav,
} from "../matter/notification-sounds/completionSounds.ts";

const DIR = import.meta.dirname;
const RATE = 48_000;
const db = (value) => 10 * Math.log10(Math.max(value, 1e-12));

/** Reads the samples back out of the WAV file, so the checks cover what a player gets. */
function readWav(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  if (view.getUint32(24, true) !== RATE || view.getUint16(34, true) !== 16) throw new Error("rate");
  return Float64Array.from({ length: view.getUint32(40, true) / 2 }, (_, index) => {
    return view.getInt16(44 + index * 2, true) / 0x8000;
  });
}

function fft(re, im) {
  const size = re.length;
  for (let i = 1, j = 0; i < size; i += 1) {
    let bit = size >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let half = 1; half < size; half *= 2) {
    for (let k = 0; k < half; k += 1) {
      const cos = Math.cos((-Math.PI * k) / half);
      const sin = Math.sin((-Math.PI * k) / half);
      for (let a = k; a < size; a += half * 2) {
        const b = a + half;
        const x = re[b] * cos - im[b] * sin;
        const y = re[b] * sin + im[b] * cos;
        re[b] = re[a] - x;
        im[b] = im[a] - y;
        re[a] += x;
        im[a] += y;
      }
    }
  }
}

function power(samples, start, size, pad = size) {
  const re = new Float64Array(pad);
  const im = new Float64Array(pad);
  for (let i = 0; i < size; i += 1) {
    re[i] = (samples[start + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
  }
  fft(re, im);
  return Float64Array.from({ length: pad / 2 }, (_, i) => re[i] ** 2 + im[i] ** 2);
}

function biquad(samples, [b0, b1, b2, a1, a2]) {
  let [x1, x2, y1, y2] = [0, 0, 0, 0];
  return samples.map((x) => {
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    [x2, x1, y2, y1] = [x1, x, y1, y];
    return y;
  });
}

/** Loudest 400 ms after the ITU-R BS.1770 weighting for 48 kHz. */
function loudness(samples) {
  const shelf = [
    1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585,
  ];
  const weighted = biquad(biquad(samples, shelf), [1, -2, 1, -1.99004745483398, 0.99007225036621]);
  const size = RATE * 0.4;
  let best = 0;
  for (let start = 0; start === 0 || start + size <= weighted.length; start += 480) {
    let sum = 0;
    for (let i = start; i < Math.min(start + size, weighted.length); i += 1)
      sum += weighted[i] ** 2;
    best = Math.max(best, sum / size);
  }
  return db(best) - 0.691;
}

function measure(samples) {
  const peak = samples.reduce((max, x) => Math.max(max, Math.abs(x)), 0);
  const size = 65_536;
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  re.set(samples);
  fft(re, im);
  let total = 0;
  let high = 0;
  let moment = 0;
  for (let i = 1; i < size / 2; i += 1) {
    const energy = re[i] ** 2 + im[i] ** 2;
    const hz = (i * RATE) / size;
    total += energy;
    moment += energy * hz;
    if (hz > 8000) high += energy;
  }
  // The largest jump between neighbouring samples in the first and last 2 ms: a click would show.
  const step = (from, to) => {
    let max = 0;
    for (let i = Math.max(1, from); i < to; i += 1) {
      max = Math.max(max, Math.abs(samples[i] - samples[i - 1]));
    }
    return max;
  };
  return {
    ms: Math.round((samples.length / RATE) * 1000),
    peakDb: (20 * Math.log10(peak)).toFixed(1),
    lufs: loudness(samples).toFixed(1),
    centroidHz: Math.round(moment / total),
    above8kDb: db(high / total).toFixed(0),
    first: samples[0].toFixed(5),
    last: samples.at(-1).toFixed(5),
    startStepDb: (20 * Math.log10(step(0, 96) || 1e-6)).toFixed(0),
    endStepDb: (20 * Math.log10(step(samples.length - 96, samples.length) || 1e-6)).toFixed(0),
  };
}

const COLUMNS = 220;
const ROWS = 110;
const TOP_HZ = 12_000;
const LOW_HZ = 100;

/** Rows of 0..1 levels over 70 dB on a log frequency axis, at one shared time and level scale. */
function spectrogram(samples, seconds) {
  const size = 2048;
  const cells = [];
  const padded = new Float64Array(samples.length + size * 2);
  padded.set(samples, size);
  for (let column = 0; column < COLUMNS; column += 1) {
    const middle = Math.round((column / COLUMNS) * seconds * RATE);
    const bins = power(padded, middle + size - size / 2, size, size * 2);
    const line = [];
    for (let row = 0; row < ROWS; row += 1) {
      const hz = TOP_HZ * (LOW_HZ / TOP_HZ) ** (row / (ROWS - 1));
      const level = db(bins[Math.round((hz * size * 2) / RATE)] / (size / 4) ** 2);
      line.push(Math.round(Math.min(1, Math.max(0, (level + 85) / 70)) * 100) / 100);
    }
    cells.push(line);
  }
  return cells;
}

const sounds = [];
for (const family of Object.keys(MATTER_COMPLETION_SOUND_FAMILIES)) {
  for (const [id, moment] of [
    ["arp", "finished"],
    ["ding", "subagent"],
  ]) {
    const wav = encodeMatterCompletionSoundWav(id, family);
    NodeFS.writeFileSync(NodePath.join(DIR, `${family}-${moment}.wav`), wav);
    sounds.push({ family, moment, samples: readWav(wav) });
  }
}
console.table(
  Object.fromEntries(sounds.map((s) => [`${s.family}-${s.moment}`, measure(s.samples)])),
);

if (process.argv.includes("--sheet")) {
  const require = NodeModule.createRequire(import.meta.url);
  const { chromium } = require("playwright");
  const data = sounds.map(({ family, moment, samples }) => {
    const seconds = moment === "finished" ? 0.9 : 0.36;
    const buckets = 440;
    const wave = Array.from({ length: buckets }, (_, i) => {
      const from = Math.floor((i / buckets) * seconds * RATE);
      const slice = samples.slice(from, from + Math.ceil((seconds * RATE) / buckets));
      return slice.length ? [Math.min(...slice), Math.max(...slice)] : null;
    });
    return {
      family,
      moment,
      seconds,
      wave,
      cells: spectrogram(samples, seconds),
      stats: measure(samples),
    };
  });
  const browser = await chromium.launch();
  const page = await browser.newPage({
    viewport: { width: 1200, height: 100 },
    deviceScaleFactor: 2,
  });
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>
    body{margin:0;padding:32px;background:#fcfcfb;color:#0b0b0b;font:13px/1.4 system-ui,sans-serif}
    h1{font-size:18px;font-weight:600;margin:0}p{margin:4px 0 20px;color:#52514e}
    .row{display:grid;grid-template-columns:70px 660px 1fr;gap:20px;margin-bottom:22px}
    .row>b{font-size:14px;font-weight:600;padding-top:2px}small{color:#52514e;font-size:11px;display:block;margin-bottom:4px}
    canvas{display:block;width:100%}</style>
    <h1>Completion sounds: five families</h1>
    <p>Finished on the left, subagent on the right. Waveforms share one level scale (full height is -6 dBFS). Spectrograms run from 100 Hz to 12 kHz; darker is louder, over 70 dB.</p><main></main>`);
  await page.evaluate((sheet) => {
    const main = document.querySelector("main");
    let row;
    for (const s of sheet) {
      if (s.moment === "finished") {
        row = main.appendChild(document.createElement("div"));
        row.className = "row";
        row.appendChild(document.createElement("b")).textContent = s.family;
      }
      const cell = row.appendChild(document.createElement("div"));
      cell.appendChild(document.createElement("small")).textContent =
        `${s.stats.ms} ms, peak ${s.stats.peakDb} dBFS, ${s.stats.lufs} LUFS`;
      const width = cell.clientWidth;
      const canvas = cell.appendChild(document.createElement("canvas"));
      canvas.width = width * 2;
      canvas.height = 196 * 2;
      const g = canvas.getContext("2d");
      g.scale(2, 2);
      const left = 30;
      const plot = width - left;
      const waveH = 60;
      const specTop = waveH + 8;
      const specH = 110;
      const ink = "#52514e";
      g.fillStyle = "#e4e3df";
      g.fillRect(left, waveH / 2 - 0.5, plot, 1);
      g.fillStyle = "#2a78d6";
      s.wave.forEach((bucket, i) => {
        if (!bucket) return;
        const y = (v) => waveH / 2 - v * waveH;
        const h = Math.max(1, y(bucket[0]) - y(bucket[1]));
        g.fillRect(left + (i / s.wave.length) * plot, y(bucket[1]), plot / s.wave.length + 0.3, h);
      });
      s.cells.forEach((line, x) =>
        line.forEach((v, y) => {
          const mix = (a, b) => Math.round(a + (b - a) * v);
          g.fillStyle = `rgb(${mix(244, 13)},${mix(247, 54)},${mix(251, 107)})`;
          g.fillRect(
            left + (x / s.cells.length) * plot,
            specTop + (y / line.length) * specH,
            plot / s.cells.length + 0.5,
            specH / line.length + 0.5,
          );
        }),
      );
      g.fillStyle = ink;
      g.font = "10px system-ui, sans-serif";
      g.textAlign = "right";
      g.textBaseline = "middle";
      for (const hz of [200, 1000, 8000]) {
        const y = specTop + (Math.log(12000 / hz) / Math.log(120)) * specH;
        g.fillText(hz >= 1000 ? `${hz / 1000}k` : hz, left - 5, y);
        g.fillRect(left - 3, y - 0.5, 3, 1);
      }
      g.textAlign = "center";
      g.textBaseline = "top";
      for (let t = 0; t < s.seconds - 0.02; t += s.moment === "finished" ? 0.2 : 0.1) {
        g.fillText(`${Math.round(t * 1000)} ms`, left + (t / s.seconds) * plot + (t ? 0 : 10), 182);
      }
    }
  }, data);
  await page.screenshot({ path: NodePath.join(DIR, "contact-sheet.png"), fullPage: true });
  await browser.close();
}
