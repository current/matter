import { ISLAND_PROVIDER_GLYPHS, ISLAND_PROVIDER_MONOGRAMS } from "./islandGlyphs.ts";
import { islandModelRuntime } from "./islandModel.ts";
import {
  ISLAND_CONTENT_TRANSITIONS,
  ISLAND_LIVE_TEXT,
  ISLAND_ROW_PRESENCE,
  ISLAND_SHIMMER,
  ISLAND_SPRINGS,
  islandMotionCssVariables,
} from "./islandMotion.ts";
import { SIRI_FLUID_DOTS_FRAG, SIRI_WAVE_FRAG, SIRI_WAVE_VERT } from "./siriWaveShaders.ts";

/**
 * The notch renderer: a self-contained data: URL document. The outline is Alcove's notch path,
 * and it, the body and the content move on CSS transitions with spring-sampled `linear()`
 * easings, so nothing runs once a state settles. The pure logic is `islandModelRuntime`,
 * embedded by source.
 */
export function buildIslandHtml(botFaces: readonly string[] = []): string {
  const shadersJson = JSON.stringify({
    vert: SIRI_WAVE_VERT,
    wave: SIRI_WAVE_FRAG,
    fluidDots: SIRI_FLUID_DOTS_FRAG,
  });
  const glyphsJson = JSON.stringify({
    botFaces,
    marks: ISLAND_PROVIDER_GLYPHS,
    monograms: ISLAND_PROVIDER_MONOGRAMS,
  });
  const reducedMotionVars = Object.keys(ISLAND_SPRINGS)
    .map((name) => `--island-dur-${name}: 0ms;`)
    .join(" ");
  const t = ISLAND_CONTENT_TRANSITIONS;
  const sh = ISLAND_SHIMMER;
  const lt = ISLAND_LIVE_TEXT;
  const rp = ISLAND_ROW_PRESENCE;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Matter Island</title>
<style>
  :root {
    ${islandMotionCssVariables()}
    --fg: #f5f5f7;
    --muted: rgba(245, 245, 247, 0.62);
    --subtle: rgba(245, 245, 247, 0.42);
    --faint: rgba(255, 255, 255, 0.07);
    --surface: rgba(255, 255, 255, 0.08);
    --surface-hover: rgba(255, 255, 255, 0.13);
    --amber: #ffb224;
    --red: #ff5f57;
    --green: #3dd68c;
    --send: #e5484d;
    --accent: #ededef;
    --amber-ink: var(--amber);
    --red-ink: var(--red);
    --shell-fill: #000;
    --rim: rgba(255, 255, 255, 0.1);
    --shell-ease: var(--island-ease-settle);
    --shell-dur: var(--island-dur-settle);
    --sx: 1;
    --sy: 1;
  }
  @media (prefers-reduced-motion: reduce) {
    :root { ${reducedMotionVars} }
    .swap-in, .content-in, .content-out, .tick, .v-grow, .v-swap { animation: none !important; }
    .v-wave { transition: none; }
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0; width: 100%; height: 100%; overflow: hidden; background: transparent;
    color: var(--fg); font: 13px/1.35 -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif;
    -webkit-font-smoothing: antialiased; user-select: none; cursor: default;
  }
  #island {
    position: absolute; inset: 0; transform-origin: 50% 0; pointer-events: none;
    transform: scale(var(--sx), var(--sy));
    transition: transform var(--island-dur-hover) var(--island-ease-hover);
  }
  #island.is-pressed { transition-duration: var(--island-dur-press); transition-timing-function: var(--island-ease-press); }
  #frame { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
  #frame path { transition: d var(--shell-dur) var(--shell-ease), opacity 200ms ease-out; }
  #fill { fill: var(--shell-fill); }
  #rim { fill: none; stroke: var(--rim); stroke-width: 1; opacity: 0; }
  .mode-open #rim, .mode-voice-open #rim, .is-pill #rim { opacity: 1; }
  /* An analytic box shadow, not drop-shadow: re-blurring the morphing outline each frame stalled the GPU. */
  .mode-open #body, .mode-hud #body, .mode-voice-open #body { box-shadow: 0 14px 36px rgba(0, 0, 0, 0.5); }
  .is-hidden #frame path { opacity: 0; transition: d var(--shell-dur) var(--shell-ease), opacity 160ms ease-out var(--island-dur-collapse); }
  #body {
    position: absolute; top: 0; left: 50%; transform: translateX(-50%); overflow: hidden; pointer-events: auto;
    width: 200px; height: 32px; border-radius: 0 0 12px 12px;
    transition:
      width var(--shell-dur) var(--shell-ease),
      height var(--shell-dur) var(--shell-ease),
      border-radius var(--shell-dur) var(--shell-ease);
  }
  .is-hidden #body { pointer-events: none; }
  .is-pill #body { top: 6px; }

  /* Single-row wings: content either side of a pure-black dead zone over the camera. */
  #bar { position: absolute; top: 0; left: 0; right: 0; height: var(--bar-h, 32px); display: flex; align-items: center; }
  .wing { flex: 1 1 0; min-width: 0; height: 100%; display: flex; align-items: center; gap: 7px; }
  #wing-left { justify-content: center; }
  #wing-right { justify-content: center; }
  .mode-hud .wing { padding: 0 14px; }
  .mode-open .wing { padding: 0 20px; }
  .mode-hud #wing-left > * { width: 18px; display: inline-flex; justify-content: center; }
  .mode-hud #wing-left, .mode-open #wing-left { justify-content: flex-start; }
  .mode-hud #wing-right, .mode-open #wing-right { justify-content: flex-end; }
  .dead { flex: none; width: var(--notch-w, 200px); height: 100%; }
  .wing > * { flex: none; }
  .wing > .grow { flex: 0 1 auto; min-width: 0; }
  .swap-in { animation: island-swap var(--island-dur-morph) var(--island-ease-morph) both; }
  @keyframes island-swap {
    from { opacity: 0; transform: scale(${t.swap.scale}); filter: blur(${t.swap.blur}px); }
    to { opacity: 1; transform: none; filter: none; }
  }
  .tick { animation: island-tick 150ms cubic-bezier(0.22, 1, 0.36, 1); }
  @keyframes island-tick {
    from { opacity: 0.55; transform: translateY(-2px); filter: blur(1px); }
    to { opacity: 1; transform: none; filter: none; }
  }

  .hud-label { font-size: 13.5px; font-weight: 600; letter-spacing: -0.02em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .hud-label.amber { color: var(--amber); }
  .hud-label.red { color: var(--red); }
  .hud-label.green { color: var(--green); }
  #hudrow { position: absolute; left: 0; right: 0; top: var(--bar-h, 32px); height: 34px; padding: 0 14px 4px;
    display: flex; align-items: center; gap: 9px; }
  #hudrow > * { flex: none; }
  #hudrow > .hud-detail { flex: 0 1 auto; }
  .hud-title { flex: 1 1 auto; min-width: 0; font-size: 13px; font-weight: 500; letter-spacing: -0.01em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .hud-detail { font-size: 12px; color: var(--subtle); max-width: 120px; }
  .hud-num { min-width: 22px; text-align: right; font-size: 13.5px; font-weight: 650; font-variant-numeric: tabular-nums; letter-spacing: -0.015em; color: rgba(255,255,255,0.86); }
  .slider { position: relative; width: 68px; height: 5px; border-radius: 2.5px; background: rgba(255,255,255,0.2); overflow: hidden; }
  .slider i { position: absolute; inset: 0 auto 0 0; border-radius: inherit; background: #fff; transition: width var(--island-dur-settle) var(--island-ease-settle); }
  .summary { font-size: 12.5px; font-weight: 600; letter-spacing: -0.01em; color: var(--muted); white-space: nowrap; }
  .summary .amber { color: var(--amber); }

  /* Live text glint & swap (exact port of matter/shimmer.css); glint runs only while open or in HUD. */
  [data-matter-shimmer] { width: fit-content; max-width: 100%; }
  .matter-live { display: inline-grid; min-width: 0; max-width: 100%; }
  .matter-live[hidden] { display: none; }
  .matter-live > * { min-width: 0; overflow: hidden; grid-area: 1 / 1; justify-self: start; text-overflow: ellipsis; white-space: nowrap; }
  .matter-glint { position: absolute; inset: 0; display: none; overflow: clip; container-type: inline-size; pointer-events: none; text-overflow: inherit; }
  .matter-glint-band { position: absolute; top: 0; bottom: 0; left: 0; width: 4.6em; overflow: clip; text-overflow: inherit;
    mask-image: linear-gradient(90deg, transparent 0, rgb(0 0 0 / 15%) 0.85em, rgb(0 0 0 / 50%) 1.6em, rgb(0 0 0 / 85%) 2.1em, #000 2.65em, rgb(0 0 0 / 85%) 3.15em, rgb(0 0 0 / 50%) 3.55em, rgb(0 0 0 / 15%) 4.05em, transparent 4.6em);
    transform: translateX(-4.6em);
    animation: matter-glint-band var(--matter-shimmer-time, ${sh.defaultTimeSec}s) linear infinite;
    animation-delay: calc(var(--matter-shimmer-wait, 0ms) - var(--matter-shimmer-time, ${sh.defaultTimeSec}s) * var(--matter-shimmer-phase, 0)); }
  .matter-glint-words { position: absolute; top: 0; bottom: 0; left: 0; width: 100cqi; overflow: hidden; text-overflow: inherit;
    background: linear-gradient(currentColor, currentColor); -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent; }
  .matter-glint-band > .matter-glint-words { background: var(--matter-shimmer-ink); -webkit-background-clip: text; background-clip: text;
    transform: translateX(4.6em); animation: inherit; animation-name: matter-glint-words; }
  .matter-glint-words::before { content: attr(data-text); }
  @keyframes matter-glint-band { from { transform: translateX(-4.6em); } to { transform: translateX(calc(100cqi + ${sh.extraTravelEm - 4.6}em)); } }
  @keyframes matter-glint-words { from { transform: translateX(4.6em); } to { transform: translateX(calc(-100cqi - ${sh.extraTravelEm - 4.6}em)); } }
  @media (prefers-reduced-motion: no-preference) {
    .mode-open [data-matter-shimmer],
    .mode-hud [data-matter-shimmer] {
      color: #6e6e73;
      --matter-shimmer-ink: #fff;
      background-image:
        linear-gradient(
          90deg,
          transparent 0,
          color-mix(in oklab, var(--matter-shimmer-ink) 15%, transparent) 0.85em,
          color-mix(in oklab, var(--matter-shimmer-ink) 50%, transparent) 1.6em,
          color-mix(in oklab, var(--matter-shimmer-ink) 85%, transparent) 2.1em,
          var(--matter-shimmer-ink) 2.65em,
          color-mix(in oklab, var(--matter-shimmer-ink) 85%, transparent) 3.15em,
          color-mix(in oklab, var(--matter-shimmer-ink) 50%, transparent) 3.55em,
          color-mix(in oklab, var(--matter-shimmer-ink) 15%, transparent) 4.05em,
          transparent 4.6em
        ),
        linear-gradient(currentColor, currentColor);
      background-position: -4.6em 0, 0 0;
      background-repeat: no-repeat;
      background-size: 4.6em 100%, 100% 100%;
      -webkit-background-clip: text;
      background-clip: text;
      -webkit-text-fill-color: transparent;
      animation: var(--matter-shimmer-name, matter-shimmer) var(--matter-shimmer-time, ${sh.defaultTimeSec}s) linear infinite;
      animation-delay: calc(var(--matter-shimmer-time, ${sh.defaultTimeSec}s) * var(--matter-shimmer-phase, 0) * -1);
    }
    /* The band without the painting (matter/shimmer.css's .matter-glint). */
    :is(.mode-open, .mode-hud) [data-matter-shimmer][data-matter-glint] {
      --matter-shimmer-name: none;
      position: relative;
      background: none;
    }
    :where(.mode-open, .mode-hud) :where([data-matter-shimmer]) > .matter-glint { display: block; }
    .matter-live-in { animation: matter-live-in ${lt.inMs}ms linear ${lt.inDelayMs}ms backwards; }
    .mode-open .matter-live-in[data-matter-shimmer],
    .mode-hud .matter-live-in[data-matter-shimmer] {
      --matter-shimmer-wait: ${lt.shimmerDelayMs}ms;
      animation:
        matter-live-in ${lt.inMs}ms linear ${lt.inDelayMs}ms backwards,
        var(--matter-shimmer-name, matter-shimmer) var(--matter-shimmer-time, ${sh.defaultTimeSec}s) linear calc(${lt.shimmerDelayMs}ms - var(--matter-shimmer-time, ${sh.defaultTimeSec}s) * var(--matter-shimmer-phase, 0)) infinite;
    }
    .matter-live-out { animation: matter-live-out ${lt.outMs}ms linear forwards; }
    .mode-open .content-out [data-matter-shimmer],
    .mode-open .row[data-presence="exit"] [data-matter-shimmer] {
      background-image: none;
      -webkit-text-fill-color: currentColor;
      animation: none;
    }
    .mode-open .content-out .matter-glint,
    .mode-open .row[data-presence="exit"] .matter-glint { display: none; }
    .mode-open .row:nth-child(3n + 2) [data-matter-shimmer] {
      --matter-shimmer-phase: 0.44;
    }
    .mode-open .row:nth-child(3n) [data-matter-shimmer] {
      --matter-shimmer-phase: 0.88;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .matter-live-out { opacity: 0; animation: matter-live-out 1ms forwards; }
    .matter-live-in { animation: matter-live-in 1ms; }
  }
  @media (forced-colors: active) {
    .matter-glint.matter-glint { display: none; }
    [data-matter-shimmer] { background-image: none; -webkit-text-fill-color: currentColor; animation: none; }
  }
  @keyframes matter-shimmer {
    from { background-position: -4.6em 0, 0 0; }
    to { background-position: calc(100% + ${sh.extraTravelEm}em) 0, 0 0; }
  }
  @keyframes matter-live-out {
    0% { opacity: 1; translate: 0 0; }
    16.667% { opacity: 0.77; translate: 0 -0.043em; }
    33.333% { opacity: 0.53; translate: 0 -0.085em; }
    50% { opacity: 0.36; translate: 0 -0.107em; }
    66.667% { opacity: 0.15; translate: 0 -0.15em; }
    83.333% { opacity: 0.02; translate: 0 -0.17em; }
    100% { opacity: 0; translate: 0 -0.19em; }
  }
  @keyframes matter-live-in {
    0% { opacity: 0; translate: 0 0.21em; }
    12.5% { opacity: 0.12; translate: 0 0.19em; }
    25% { opacity: 0.28; translate: 0 0.15em; }
    37.5% { opacity: 0.45; translate: 0 0.126em; }
    50% { opacity: 0.58; translate: 0 0.084em; }
    62.5% { opacity: 0.74; translate: 0 0.063em; }
    75% { opacity: 0.83; translate: 0 0.042em; }
    87.5% { opacity: 0.92; translate: 0 0.021em; }
    100% { opacity: 1; translate: 0 0; }
  }

  .glyph { width: 16px; height: 16px; display: inline-flex; align-items: center; justify-content: center; color: var(--fg); }
  .glyph svg { width: 16px; height: 16px; fill: currentColor; }
  .glyph.monogram { font-weight: 650; font-size: 9px; line-height: 1; border-radius: 4px; border: 1.25px solid rgba(255,255,255,0.5); }
  .pi { width: 18px; height: 18px; flex: none; display: inline-flex; align-items: center; justify-content: center; border-radius: 5px; overflow: hidden; }
  .pi img { width: 100%; height: 100%; object-fit: contain; }
  .pi.mono { font: 700 10.5px/1 -apple-system, BlinkMacSystemFont, system-ui, sans-serif; background: color-mix(in srgb, currentColor 24%, transparent); }
  .pi.emoji { font-size: 14px; line-height: 1; }
  .pi.svg svg { width: 15px; height: 15px; }
  .pi .glyph, .pi .glyph svg { width: 15px; height: 15px; }
  .ring { width: 16px; height: 16px; display: block; }
  .ring circle { fill: none; stroke-width: 2.25; }
  .count { font-variant-numeric: tabular-nums; font-weight: 600; font-size: 13px; }
  .alert { display: inline-flex; align-items: center; gap: 5px; color: var(--amber); }
  .alert i { width: 8px; height: 8px; border-radius: 4px; background: var(--amber); }
  .bang { color: var(--red); font-weight: 800; font-size: 15px; }
  .ok svg { width: 15px; height: 15px; stroke: var(--green); fill: none; stroke-width: 2.4; stroke-linecap: round; stroke-linejoin: round; }
  .phase { width: 14px; height: 14px; flex: none; display: inline-flex; color: var(--muted); }
  .phase svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
  .phase svg.stack { width: 16px; height: 16px; stroke-width: 2; }
  .phase:has(svg.stack) { width: 16px; height: 16px; }
  #island:not(.mode-open):not(.mode-hud) .wing .phase { width: 16px; height: 16px; color: var(--fg); }
  #island:not(.mode-open):not(.mode-hud) .wing .phase svg { width: 16px; height: 16px; }
  #island:not(.mode-open):not(.mode-hud) .wing .phase svg.stack { width: 18px; height: 18px; stroke-width: 1.8; }
  .phase.input i { width: 7px; height: 7px; margin: auto; border-radius: 50%; background: var(--amber); }
  #wave { width: 56px; height: 24px; display: block; }

  /* Open panel */
  #panel { position: absolute; left: 0; right: 0; top: var(--bar-h, 32px); padding: 4px 12px 12px; }
  .content-in { animation: island-in ${t.insert.durationMs}ms cubic-bezier(0.22, 1, 0.36, 1) ${t.insert.delayMs}ms both; }
  .content-out { position: absolute; top: 4px; left: 12px; right: 12px; pointer-events: none;
    animation: island-out ${t.remove.durationMs}ms cubic-bezier(0.4, 0, 1, 1) both; }
  @keyframes island-in {
    from { opacity: 0; filter: blur(${t.insert.blur}px); transform: translateY(${t.insert.y}px); }
    to { opacity: 1; filter: none; transform: none; }
  }
  @keyframes island-out {
    from { opacity: 1; filter: none; transform: none; }
    to { opacity: 0; filter: blur(${t.remove.blur}px); transform: translateY(${t.remove.y}px); }
  }
  button { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: default; }
  .rows { display: flex; flex-direction: column; gap: 2px; max-height: 384px; overflow-y: auto; scrollbar-width: none; }
  .rows.has-more { mask-image: linear-gradient(to bottom, #000 calc(100% - 32px), transparent); }
  .row { flex: none; border-radius: 16px; }
  .row:not(:only-child) { --row-gap: -2px; }
  @media (prefers-reduced-motion: no-preference) {
    .row[data-presence="enter"] {
      overflow: clip;
      animation: island-row-open ${rp.openMs}ms cubic-bezier(0.32, 0.72, 0, 1) backwards;
    }
    .row[data-presence="enter"] > * {
      transform-origin: left center;
      animation:
        island-row-fade ${rp.fadeMs}ms linear ${rp.popDelayMs}ms backwards,
        island-row-pop ${rp.popMs}ms cubic-bezier(0.3, 1.4, 0.6, 1) ${rp.popDelayMs}ms backwards;
    }
    .row[data-presence="exit"] {
      overflow: clip;
      animation: island-row-close ${rp.closeMs}ms cubic-bezier(0.32, 0.72, 0, 1) ${rp.closeDelayMs}ms forwards;
    }
    .row[data-presence="exit"] > * {
      transform-origin: left center;
      animation: island-row-leave ${rp.leaveMs}ms cubic-bezier(0.4, 0, 1, 1) forwards;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .row[data-presence="enter"] { animation: island-row-open 1ms; }
    .row[data-presence="exit"] { animation: island-row-close 1ms forwards; }
  }
  @keyframes island-row-open {
    from { height: 0; margin-bottom: var(--row-gap, 0px); }
    to { height: var(--row-h); margin-bottom: 0; }
  }
  @keyframes island-row-close {
    from { height: var(--row-h); margin-bottom: 0; }
    to { height: 0; margin-bottom: var(--row-gap, 0px); opacity: 0; }
  }
  @keyframes island-row-fade { from { opacity: 0; } }
  @keyframes island-row-pop { from { scale: 0.9; translate: 0 3px; } }
  @keyframes island-row-leave { to { opacity: 0; scale: 0.94; } }
  .row.is-focused { background: var(--faint); }
  .row-main { display: flex; align-items: center; gap: 10px; padding: 7px 8px; min-height: 46px; border-radius: 16px; }
  .bot-switch { max-width: 76px; overflow: hidden; text-overflow: ellipsis; }
  .wing .bot-switch { flex: 0 1 auto; min-width: 0; }
  .mode-open #wing-right:has(.bot-switch) { padding: 0 12px 0 4px; gap: 5px; }
  .wing button.btn.bot-switch { padding: 0 7px; }
  .chips[hidden] { display: none; }
  .bot-row { display: flex; align-items: center; padding-right: 8px; gap: 6px; }
  .bot-row .row-main { flex: 1; text-align: left; min-width: 0; }
  .bot-row .avatar .pi.svg svg { width: 25px; height: 25px; }
  .bot-row .pi.svg { background: transparent; }
  .bot-row .ph .working { color: var(--green); }
  .bot-row .ph .error { color: var(--red); }
  .bot-row .ph .needs-you { color: var(--amber); }
  .bot-row.state-offline .avatar { opacity: .5; }
  .bot-row button:disabled { color: var(--muted); }
  .bot-row .icon-btn svg { fill: currentColor; stroke: none; }
  .bot-row .ph { max-width: 46%; }
  #bot-text { flex: 1; min-width: 0; font: inherit; color: inherit; background: transparent; border: 0; outline: 0; user-select: text; resize: none; field-sizing: content; min-height: 28px; max-height: 64px; padding: 5px 0; line-height: 18px; }
  #bot-reply:focus-within { outline: 1px solid var(--muted); outline-offset: -1px; }
  #bot-recipient { max-width: 38%; font-size: 12px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .bot-row button:focus-visible { outline: 1px solid var(--muted); outline-offset: -2px; }
  .row-main:hover { background: var(--surface); }
  .row.is-focused .row-main:hover { background: transparent; }
  .avatar { position: relative; width: 26px; height: 26px; flex: none; display: flex; align-items: center; justify-content: center;
    border-radius: 8px; }
  .avatar > .pi { width: 26px; height: 26px; border-radius: 8px; }
  .avatar > .pi.mono { font-size: 12px; }
  .avatar > .pi.emoji { font-size: 18px; }
  .avatar > .pi.svg svg, .avatar > .pi .glyph, .avatar > .pi .glyph svg { width: 18px; height: 18px; }
  .avatar .badge { position: absolute; right: -3px; bottom: -3px; width: 13px; height: 13px; border-radius: 4px; background: #000;
    display: flex; align-items: center; justify-content: center; box-shadow: 0 0 0 1.5px #000; }
  .avatar .badge .glyph, .avatar .badge .glyph svg { width: 10px; height: 10px; }
  .avatar .badge .glyph.monogram { font-size: 6.5px; border-width: 1px; border-radius: 2.5px; }
  .text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .title { font-weight: 560; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .sub { display: flex; align-items: center; gap: 5px; min-width: 0; color: var(--muted); font-size: 11.5px; }
  .sub .ph { flex: 0 1 auto; min-width: 0; }
  .sub .detail { flex: 0 1 auto; min-width: 0; color: color-mix(in srgb, var(--muted) 80%, transparent); }
  .sub .ph .needs-you { color: var(--amber); }
  .sub .ph .failed, .sub .ph .limited { color: var(--red); }
  .sub .ph .done { color: var(--green); }
  .side { flex: none; align-self: flex-start; padding-top: 1px; display: flex; flex-direction: column; align-items: flex-end; gap: 6px; }
  .time { font-size: 11.5px; font-variant-numeric: tabular-nums; color: var(--subtle); }
  .prog { display: inline-flex; align-items: center; gap: 6px; }
  .prog .slider { width: 44px; height: 4px; }
  .prog .num { font-size: 11px; font-variant-numeric: tabular-nums; color: var(--muted); min-width: 22px; text-align: right; }
  .x { width: 22px; height: 22px; border-radius: 7px; color: var(--subtle); display: inline-flex; align-items: center; justify-content: center; }
  .x:hover { background: var(--surface-hover); color: var(--fg); }
  .x svg { width: 10px; height: 10px; stroke: currentColor; stroke-width: 2; stroke-linecap: round; }
  .inline { display: flex; gap: 5px; }
  .btn { height: 30px; padding: 0 13px; border-radius: 999px; background: var(--surface); font-weight: 500; font-size: 12.5px; white-space: nowrap; }
  .btn:hover { background: var(--surface-hover); }
  .btn.primary { background: #fff; color: #000; }
  .btn.primary:hover { background: rgba(255,255,255,0.86); }
  .btn.small { height: 26px; padding: 0 10px; font-size: 12px; border-radius: 999px; }
  .btn kbd { font: 500 10px/1 -apple-system, BlinkMacSystemFont, system-ui, sans-serif; margin-left: 7px; padding: 2px 4px; border-radius: 4px;
    border: 1px solid color-mix(in srgb, currentColor 28%, transparent); opacity: 0.7; font-variant-numeric: tabular-nums; }
  .btn.primary[disabled] { background: var(--surface); color: var(--subtle); }
  .card { padding: 0 10px 10px 44px; }
  .actions { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; margin-top: 10px; }
  /* Buttons span the whole row, from under the avatar, so three choices fit on one line. */
  .card .actions { margin-left: -34px; }
  .actions .spacer { flex: 1; }
  .code { font: 11.5px/1.45 ui-monospace, "SF Mono", Menlo, monospace; background: rgba(255,255,255,0.06); border-radius: 9px;
    padding: 7px 9px; white-space: pre-wrap; word-break: break-all; display: -webkit-box; -webkit-line-clamp: 4;
    -webkit-box-orient: vertical; overflow: hidden; }
  .req-label { display: flex; justify-content: space-between; gap: 8px; font-size: 12px; font-weight: 600; color: var(--muted); margin: 0 0 5px; }
  .req-label .pager { font-weight: 450; color: var(--subtle); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .reason { color: var(--muted); font-size: 12px; margin: 6px 0 0; text-wrap: pretty; }
  .q-text { margin: 0 0 6px; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; text-wrap: pretty; }
  .q-step { color: var(--subtle); font-variant-numeric: tabular-nums; margin-left: 4px; }
  .options { display: flex; flex-direction: column; gap: 4px; max-height: 196px; overflow-y: auto; scrollbar-width: none; }
  .option { display: flex; align-items: center; gap: 9px; min-height: 34px; padding: 6px 10px 6px 8px; border-radius: 10px; text-align: left;
    border: 1px solid rgba(255,255,255,0.08); background: rgba(255,255,255,0.04); }
  .option:hover { background: var(--surface); }
  .option.is-picked { background: var(--surface-hover); }
  .option .letter { width: 20px; height: 20px; border-radius: 5px; flex: none; display: inline-flex; align-items: center;
    justify-content: center; font-size: 11px; font-weight: 650; background: var(--surface); color: var(--muted); }
  .option.is-picked .letter { background: #fff; color: #000; }
  .option .desc { color: var(--subtle); font-size: 11.5px; }
  .steps { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 4px; line-height: 17px; font-size: 12.5px; }
  .steps li { display: flex; gap: 9px; }
  .steps li::before { content: ""; width: 6px; height: 6px; margin: 6px 0 0 1px; border-radius: 50%; flex: none; border: 1.25px solid var(--subtle); }
  .steps .more { color: var(--subtle); }
  .steps .more::before { visibility: hidden; }
  .plan-title { font-weight: 600; margin: 0 0 6px; }
  input.custom { width: 100%; margin-top: 6px; font: inherit; font-size: 12.5px; color: var(--fg); background: rgba(255,255,255,0.06);
    border: 1px solid rgba(255,255,255,0.08); outline: none; border-radius: 10px; padding: 7px 9px; user-select: text; }
  input.custom::placeholder { color: var(--subtle); }
  .hint-inline { color: var(--subtle); }
  .empty { color: var(--muted); padding: 8px 8px 6px; font-size: 12.5px; }

  .composer { margin-top: 8px; display: flex; align-items: flex-end; gap: 6px; padding: 5px 5px 5px 6px; border-radius: 18px;
    background: rgba(255,255,255,0.07); }
  .composer.is-hidden { display: none; }
  .target { height: 26px; padding: 0 7px 0 9px; border-radius: 13px; background: var(--surface); font-size: 12px; font-weight: 500;
    max-width: 150px; display: inline-flex; align-items: center; gap: 4px; flex: none; }
  .target span { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .target svg { width: 9px; height: 9px; flex: none; fill: none; stroke: var(--muted); stroke-width: 2.4; stroke-linecap: round; stroke-linejoin: round; }
  .target:hover { background: var(--surface-hover); }
  .mode-badge { height: 26px; padding: 0 8px; border-radius: 13px; font-size: 11px; font-weight: 600; display: none; align-items: center; background: rgba(255,255,255,0.14); flex: none; }
  .mode-badge.is-on { display: inline-flex; }
  .field { position: relative; flex: 1; min-width: 0; }
  textarea#draft { display: block; width: 100%; font: inherit; font-size: 13.5px; color: var(--fg); background: transparent; border: 0; outline: none;
    resize: none; user-select: text; padding: 4px 2px; min-height: 26px; max-height: 76px; line-height: 18px; }
  textarea#draft::placeholder { color: var(--subtle); }
  #voice-preview { position: absolute; inset: 0; padding: 4px 2px; font-size: 13.5px; line-height: 18px; white-space: pre-wrap; overflow-wrap: break-word; pointer-events: none; overflow: hidden; }
  #voice-preview .tentative { color: var(--subtle); }
  .icon-btn { width: 28px; height: 28px; border-radius: 14px; flex: none; display: inline-flex; align-items: center; justify-content: center; background: var(--surface); }
  .icon-btn:hover { background: var(--surface-hover); }
  .icon-btn svg.mi { width: 15px; height: 15px; }
  .icon-btn svg { width: 13px; height: 13px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
  #mic { border-radius: 8px; background: transparent; color: var(--muted); }
  #mic:hover { background: var(--surface); color: var(--fg); }
  .icon-btn.send { background: var(--send); color: #fff; }
  .icon-btn.send:hover { background: #d93d42; }
  .icon-btn.send[disabled] { background: var(--surface); color: var(--subtle); }
  .icon-btn.is-on, .icon-btn.is-on:hover { background: rgba(229,72,77,0.22); color: #ff6b6f; }
  .chips { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 8px; }
  .chips:empty { display: none; }
  .chip { display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 4px 0 9px; border-radius: 8px;
    background: var(--surface); font-size: 12px; max-width: 220px; }
  .chip span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .chip button { width: 18px; height: 18px; border-radius: 5px; color: var(--muted); font-size: 14px; line-height: 1; }
  .chip button:hover { background: var(--surface-hover); color: var(--fg); }
  .notice { color: var(--amber); font-size: 12px; margin: 6px 4px 0; }
  .notice:empty { display: none; }
  .notice button { color: var(--fg); text-decoration: underline; }
  .hint { color: var(--subtle); font-size: 11px; text-align: center; margin-top: 7px; }
  .zones { display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); gap: 6px; padding-top: 4px; }
  .zone { height: 74px; border-radius: 14px; border: 1.5px dashed rgba(255,255,255,0.22); display: flex; flex-direction: column;
    align-items: center; justify-content: center; gap: 3px; min-width: 0; padding: 0 10px; text-align: center; color: var(--muted);
    transition: background-color 120ms, border-color 120ms, color 120ms; }
  .zone b, .zone span { max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .zone b { color: var(--fg); font-weight: 500; }
  .zone.is-over { background: rgba(255,255,255,0.12); border-style: solid; border-color: rgba(255,255,255,0.35); color: var(--fg); }
  .zone.is-disabled { opacity: 0.35; }

  /* Voice Mode: the state label at the leading top, the Siri wave, captions or a state row, then
     labelled actions with their keys on the trailing edge. Everything else is leading-aligned. */
  /* The notch stays black in both schemes (it joins the camera housing); a pill on a Mac without one follows the theme. */
  #island.voice-light {
    --fg: #1d1d1f; --muted: rgba(0, 0, 0, 0.62); --subtle: rgba(0, 0, 0, 0.45); --faint: rgba(0, 0, 0, 0.05);
    --surface: rgba(0, 0, 0, 0.06); --surface-hover: rgba(0, 0, 0, 0.1); --accent: #1a1a1c;
    --amber-ink: #9a5b00; --red-ink: #c4231b; --shell-fill: #f5f5f7; --rim: rgba(0, 0, 0, 0.12);
    color: var(--fg);
  }
  /* Laid out at the shell's final width, so the spring reveals it instead of reflowing it. */
  #voice { position: absolute; top: var(--bar-h, 32px); left: 50%; width: var(--voice-w, 300px); transform: translateX(-50%);
    padding: 2px 16px 10px; display: none; grid-template-columns: minmax(0, 1fr) auto; align-items: center; column-gap: 12px; }
  .is-pill #voice { top: 0; padding-top: 13px; }
  .mode-voice #voice, .mode-voice-open #voice { display: grid; }
  .mode-voice-open #voice { padding-bottom: 16px; }
  .v-head { grid-column: 1; height: 24px; display: flex; align-items: center; gap: 6px; min-width: 0; }
  .v-label { position: relative; min-width: 0; height: 18px; display: flex; }
  .v-label > span { display: block; font-size: 13px; line-height: 18px; font-weight: 600; letter-spacing: -0.01em;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .v-label .amber { color: var(--amber-ink); }
  .v-label .red { color: var(--red-ink); }
  .v-muted { width: 14px; height: 14px; flex: none; display: inline-flex; color: var(--red-ink); }
  .v-muted svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
  .v-wave-slot { grid-column: 2; width: 56px; height: 24px; }
  .mode-voice-open .v-wave-slot { grid-column: 1 / -1; width: auto; height: 40px; margin-top: 6px; }
  .v-wave { display: block; width: 100%; height: 100%; transition: opacity 200ms ease-out; }
  .v-wave.is-still { opacity: 0.4; }
  .v-body, .v-controls { grid-column: 1 / -1; min-width: 0; }
  .v-body:empty, .v-controls:empty { display: none; }
  .v-caps { margin-top: 6px; display: flex; flex-direction: column; gap: 4px; }
  .v-cap { margin: 0; font-size: 13px; line-height: 17px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; text-wrap: pretty; }
  .v-target, .v-action-pill { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); background: var(--surface); border-radius: 12px; padding: 4px 9px; font-size: 11.5px; font-weight: 500; }
  .v-target { grid-column: 2; grid-row: 1; max-width: 156px; }
  .v-action-pill { align-self: flex-start; color: var(--fg); }
  .v-jobs { display: flex; flex-direction: column; gap: 4px; max-height: 94px; overflow-y: auto; }
  .v-job { display: flex; align-items: center; gap: 6px; }
  .v-job .v-act { flex: none; }
  .v-job .v-job-open { flex: 1; min-width: 0; }
  .v-job-open span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: 1; text-align: left; }
  .v-job-open strong { flex: none; }
  .v-cap.user { color: var(--muted); }
  /* A cut reply fades back; your words that cut it keep the secondary ink. */
  .v-cap.cut { color: var(--subtle); }
  .v-note { color: var(--muted); }
  /* The wave is for sound: a request, a launch or a stop shows its own glyph instead. */
  .v-stopped .v-wave-slot { display: none; }
  .v-main.code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; overflow-wrap: anywhere; }
  /* The outline grows first; the content fades in once there is room for it. */
  /* The content fades in with the outline, never after it: an empty outline reads as broken. */
  .v-grow { animation: v-grow 180ms ease-out both; }
  /* Caption states keep one height (two two-line captions under the wave), so a caption change
     never resizes the panel; a stopped row sets its own height rather than padding it with black. */
  .mode-voice-open .v-body { display: block; min-height: 78px; }
  .v-swap { animation: v-grow 140ms ease-out both; }
  @keyframes v-grow { from { opacity: 0; } }
  .v-row.amber .btn.primary { background: var(--amber); color: #1d1d1f; }
  /* A stopped session's way back is the primary; End steps back beside it. */
  .v-failed .v-circ.end { background: var(--surface); color: var(--fg); }
  .v-failed .v-circ.end:hover { background: var(--surface-hover); }
  .v-row.amber .btn.primary:hover { background: color-mix(in srgb, var(--amber) 85%, #fff); }
  .v-row { margin-top: 8px; display: flex; align-items: flex-start; gap: 10px; padding: 12px; border-radius: 14px; background: var(--faint); }
  .v-row.amber { background: color-mix(in srgb, var(--amber) 14%, transparent); }
  .v-row.red { background: color-mix(in srgb, var(--red) 12%, transparent); }
  .v-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; padding-top: 3px; }
  .v-main { font-size: 12.5px; line-height: 16px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; text-wrap: pretty; }
  .v-sub { font-size: 11.5px; line-height: 15px; color: var(--subtle); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .v-acts { display: flex; gap: 6px; margin-top: 8px; }
  .v-well { width: 22px; height: 22px; border-radius: 11px; flex: none; display: inline-flex; align-items: center; justify-content: center;
    font-weight: 800; font-size: 12px; color: var(--muted); background: var(--surface); }
  .v-well svg { width: 13px; height: 13px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
  .v-well.amber { background: color-mix(in srgb, var(--amber) 22%, transparent); color: var(--amber-ink); }
  .v-well.red { background: color-mix(in srgb, var(--red) 20%, transparent); color: var(--red-ink); }
  .voice-light .btn.primary { background: #1d1d1f; color: #fff; }
  .voice-light .btn.primary:hover { background: #3a3a3c; }
  /* The trailing action's key cap ends on the content edge: the row gives back the buttons' padding. */
  /* Open in chat is a capsule with its key; Mute and End are the chat's and the card's icon circles. */
  .v-controls { margin-top: 10px; display: flex; justify-content: flex-end; gap: 6px; }
  .v-act { height: 28px; padding: 0 12px; border-radius: 14px; display: inline-flex; align-items: center; gap: 6px;
    font-size: 12.5px; font-weight: 500; color: var(--fg); background: var(--surface); white-space: nowrap; }
  .v-act:hover { background: var(--surface-hover); }
  .v-act:has(kbd) { padding-right: 5px; }
  .v-act kbd { min-width: 18px; height: 18px; padding: 0 5px; border-radius: 9px; background: var(--surface); color: var(--muted);
    display: inline-flex; align-items: center; justify-content: center; font: 500 11px/1 -apple-system, BlinkMacSystemFont, system-ui, sans-serif; }
  .v-circ { width: 28px; height: 28px; border-radius: 14px; flex: none; display: inline-flex; align-items: center; justify-content: center;
    color: var(--fg); background: var(--surface); }
  .v-circ:hover { background: var(--surface-hover); }
  .v-circ svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
  .v-circ.end svg { width: 11px; height: 11px; stroke-width: 1.8; }
  .v-circ.muted, .v-circ.muted:hover { background: var(--red); color: #fff; }
  .v-circ.end { background: var(--fg); color: #000; }
  .voice-light .v-circ.end { color: #fff; }
  .v-circ.end:hover { background: color-mix(in srgb, var(--fg) 85%, transparent); }
</style>
</head>
<body>
<div id="island" class="is-hidden">
  <svg id="frame" aria-hidden="true"><path id="fill"></path><path id="rim"></path></svg>
  <div id="body">
    <div id="bar"><div class="wing" id="wing-left"></div><div class="dead"></div><div class="wing" id="wing-right"></div></div>
    <div id="hudrow"></div>
    <div id="voice"></div>
    <div id="panel">
      <div id="stage"></div>
      <div class="composer is-hidden" id="bot-reply">
        <button class="x" data-action="cancel-bot" id="cancel-bot"></button>
        <label id="bot-recipient" for="bot-text"></label>
        <textarea id="bot-text" rows="1" maxlength="2000" autocomplete="off"></textarea>
        <button class="icon-btn send" data-action="send-bot" id="send-bot" disabled></button>
      </div>
      <div class="notice" role="status" id="bot-notice"></div>
      <div class="chips" id="chips"></div>
      <div class="composer is-hidden" id="composer">
        <button class="target" data-action="cycle-target" title="Tab to change"><span id="target-label"></span><svg viewBox="0 0 12 12"><path d="M3 4.5l3 3 3-3"/></svg></button>
        <span class="mode-badge" id="mode-badge"></span>
        <div class="field"><textarea id="draft" rows="1" placeholder="Ask or add a task…"></textarea></div>
        <button class="icon-btn" data-action="mic" id="mic" title="Dictate (hold ⌃)"></button>
        <button class="icon-btn send" data-action="send" id="send" title="Send ↵" disabled></button>
      </div>
      <div class="notice" role="status" id="notice"></div>
    </div>
  </div>
</div>
<script>
(() => {
  const M = (${islandModelRuntime.toString()})();
  const SHADERS = ${shadersJson};
  const GLYPHS = ${glyphsJson};
  const bridge = window.matterIsland;
  const root = document.documentElement;
  const island = document.getElementById("island");
  const body = document.getElementById("body");
  const fillPath = document.getElementById("fill");
  const rimPath = document.getElementById("rim");
  const wingLeft = document.getElementById("wing-left");
  const wingRight = document.getElementById("wing-right");
  const panel = document.getElementById("panel");
  const hudRow = document.getElementById("hudrow");
  const stage = document.getElementById("stage");
  const composer = document.getElementById("composer");
  const chipsEl = document.getElementById("chips");
  const noticeEl = document.getElementById("notice");
  const draftEl = document.getElementById("draft");
  const sendEl = document.getElementById("send");
  const micEl = document.getElementById("mic");
  const voiceEl = document.getElementById("voice");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  const ICONS = {
    // Matter's own Dictate and Voice Mode marks (MatterComposerParts.matter.tsx).
    mic: '<svg viewBox="0 0 16 16" class="mi"><rect x="5.75" y="1.75" width="4.5" height="7.5" rx="2.25" fill="currentColor" stroke="none"/><path d="M3.5 7.5a4.5 4.5 0 0 0 9 0" stroke-width="1.5"/><path d="M8 12v2.25M5.75 14.25h4.5" stroke-width="1.5"/></svg>',
    send: '<svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    x: '<svg viewBox="0 0 12 12"><path d="M3 3l6 6M9 3l-6 6"/></svg>',
    stack: '<svg viewBox="0 0 24 24" class="stack"><rect x="4" y="8" width="12" height="12" rx="3"/><path d="M8 4h9a3 3 0 0 1 3 3v9"/></svg>',
    wave: '<svg viewBox="0 0 16 16" class="mi"><g fill="currentColor" stroke="none"><rect x="1.675" y="6" width="1.65" height="4" rx="0.825"/><rect x="4.425" y="3.75" width="1.65" height="8.5" rx="0.825"/><rect x="7.175" y="1.75" width="1.65" height="12.5" rx="0.825"/><rect x="9.925" y="4.25" width="1.65" height="7.5" rx="0.825"/><rect x="12.675" y="5.75" width="1.65" height="4.5" rx="0.825"/></g></svg>',
    thinking: '<svg viewBox="0 0 24 24"><path d="M12 3.5l1.9 5.1 5.1 1.9-5.1 1.9L12 17.5l-1.9-5.1L5 10.5l5.1-1.9z"/><path d="M18.5 16.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/></svg>',
    researching: '<svg viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="5.5"/><path d="M15 15l4.5 4.5"/></svg>',
    analyzing: '<svg viewBox="0 0 24 24"><path d="M4 17l5-5-5-5M12 18h8"/></svg>',
    writing: '<svg viewBox="0 0 24 24"><path d="M15.5 5.5l3 3L9 18l-4 1 1-4z"/></svg>',
    vmic: '<svg viewBox="0 0 16 16"><path d="M10.25 7.5V4a2.25 2.25 0 0 0-4.5 0v3.5a2.25 2.25 0 0 0 4.5 0zM3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2.25"/></svg>',
    vmicOff: '<svg viewBox="0 0 16 16"><path d="M10.25 6.5V4a2.25 2.25 0 0 0-4.5 0v3.5M3.5 7.5a4.5 4.5 0 0 0 7.4 3.45M12.5 7.5c0 .5-.08 1-.23 1.45M8 12v2.25M2.5 2.5l11 11"/></svg>',
    vtool: '<svg viewBox="0 0 24 24"><path d="M4 17l5-5-5-5M12 18h8"/></svg>',
    vblocked: '<svg viewBox="0 0 16 16"><path d="M10.25 6.5V4a2.25 2.25 0 0 0-4.5 0v3.5M3.5 7.5a4.5 4.5 0 0 0 7.4 3.45M8 12v2.25M2.5 2.5l11 11"/></svg>',
  };
  const PHASE_ICON = {
    thinking: "thinking", searching: "researching", reading: "researching", browsing: "researching",
    editing: "writing", writing: "writing", running: "analyzing", delegating: "analyzing",
    working: "analyzing", compacting: "analyzing", setup: "analyzing", input: "input",
  };
  micEl.innerHTML = ICONS.mic;
  sendEl.innerHTML = ICONS.send;

  let metrics = { hasNotch: true, notchWidth: 200, notchHeight: 32, windowWidth: 520 };
  let snapshot = null;
  let botsOpen = false;
  let replyKey = null;
  let botPending = null;
  let botFeedback = null;
  const botDrafts = new Map();
  const botReply = document.getElementById("bot-reply");
  const botText = document.getElementById("bot-text");
  const botRecipient = document.getElementById("bot-recipient");
  const botSend = document.getElementById("send-bot");
  const botCancel = document.getElementById("cancel-bot");
  const botNotice = document.getElementById("bot-notice");
  botSend.innerHTML = ICONS.send;
  botCancel.innerHTML = ICONS.x;
  let open = false;
  let hover = false;
  let dropActive = false;
  let dropZone = null;
  let pointerInside = false;
  let pressed = false;
  let hoverTimer = 0;
  let leaveTimer = 0;
  let deadlineTimer = 0;
  let clockTimer = 0;
  let hud = { primed: false, seen: [], planDone: {}, current: null };
  // Request id → when the island answered it; hidden until it clears or the answer times out.
  let answered = new Map();
  let inputGuard = { key: "", since: 0 };
  let focusedId = null;
  let notice = "";
  let draft = "";
  let dictationHeld = false;
  let lastSyncedDraft = "";
  let draftRevision = -1;
  let files = [];
  let urls = [];
  let target = null;
  let question = { id: null, index: 0, answers: {}, custom: "" };
  let mode = "hidden";
  let previousMode = "hidden";
  let previousWingWidth = 40;
  let lastGeometryKey = "";
  let lastWing = { left: "", right: "" };
  let lastStageKey = "";
  let lastPassthrough = null;
  // Voice Mode: the session on screen (held per state), a click-to-keep-open flag, and its own guard.
  let voiceHold = null;
  let voiceWakeAt = null;
  let voicePinned = false;
  let voiceGuard = { key: "", since: 0 };
  let lastVoiceState = "";

  function esc(value) {
    return String(value == null ? "" : value)
      .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  }

  function setPassthrough(ignore) {
    if (lastPassthrough === ignore) return;
    lastPassthrough = ignore;
    bridge.setMousePassthrough(ignore);
  }

  function providerGlyph(kind, name) {
    if (kind && GLYPHS.marks[kind]) return '<span class="glyph">' + GLYPHS.marks[kind] + "</span>";
    const letter = (kind && GLYPHS.monograms[kind]) || String(name || kind || "M").charAt(0).toUpperCase();
    return '<span class="glyph monogram">' + esc(letter) + "</span>";
  }

  function safeImageSrc(src) {
    return /^data:image[/]/i.test(src) || /^https?:/i.test(src) ? src : null;
  }

  function safeSvg(markup) {
    const text = String(markup || "");
    return text.startsWith("<svg") && !/<script|[ ]on[a-z]+=|javascript:/i.test(text) ? text : null;
  }

  // The project's own icon; a thread without one shows its provider's mark.
  function projectIcon(thread) {
    const icon = thread.projectIcon;
    if (icon && icon.kind === "image" && safeImageSrc(icon.src)) return '<span class="pi"><img alt="" src="' + esc(icon.src) + '" /></span>';
    if (icon && icon.kind === "emoji") return '<span class="pi emoji">' + esc(icon.emoji) + "</span>";
    if (icon && icon.kind === "svg" && safeSvg(icon.markup)) return '<span class="pi svg" style="color:' + esc(icon.color) + '">' + safeSvg(icon.markup) + "</span>";
    if (icon && icon.kind === "monogram") return '<span class="pi mono" style="color:' + esc(icon.color) + '">' + esc(icon.text) + "</span>";
    if (thread.providerKind && GLYPHS.marks[thread.providerKind]) return '<span class="pi">' + providerGlyph(thread.providerKind, thread.providerName) + "</span>";
    const letter = (thread.providerKind && GLYPHS.monograms[thread.providerKind]) || String(thread.providerName || "M").charAt(0).toUpperCase();
    return '<span class="pi mono" style="color:var(--muted)">' + esc(letter) + "</span>";
  }

  function avatar(thread) {
    const badge = thread.projectIcon ? '<span class="badge">' + providerGlyph(thread.providerKind, thread.providerName) + "</span>" : "";
    return '<span class="avatar">' + projectIcon(thread) + badge + "</span>";
  }

  function phaseIcon(phase) {
    const icon = PHASE_ICON[phase] || "analyzing";
    if (icon === "input") return '<span class="phase input"><i></i></span>';
    return '<span class="phase">' + ICONS[icon] + "</span>";
  }

  function ring(progress) {
    const r = 6.5, c = 2 * Math.PI * r;
    const done = c * Math.min(1, progress.completed / Math.max(1, progress.total));
    return '<svg class="ring" viewBox="0 0 16 16"><circle cx="8" cy="8" r="' + r + '" stroke="rgba(255,255,255,0.22)"/>' +
      '<circle cx="8" cy="8" r="' + r + '" stroke="#f5f5f7" stroke-linecap="round" stroke-dasharray="' + done.toFixed(2) + " " + c.toFixed(2) +
      '" transform="rotate(-90 8 8)"/></svg>';
  }

  function slider(fraction, className) {
    const pct = Math.round(Math.max(0, Math.min(1, fraction)) * 100);
    return '<span class="slider' + (className ? " " + className : "") + '"><i style="width:' + pct + '%"></i></span>';
  }

  function threadByKey(key) {
    return (snapshot && snapshot.threads.find((thread) => thread.key === key)) || null;
  }

  // ---- Siri wave (mounted only while listening or in a Voice Mode session) ----
  let gl = null, progs = null, glBuf = null, waveCanvas = null, waveRaf = 0, waveStart = 0, waveTime = 0, waveTimer = 0;
  let waveStillKey = "";

  function compile(fragSrc) {
    const make = (type, src) => { const sh = gl.createShader(type); gl.shaderSource(sh, src); gl.compileShader(sh); return sh; };
    const prog = gl.createProgram();
    const vs = make(gl.VERTEX_SHADER, SHADERS.vert);
    const fs = make(gl.FRAGMENT_SHADER, fragSrc);
    gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
    gl.deleteShader(vs); gl.deleteShader(fs);
    return { prog, aPos: gl.getAttribLocation(prog, "aPos"), uRes: gl.getUniformLocation(prog, "iResolution"), uTime: gl.getUniformLocation(prog, "iTime") };
  }

  function stopWaveLoop() {
    if (waveRaf) cancelAnimationFrame(waveRaf);
    clearTimeout(waveTimer);
    waveRaf = 0;
    waveTimer = 0;
  }

  function destroyWave() {
    stopWaveLoop();
    waveStillKey = "";
    if (gl) {
      try {
        if (progs) { gl.deleteProgram(progs.wave.prog); gl.deleteProgram(progs.fluidDots.prog); }
        if (glBuf) gl.deleteBuffer(glBuf);
        const lose = gl.getExtension("WEBGL_lose_context");
        if (lose) lose.loseContext();
      } catch {}
    }
    gl = null; progs = null; glBuf = null; waveCanvas = null;
  }

  // What the wave draws and whether it moves. A Voice Mode session moves it only while someone talks.
  function waveVisual() {
    const view = voiceHold ? voiceHold.session.view : null;
    if(view?.origin==="global")return {variant:"wave",level:view.level,live:M.voiceWaveLive(view,reducedMotion.matches),still:!view.level};
    if (view) {
      const live = view.state === "speaking" || ((view.state === "listening" || view.state === "user-speaking") && !view.muted);
      const level = view.state === "speaking" ? Math.max(0.18, view.level || 0)
        : view.state === "user-speaking" && !view.muted ? Math.max(0.12, view.level || 0)
        : live ? 0.12 : 0;
      return { variant: "wave", level, live: M.voiceWaveLive(view, reducedMotion.matches), still: !live };
    }
    const voice = snapshot ? snapshot.voice : null;
    const a = snapshot ? snapshot.assistant : null;
    const live = !reducedMotion.matches;
    if (a && (a.phase === "speaking" || a.speaking)) return { variant: "wave", level: Math.max(0.18, a.outputLevel || 0), live, still: false };
    if (a && (a.phase === "thinking" || a.phase === "acting" || a.phase === "transcribing")) return { variant: "fluidDots", level: 0.4, live, still: false };
    if (voice && (voice.phase === "preparing" || voice.phase === "transcribing")) return { variant: "fluidDots", level: 0.2, live, still: false };
    return { variant: "wave", level: Math.max(voice ? voice.level : 0, a ? 0.12 : 0), live, still: false };
  }

  function drawWave(visual, time) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round((waveCanvas.clientWidth || 56) * dpr));
    const h = Math.max(1, Math.round((waveCanvas.clientHeight || 24) * dpr));
    if (waveCanvas.width !== w || waveCanvas.height !== h) { waveCanvas.width = w; waveCanvas.height = h; }
    gl.viewport(0, 0, w, h);
    const p = visual.variant === "fluidDots" ? progs.fluidDots : progs.wave;
    gl.useProgram(p.prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, glBuf);
    gl.enableVertexAttribArray(p.aPos);
    gl.vertexAttribPointer(p.aPos, 2, gl.FLOAT, false, 0, 0);
    gl.uniform2f(p.uRes, w, h);
    gl.uniform1f(p.uTime, time);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const scale = reducedMotion.matches ? 0.8 : 0.55 + 0.9 * Math.min(1, visual.level);
    waveCanvas.style.transform = "scaleY(" + scale.toFixed(3) + ")";
    waveCanvas.classList.toggle("is-still", visual.still);
  }

  function mountWave() {
    const canvas = document.querySelector("canvas[data-wave]");
    if (!canvas) { destroyWave(); return; }
    if (canvas !== waveCanvas) {
      destroyWave();
      waveCanvas = canvas;
      gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: true });
      if (!gl) return;
      progs = { wave: compile(SHADERS.wave), fluidDots: compile(SHADERS.fluidDots) };
      glBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, glBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      waveStart = performance.now();
      waveTime = 1.2;
    }
    if (!gl) return;
    const visual = waveVisual();
    if (visual.live) {
      waveStillKey = "";
      if (waveRaf || waveTimer) return;
      const frame = (now) => {
        waveRaf = 0;
        if (!gl || !waveCanvas || !waveCanvas.isConnected) { destroyWave(); return; }
        const next = waveVisual();
        if (!next.live) { mountWave(); return; }
        waveTime = (now - waveStart) / 1000;
        drawWave(next, waveTime);
        // ~30 fps, waking once per drawn frame rather than on every display refresh.
        waveTimer = setTimeout(() => { waveTimer = 0; waveRaf = requestAnimationFrame(frame); }, 34);
      };
      waveRaf = requestAnimationFrame(frame);
      return;
    }
    // At rest: one frame, held where the motion stopped, redrawn only when its size or look changes.
    stopWaveLoop();
    const key = [visual.variant, visual.still, reducedMotion.matches ? 0 : visual.level.toFixed(2), waveCanvas.clientWidth, waveCanvas.clientHeight].join(":");
    if (key === waveStillKey) return;
    waveStillKey = key;
    drawWave(visual, waveTime);
  }

  // ---- Live text & shimmer ----
  const SHIMMER_SPEED = ${sh.speedEmPerSec};
  const SHIMMER_EXTRA = ${sh.extraTravelEm};
  const shimmerObservers = new WeakMap();

  function stopShimmerMeasure(el) {
    const observer = shimmerObservers.get(el);
    if (observer) { observer.disconnect(); shimmerObservers.delete(el); }
  }

  function applyShimmerPeriod(el, width) {
    if (!(width > 0)) return false;
    const fontSize = Number.parseFloat(getComputedStyle(el).fontSize);
    if (!(fontSize > 0)) return false;
    el.style.setProperty("--matter-shimmer-time", ((width / fontSize + SHIMMER_EXTRA) / SHIMMER_SPEED) + "s");
    el.dataset.shimmerMeasured = "1";
    return true;
  }

  /** Copies of the words for the compositor to move the band over. */
  function liftShimmer(el) {
    if (el.lastElementChild) return;
    const glint = document.createElement("span");
    const band = document.createElement("span");
    const words = document.createElement("span");
    glint.className = "matter-glint";
    band.className = "matter-glint-band";
    words.className = "matter-glint-words";
    glint.setAttribute("aria-hidden", "true");
    words.dataset.text = el.textContent;
    glint.appendChild(words);
    band.appendChild(words.cloneNode());
    glint.appendChild(band);
    el.appendChild(glint);
    el.setAttribute("data-matter-glint", "");
  }

  function measureShimmer(el) {
    if (el) liftShimmer(el);
    if (!el || el.dataset.shimmerMeasured === "1") return;
    stopShimmerMeasure(el);
    if (applyShimmerPeriod(el, el.getBoundingClientRect().width)) return;
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      const width = (entry && entry.borderBoxSize && entry.borderBoxSize[0] && entry.borderBoxSize[0].inlineSize)
        || (entry && entry.contentRect && entry.contentRect.width) || 0;
      if (applyShimmerPeriod(el, width)) stopShimmerMeasure(el);
    });
    shimmerObservers.set(el, observer);
    observer.observe(el);
  }

  function endWithoutAnimation(el, name, done) {
    if (!el || typeof el.getAnimations !== "function") { done(); return; }
    const running = el.getAnimations().some((a) => a.animationName === name);
    if (!running) done();
  }

  function createLiveText(className, initialText, initialLive, initialTone, hideWhenEmpty) {
    const el = document.createElement("span");
    el.className = className ? className + " matter-live" : "matter-live";
    let shown = initialText || "";
    let currentTone = initialTone || "";
    let targetText = shown;
    let targetLive = Boolean(initialLive);
    let targetTone = currentTone;
    let swapping = false;
    let destroyed = false;
    let outEl = null;

    function makeSpan(text, live, tone, cls) {
      const span = document.createElement("span");
      span.className = [cls, tone].filter(Boolean).join(" ");
      span.textContent = text;
      if (live && text) span.setAttribute("data-matter-shimmer", "");
      return span;
    }

    let inEl = makeSpan(shown, targetLive, currentTone, "");
    el.appendChild(inEl);
    if (hideWhenEmpty && !shown) el.hidden = true;

    function clearOut() {
      if (!outEl) return;
      outEl.remove();
      outEl = null;
    }

    function applyLiveAndTone() {
      const wantLive = targetLive && Boolean(shown);
      const hasLive = inEl.hasAttribute("data-matter-shimmer");
      if (targetTone !== currentTone) {
        if (currentTone) inEl.classList.remove(currentTone);
        if (targetTone) inEl.classList.add(targetTone);
        currentTone = targetTone;
      }
      if (wantLive !== hasLive) {
        if (wantLive) {
          if (!swapping) inEl.classList.remove("matter-live-in");
          inEl.setAttribute("data-matter-shimmer", "");
          if (el.isConnected) measureShimmer(inEl);
        } else {
          stopShimmerMeasure(inEl);
          inEl.removeAttribute("data-matter-shimmer");
        }
      }
    }

    function finishSwap() {
      if (destroyed) return;
      swapping = false;
      if (targetText !== shown) { startSwap(); return; }
      applyLiveAndTone();
      if (hideWhenEmpty && !shown && !outEl) el.hidden = true;
    }

    function startSwap() {
      if (destroyed || swapping || targetText === shown) return;
      const prevShown = shown;
      const prevTone = currentTone;
      shown = targetText;
      currentTone = targetTone;
      swapping = true;
      clearOut();
      let leaving = null;
      let onOutEnd = null;
      if (prevShown) {
        leaving = makeSpan(prevShown, false, prevTone, "matter-live-out");
        leaving.setAttribute("aria-hidden", "true");
        outEl = leaving;
        el.insertBefore(leaving, inEl);
        let outDone = false;
        onOutEnd = (event) => {
          if (event && event.animationName !== "matter-live-out") return;
          if (outDone) return;
          outDone = true;
          leaving.removeEventListener("animationend", onOutEnd);
          if (outEl === leaving) outEl = null;
          leaving.remove();
          if (!shown) finishSwap();
        };
        leaving.addEventListener("animationend", onOutEnd);
      }
      stopShimmerMeasure(inEl);
      let nextIn = null;
      let onInEnd = null;
      if (shown) {
        el.hidden = false;
        nextIn = makeSpan(shown, targetLive, currentTone, "matter-live-in");
        inEl.replaceWith(nextIn);
        inEl = nextIn;
        if (targetLive && el.isConnected) measureShimmer(inEl);
        let inDone = false;
        onInEnd = (event) => {
          if (event && event.animationName !== "matter-live-in") return;
          if (inDone) return;
          inDone = true;
          nextIn.removeEventListener("animationend", onInEnd);
          if (inEl === nextIn) finishSwap();
        };
        nextIn.addEventListener("animationend", onInEnd);
      } else {
        inEl.textContent = "";
        inEl.className = "";
        inEl.removeAttribute("data-matter-shimmer");
      }
      if (leaving && onOutEnd) {
        if (el.isConnected) endWithoutAnimation(leaving, "matter-live-out", () => onOutEnd(null));
        else onOutEnd(null);
      }
      if (nextIn && onInEnd) {
        if (el.isConnected) endWithoutAnimation(nextIn, "matter-live-in", () => onInEnd(null));
        else onInEnd(null);
      } else if (!prevShown && !shown) {
        finishSwap();
      }
    }

    return {
      el,
      measure() {
        if (!destroyed && inEl.hasAttribute("data-matter-shimmer") && el.isConnected) measureShimmer(inEl);
      },
      update(nextText, nextLive, nextTone) {
        if (destroyed) return;
        targetText = nextText || "";
        targetLive = Boolean(nextLive);
        targetTone = nextTone || "";
        if (targetText !== shown) {
          if (!swapping) startSwap();
          return;
        }
        if (!swapping) {
          applyLiveAndTone();
          if (hideWhenEmpty) el.hidden = !shown && !outEl;
        }
      },
      stopLive() {
        targetLive = false;
        stopShimmerMeasure(inEl);
        inEl.removeAttribute("data-matter-shimmer");
      },
      destroy() {
        destroyed = true;
        stopShimmerMeasure(inEl);
        clearOut();
      },
    };
  }

  // ---- Wings ----
  const NONE = { key: "", html: "" };

  function compactWings(c) {
    if (c.kind === "idle") return { left: NONE, right: NONE };
    if (c.kind === "listening") {
      return { left: { key: "mic", html: '<span class="phase" style="color:var(--fg)">' + ICONS.mic + "</span>" },
        right: { key: "wave", html: '<canvas id="wave" data-wave aria-hidden="true"></canvas>' } };
    }
    let left = c.lead ? { key: "p:" + c.lead.key, html: projectIcon(c.lead) } : NONE;
    if (c.kind === "running" && c.count > 1) {
      const projects = new Set(M.rows(snapshot, answered).filter((row) => row.state === "running")
        .map((row) => row.thread.projectTitle || row.thread.key));
      if (projects.size > 1) left = { key: "stack", html: '<span class="phase" style="color:var(--fg)">' + ICONS.stack + "</span>" };
    }
    let right = NONE;
    if (c.kind === "needs-you") right = { key: "needs:" + c.count, html: '<span class="alert"><i></i><span class="count">' + c.count + "</span></span>" };
    else if (c.kind === "failed") right = { key: "failed", html: '<span class="bang">!</span>' };
    else if (c.kind === "done") right = { key: "done", html: '<span class="ok">' + ICONS.check + "</span>" };
    else if (c.count > 1) right = { key: "many:" + c.count, html: '<span class="count">' + c.count + "</span>" };
    else if (c.progress) right = { key: "ring:" + c.progress.completed + "/" + c.progress.total, html: ring(c.progress) };
    else right = { key: "ph:" + c.phase, html: phaseIcon(c.phase) };
    return { left, right };
  }

  // Row 1 says what happened beside the camera; row 2 says which thread.
  function hudContent(event) {
    const thread = threadByKey(event.threadKey);
    if (!thread) return { left: NONE, right: NONE, row: NONE };
    const id = event.id;
    let left, right, detail = "", liveDetail = false;
    if (event.kind === "needs-you") {
      left = '<span class="alert"><i></i></span>';
      right = '<span class="hud-label amber">Needs you</span>';
      const request = thread.requests[0];
      detail = !request ? "" : request.kind === "approval" ? request.title : request.kind === "question" ? "Question" : "Plan ready";
    } else if (event.kind === "failed") {
      left = '<span class="bang">!</span>';
      right = '<span class="hud-label red">' + (thread.status === "limited" ? "Usage limit" : "Failed") + "</span>";
    } else if (event.kind === "done") {
      left = '<span class="ok">' + ICONS.check + "</span>";
      right = '<span class="hud-label green">Done</span>';
      if (thread.startedAt && thread.finishedAt) detail = M.formatElapsed(thread.finishedAt - thread.startedAt);
    } else {
      const plan = thread.plan || { completed: 0, total: 1 };
      left = ring(plan);
      right = '<span class="hud-num tick">' + plan.completed + "/" + plan.total + "</span>";
      detail = plan.currentStep || "";
      liveDetail = Boolean(detail);
    }
    return {
      left: { key: "hl:" + id, html: left },
      right: { key: "hr:" + id, html: right },
      row: {
        key: "row:" + event.threadKey,
        iconHtml: projectIcon(thread),
        title: thread.title,
        detail,
        liveDetail,
      },
    };
  }

  function openWings(c) {
    const all = M.rows(snapshot, answered);
    const needs = all.filter((row) => row.state === "needs-you").length;
    const running = all.filter((row) => row.state === "running").length;
    let summary;
    if (dropActive) summary = { text: "Drop to attach", live: false, tone: "" };
    else if (needs > 0) summary = { text: needs + " need" + (needs === 1 ? "s" : "") + " you", live: false, tone: "amber" };
    else if (running > 0) summary = { text: running + " running", live: true, tone: "" };
    else summary = { text: "Matter", live: false, tone: "" };
    let left = { key: "o:summary", summary };
    const listening = c.kind === "listening";
    // The hover glance is read-only: no Voice Mode button until the island is opened.
    // A Voice Mode session keeps its wave here, so the open list never hides that it listens.
    let right = snapshot.voiceSession || listening ? { key: "o:wave", html: '<canvas id="wave" data-wave aria-hidden="true"></canvas>' }
      : open && snapshot.voice.modeReady ? { key: "o:vm", html: '<button class="icon-btn" data-action="voice-mode" title="Voice Mode">' + ICONS.wave + "</button>" }
      : NONE;
    if (open && snapshot.botPanel && !dropActive && !listening && !snapshot.voiceSession) {
      const { rows, labels } = snapshot.botPanel;
      if (botsOpen) {
        const html = '<button class="summary bot-switch" data-action="threads">‹ ' + esc(labels.threads) + '</button>';
        left = { key: "o:" + html, html };
      } else {
        const waiting = rows.some((row) => row.state === "needs-you");
        const button = '<button class="btn small bot-switch" data-action="bots" title="' + esc(labels.bots) + '">' +
          (waiting ? '<span class="alert"><i></i></span> ' : "") + esc(labels.bots) + '</button>';
        right = { key: "o:" + button, html: button + right.html };
      }
    }
    return { left, right };
  }

  let summaryLive = null;
  function clearSummaryLive() {
    if (!summaryLive) return;
    summaryLive.destroy();
    summaryLive = null;
  }

  function paintWing(el, slot, next) {
    if (slot === "left" && next.summary) {
      if (lastWing.left === next.key && summaryLive && summaryLive.el.isConnected) {
        summaryLive.update(next.summary.text, next.summary.live, next.summary.tone);
        return;
      }
      const swapping = lastWing.left !== "";
      lastWing.left = next.key;
      clearSummaryLive();
      summaryLive = createLiveText("summary", next.summary.text, next.summary.live, next.summary.tone, false);
      el.replaceChildren(summaryLive.el);
      summaryLive.measure();
      if (swapping) summaryLive.el.classList.add("swap-in");
      return;
    }
    if (slot === "left") clearSummaryLive();
    if (lastWing[slot] === next.key) return;
    const swapping = lastWing[slot] !== "" && next.key !== "";
    lastWing[slot] = next.key;
    el.innerHTML = next.html;
    if (swapping) for (const child of el.children) child.classList.add("swap-in");
  }

  let lastHudRow = "";
  let hudState = null;
  function clearHudState() {
    if (!hudState) return;
    hudState.detailLive.destroy();
    hudState = null;
  }

  function paintHudRow(next) {
    if (!next || !next.key) {
      clearHudState();
      if (lastHudRow !== "") {
        lastHudRow = "";
        hudRow.innerHTML = "";
        hudRow.classList.remove("content-in");
      }
      return;
    }
    if (hudState && lastHudRow === next.key) {
      if (hudState.iconHtml !== next.iconHtml) {
        hudState.iconHtml = next.iconHtml;
        hudState.iconSlot.innerHTML = next.iconHtml;
      }
      if (hudState.titleEl.textContent !== next.title) hudState.titleEl.textContent = next.title;
      hudState.detailLive.update(next.detail, next.liveDetail, "");
      return;
    }
    clearHudState();
    lastHudRow = next.key;
    const iconSlot = document.createElement("span");
    iconSlot.style.display = "contents";
    iconSlot.innerHTML = next.iconHtml;
    const titleEl = document.createElement("span");
    titleEl.className = "hud-title";
    titleEl.textContent = next.title;
    const detailLive = createLiveText("hud-detail", next.detail, next.liveDetail, "", true);
    hudRow.replaceChildren(iconSlot, titleEl, detailLive.el);
    detailLive.measure();
    hudRow.classList.remove("content-in");
    void hudRow.offsetWidth;
    hudRow.classList.add("content-in");
    hudState = { iconHtml: next.iconHtml, iconSlot, titleEl, detailLive };
  }

  // ---- Voice Mode ----
  // One skeleton per session, so the wave's canvas and the label's live region survive every update.
  const VOICE_SKELETON = '<div class="v-head"><div class="v-label" role="status" aria-live="polite" aria-atomic="true"></div>' +
    '<span class="v-muted" hidden></span></div>' +
    '<div class="v-wave-slot"><canvas class="v-wave" data-wave aria-hidden="true"></canvas></div>' +
    '<div class="v-body"></div><div class="v-controls"></div>';
  let voiceBuilt = false;
  let lastVoiceLabel = "";
  let lastVoiceBody = "";
  let lastVoiceControls = "";
  let lastVoiceExpanded = null;
  // Whether this window has the keyboard: M, Return and Esc only work then, so only then are they shown.
  let windowKey = document.hasFocus();

  const KEY_CAPS = { m: "M", return: "↩", escape: "esc", "right-option": "2× Right ⌥" };
  const KEY_ARIA = { m: "M", return: "Enter", escape: "Escape" };

  function keyName(key, L) {
    return key === "m" ? "M" : key === "return" ? L.keyReturn : key === "escape" ? L.keyEscape : L.keyEndGesture;
  }

  function voiceAct(action, label, key, L) {
    const name = key ? label + ", " + keyName(key, L) : label;
    return '<button class="v-act" data-action="' + action + '" aria-label="' + esc(name) + '"' +
      (key && KEY_ARIA[key] ? ' aria-keyshortcuts="' + KEY_ARIA[key] + '"' : "") +
      (key ? ' title="' + esc(name) + '"' : "") + ">" + esc(label) +
      (key ? '<kbd aria-hidden="true">' + KEY_CAPS[key] + "</kbd>" : "") + "</button>";
  }

  function voiceTone(state) {
    return state === "approval" ? "amber" : state === "error" || state === "no-permission" ? "red" : "";
  }

  // Captions, or the one row a state carries; buttons sit under the row's text, leading-aligned.
  function voiceBody(session) {
    const v = session.view;
    const L = session.labels;
    if(session.global){
      const g=session.global;
      const caption=g.caption?'<p class="v-cap'+(g.tentative?' user':'')+'">'+esc(g.state==="error"?g.caption:liveTail(g.caption))+'</p>':"";
      const pill=g.actionPill?'<span class="v-action-pill" role="status">'+esc(g.actionPill)+'</span>':"";
      const work=g.state==="error"?"":(g.work||[]).map(job=>{
        const data=' data-task="'+esc(job.taskId)+'"';
        const label=esc([job.title,job.summary].filter(Boolean).join(" · "));
        const open='<button class="v-act v-job-open" data-action="v-open-work"'+data+' title="'+label+'"><span>'+label+'</span><strong>'+esc(job.status==="needsInput"?L.work.review:L.work.openChat)+'</strong></button>';
        const cancel=g.notice!=="reconnecting"&&["running","queued","needsInput"].includes(job.status)
          ?'<button class="v-act" data-action="v-cancel-work"'+data+'>'+esc(L.work.cancelTask)+'</button>':"";
        return '<div class="v-job">'+open+cancel+'</div>';
      }).join("");
      return {item:"",html:'<div class="v-caps">'+caption+pill+(work?'<div class="v-jobs">'+work+'</div>':"")+'</div>'};
    }
    if (v.state === "approval" && v.approval) {
      const a = v.approval;
      const data = ' data-env="' + esc(a.environmentId) + '" data-thread="' + esc(a.threadId) + '" data-request="' + esc(a.requestId) + '"';
      // Never approved by voice: the buttons are the only way to answer.
      return { item: "a:" + a.requestId, html: '<div class="v-row amber" role="alert" aria-live="assertive"><span class="v-well amber" aria-hidden="true">!</span>' +
        '<div class="v-text"><div class="v-main code">' + esc(a.text) + '</div><div class="v-sub">' + esc(a.threadTitle) + "</div>" +
        '<div class="v-acts"><button class="btn small" data-action="v-deny"' + data + ">" + esc(L.deny) + "</button>" +
        '<button class="btn small primary" data-action="v-approve"' + data + ">" + esc(L.allow) + "</button></div></div></div>" };
    }
    if (v.state === "tool" && v.pendingLaunch) {
      return { item: "", html: '<div class="v-row"><span class="v-well" aria-hidden="true">' + ICONS.vtool + '</span><div class="v-text"><div class="v-main">' +
        esc(v.detail || session.label) + '</div><div class="v-sub">' + esc(L.launchHint) + '</div><div class="v-acts"><button class="btn small" data-action="v-cancel">' + esc(L.cancel) + "</button></div></div></div>" };
    }
    if (v.state === "error" || v.state === "no-permission") {
      const blocked = v.state === "no-permission";
      return { item: "", html: '<div class="v-row red" role="alert" aria-live="assertive"><span class="v-well red" aria-hidden="true">' + (blocked ? ICONS.vblocked : "!") + "</span>" +
        '<div class="v-text"><div class="v-main">' + esc(blocked ? L.micBlockedHelp : v.detail || session.label) + '</div><div class="v-acts"><button class="btn small primary" data-action="' +
        (blocked ? "v-mic-settings" : "v-retry") + '">' + esc(blocked ? L.openSettings : L.retry) + "</button></div></div></div>" };
    }
    if (!v.userCaption && !v.assistantCaption) return { item: "", html: "" };
    // Live words show their newest end, so the clamp never hides what you just said.
    const userText = v.state === "interrupted" && v.userCaption ? "\u201C" + liveTail(v.userCaption) + "\u201D"
      : v.state === "user-speaking" ? liveTail(v.userCaption) : v.userCaption;
    const user = userText ? '<p class="v-cap user">' + esc(userText) + "</p>" : "";
    const cut = v.state === "interrupted";
    const reply = v.assistantCaption ? '<p class="v-cap' + (cut ? " cut" : "") + '">' +
      (cut ? '<em class="v-note">' + esc(L.interrupted) + " </em>" : "") + esc(v.assistantCaption) + "</p>" : "";
    // A cut reply comes first, as it was said: then the words that stopped it.
    return { item: "", html: '<div class="v-caps">' + (v.state === "interrupted" ? reply + user : user + reply) + "</div>" };
  }

  function liveTail(text) {
    if (text.length <= 88) return text;
    const tail = text.slice(-88);
    const space = tail.indexOf(" ");
    return "…" + (space > 0 && space < 20 ? tail.slice(space + 1) : tail);
  }

  function voiceControls(session) {
    const v = session.view;
    const L = session.labels;
    const stopped = v.state === "error" || v.state === "no-permission";
    if(session.global){
      const g=session.global;
      const first=stopped?voiceAct("v-retry",L.retry,null,L)+voiceAct("v-settings",L.openSettings,null,L):
        voiceCircle("v-mute",v.muted?L.unmute:L.mute,null,L,v.muted?ICONS.vmicOff:ICONS.vmic,v.muted?" muted":"");
      return first+(v.speaking?voiceAct("v-stop-speech",L.work.interrupt,null,L):"")+(g.receiptTarget&&!stopped?voiceAct("v-open-chat",L.openChat,null,L):"")+voiceAct("v-end",L.end,g.escapeSupported?"escape":null,L);
    }
    const keys = M.voiceControlKeys(windowKey, stopped);
    // Nothing to mute while the mic is blocked or the session has stopped.
    const mute = stopped ? "" : voiceCircle("v-mute", v.muted ? L.unmute : L.mute, keys.mute, L,
      v.muted ? ICONS.vmicOff : ICONS.vmic, v.muted ? " muted" : "");
    return mute +
      voiceAct("v-open-chat", L.openChat, keys.openChat, L) +
      voiceCircle("v-end", L.end, keys.end, L, ICONS.x, " end");
  }

  // Mute and End as the chat and the card draw them: icon circles; the key lives in the name.
  function voiceCircle(action, label, key, L, icon, extra) {
    const name = key ? label + ", " + keyName(key, L) : label;
    return '<button class="v-circ' + extra + '" data-action="' + action + '" aria-label="' + esc(name) + '"' +
      (key && KEY_ARIA[key] ? ' aria-keyshortcuts="' + KEY_ARIA[key] + '"' : "") +
      ' title="' + esc(name) + '">' + icon + "</button>";
  }

  // The label swaps at once: a fading label reads as the wrong state, or as no state at all.
  function paintVoiceLabel(text, tone) {
    const key = tone + ":" + text;
    if (key === lastVoiceLabel) return;
    lastVoiceLabel = key;
    const holder = voiceEl.querySelector(".v-label");
    const span = document.createElement("span");
    span.textContent = text;
    if (tone) span.className = tone;
    holder.replaceChildren(span);
  }

  function clearVoice() {
    if (!voiceBuilt) return;
    voiceBuilt = false;
    voiceEl.innerHTML = "";
    lastVoiceLabel = lastVoiceBody = lastVoiceControls = lastVoiceState = "";
    lastVoiceExpanded = null;
    voiceEl.classList.remove("v-grow", "v-stopped", "v-failed");
  }

  function paintVoice(session, expanded) {
    if (!session || (mode !== "voice" && mode !== "voice-open")) {
      voiceGuard = M.stepInputGuard(voiceGuard, "", Date.now());
      clearVoice();
      return;
    }
    if (!voiceBuilt) { voiceEl.innerHTML = VOICE_SKELETON; voiceBuilt = true; }
    const v = session.view;
    voiceEl.classList.toggle("v-stopped", expanded && (v.state === "error" || v.state === "no-permission" || v.state === "approval" || v.state === "tool"));
    voiceEl.classList.toggle("v-failed", expanded && (v.state === "error" || v.state === "no-permission"));
    if (expanded !== lastVoiceExpanded) {
      const grew = expanded && lastVoiceExpanded === false;
      lastVoiceExpanded = expanded;
      voiceEl.classList.remove("v-grow");
      if (grew && !reducedMotion.matches) { void voiceEl.offsetWidth; voiceEl.classList.add("v-grow"); }
    }
    paintVoiceLabel(session.label, voiceTone(v.state));
    let targetPill=voiceEl.querySelector(".v-target");
    if(session.global){
      if(!targetPill){targetPill=document.createElement("span");targetPill.className="v-target";voiceEl.append(targetPill);}
      const name=(session.global.inputMode==="ptt"?"PTT · ":"Hands-free · ")+session.global.targetLabel;
      if(targetPill.textContent!==name){targetPill.textContent=name;targetPill.title=name;}
    }else if(targetPill)targetPill.remove();
    const muted = voiceEl.querySelector(".v-muted");
    // "Muted" is already the label while listening; elsewhere the glyph says the mic is off.
    const showMuted = v.muted && v.state !== "listening" && v.state !== "user-speaking";
    if (muted.hidden === showMuted) { muted.hidden = !showMuted; muted.innerHTML = showMuted ? ICONS.vmicOff : ""; }
    const body = expanded ? voiceBody(session) : { item: "", html: "" };
    voiceGuard = M.stepInputGuard(voiceGuard, body.item, Date.now());
    const controls = expanded ? voiceControls(session) : "";
    // Captions swap in place as the state changes, so a turn never blanks the panel; only a new
    // kind of body (captions, a request, a launch, an error) fades in.
    const kind = body.html.slice(0, body.html.indexOf(">") + 1);
    const fresh = kind !== lastVoiceState;
    lastVoiceState = kind;
    if (body.html !== lastVoiceBody) {
      lastVoiceBody = body.html;
      const el = voiceEl.querySelector(".v-body");
      el.innerHTML = body.html;
      if (fresh && body.html && !reducedMotion.matches) {
        el.classList.remove("v-swap");
        void el.offsetWidth;
        el.classList.add("v-swap");
      }
    }
    if (controls !== lastVoiceControls) {
      lastVoiceControls = controls;
      voiceEl.querySelector(".v-controls").innerHTML = controls;
    }
  }

  function voiceAction(action, d) {
    if (!voiceHold) return;
    const global=voiceHold.session.global;
    if(global){
      const control={"v-open-work":"open-work","v-cancel-work":"cancel-work","v-stop-speech":"stop-speech","v-end":"end","v-mute":"mute","v-open-chat":"open","v-retry":"retry","v-settings":"settings"}[action];
      if(control)bridge.sendAction({type:"global-voice-control",action:control,sessionId:global.sessionId,taskId:d.task});
      return;
    }
    switch (action) {
      case "v-mute": bridge.sendAction({ type: "voice-session-mute" }); break;
      case "v-end": voicePinned = false; bridge.sendAction({ type: "voice-session-end" }); break;
      case "v-open-chat": bridge.sendAction({ type: "voice-session-open-chat" }); if (open) { closeIsland(); return; } break;
      case "v-approve":
      case "v-deny":
        if (M.isInputGuarded(voiceGuard, Date.now())) return;
        bridge.sendAction({ type: action === "v-approve" ? "voice-session-approve" : "voice-session-deny", environmentId: d.env, threadId: d.thread, requestId: d.request });
        break;
      case "v-cancel": bridge.sendAction({ type: "voice-session-cancel-launch" }); break;
      case "v-retry": bridge.sendAction({ type: "voice-session-retry" }); break;
      case "v-mic-settings": bridge.sendAction({ type: "voice-session-open-mic-settings" }); break;
      default: return;
    }
    afterPassiveAction();
  }

  // ---- Open panel ----
  function rowSubData(row) {
    const t = row.thread;
    if (row.state === "done") return { label: "Done", phase: null, detail: "", live: false, tone: "done" };
    if (row.state === "failed") return { label: "Failed", phase: null, detail: "", live: false, tone: "failed" };
    if (row.state === "limited") return { label: "Usage limit", phase: null, detail: "", live: false, tone: "limited" };
    if (row.state === "needs-you") {
      const first = row.requests[0];
      // The open card already says what is asked.
      const isFocused = row.requests.some((r) => M.requestId(r) === focusedId);
      const what = !first || isFocused ? "" : first.kind === "approval" ? first.title + (first.detail ? ": " + first.detail : "")
        : first.kind === "question" ? (first.questions[0] ? first.questions[0].question : "Has a question")
        : "Plan ready" + (first.stepCount > 0 ? " · " + first.stepCount + " to-dos" : "");
      return {
        label: first && first.kind === "plan" ? "Plan ready" : "Needs you",
        phase: "input",
        detail: first && first.kind === "plan" ? "" : what,
        live: false,
        tone: "needs-you",
      };
    }
    return {
      label: t.detail || t.phaseLabel || "Working",
      phase: t.phase || "working",
      detail: "",
      live: true,
      tone: "",
    };
  }

  function updateRowSide(entry, row) {
    const t = row.thread;
    const sideEl = entry.sideEl;
    if (row.state === "done" || row.state === "failed" || row.state === "limited") {
      const key = "dismiss:" + t.key;
      if (entry.sideKey !== key) {
        entry.sideKey = key;
        sideEl.innerHTML = '<button class="x" data-action="dismiss" data-key="' + esc(t.key) + '" title="Clear">' + ICONS.x + "</button>";
        entry.timeEl = null;
        entry.progEl = null;
      }
      return;
    }
    const focused = row.requests.some((r) => M.requestId(r) === focusedId);
    const first = row.requests[0];
    if (!focused && first && first.kind === "approval" && first.canRespond) {
      const choices = M.inlineApprovalChoices(first);
      if (choices) {
        const key = "inline:" + first.requestId + ":" + choices.decline.decision + ":" + choices.accept.decision;
        if (entry.sideKey !== key) {
          entry.sideKey = key;
          const b = (option, label, primary) => '<button class="btn small' + (primary ? " primary" : "") + '" data-action="approve" data-request="' +
            esc(first.requestId) + '" data-decision="' + option.decision + '">' + label + "</button>";
          sideEl.innerHTML = '<div class="inline">' + b(choices.decline, "Deny", false) + b(choices.accept, "Allow", true) + "</div>";
          entry.timeEl = null;
          entry.progEl = null;
        }
        return;
      }
    }
    if (entry.sideKey !== "status") {
      entry.sideKey = "status";
      sideEl.innerHTML = "";
      entry.timeEl = null;
      entry.progEl = null;
    }
    if (t.startedAt) {
      const since = String(t.startedAt);
      if (!entry.timeEl) {
        entry.timeEl = document.createElement("span");
        entry.timeEl.className = "time";
        entry.timeEl.dataset.since = since;
        entry.timeEl.textContent = M.formatElapsed(Date.now() - t.startedAt);
        sideEl.insertBefore(entry.timeEl, entry.progEl);
      } else if (entry.timeEl.dataset.since !== since) {
        entry.timeEl.dataset.since = since;
        entry.timeEl.textContent = M.formatElapsed(Date.now() - t.startedAt);
      }
    } else if (entry.timeEl) {
      entry.timeEl.remove();
      entry.timeEl = null;
    }
    const hasPlan = Boolean(t.plan && t.plan.total > 0 && row.state === "running");
    if (hasPlan) {
      const pct = Math.round(Math.max(0, Math.min(1, t.plan.completed / t.plan.total)) * 100);
      const num = t.plan.completed + "/" + t.plan.total;
      if (!entry.progEl) {
        const prog = document.createElement("span");
        prog.className = "prog";
        prog.innerHTML = slider(t.plan.completed / t.plan.total) + '<span class="num">' + num + "</span>";
        sideEl.appendChild(prog);
        entry.progEl = prog;
      } else {
        const bar = entry.progEl.querySelector(".slider i");
        if (bar) bar.style.width = pct + "%";
        const numEl = entry.progEl.querySelector(".num");
        if (numEl && numEl.textContent !== num) numEl.textContent = num;
      }
    } else if (entry.progEl) {
      entry.progEl.remove();
      entry.progEl = null;
    }
  }

  function createThreadRow(row) {
    const t = row.thread;
    const sub = rowSubData(row);
    const el = document.createElement("div");
    el.dataset.rowKey = t.key;
    const main = document.createElement("div");
    main.className = "row-main";
    main.dataset.action = "row";
    main.dataset.key = t.key;
    const avatarSlot = document.createElement("span");
    avatarSlot.style.display = "contents";
    const textEl = document.createElement("div");
    textEl.className = "text";
    const titleEl = document.createElement("div");
    titleEl.className = "title";
    const subEl = document.createElement("div");
    subEl.className = "sub";
    const phaseSlot = document.createElement("span");
    phaseSlot.style.display = "contents";
    const livePh = createLiveText("ph", sub.label, sub.live, sub.tone, false);
    const liveDetail = createLiveText("detail", sub.detail, sub.live, "", true);
    subEl.append(phaseSlot, livePh.el, liveDetail.el);
    textEl.append(titleEl, subEl);
    const sideEl = document.createElement("div");
    sideEl.className = "side";
    main.append(avatarSlot, textEl, sideEl);
    el.appendChild(main);
    const entry = {
      key: t.key,
      el,
      mainEl: main,
      avatarSlot,
      avatarHtml: "",
      titleEl,
      phaseSlot,
      phaseKey: null,
      livePh,
      liveDetail,
      sideEl,
      sideKey: "",
      timeEl: null,
      progEl: null,
      cardEl: null,
      cardKey: "",
      phase: "steady",
      closing: false,
      targetHeight: 0,
      cancelPresence: null,
      measure() { livePh.measure(); liveDetail.measure(); },
      stopLive() { livePh.stopLive(); liveDetail.stopLive(); },
      destroy() {
        if (entry.cancelPresence) { entry.cancelPresence(); entry.cancelPresence = null; }
        livePh.destroy();
        liveDetail.destroy();
      },
    };
    updateThreadRow(entry, row, true);
    return entry;
  }

  function updateThreadRow(entry, row, initial) {
    const focusedRequest = row.requests.find((r) => M.requestId(r) === focusedId) || null;
    const t = row.thread;
    entry.el.className = "row state-" + row.state + (focusedRequest ? " is-focused" : "");
    const av = avatar(t);
    if (entry.avatarHtml !== av) { entry.avatarHtml = av; entry.avatarSlot.innerHTML = av; }
    if (entry.titleEl.textContent !== t.title) entry.titleEl.textContent = t.title;
    const sub = rowSubData(row);
    const nextPhase = sub.phase || "";
    if (entry.phaseKey !== nextPhase) {
      entry.phaseKey = nextPhase;
      entry.phaseSlot.innerHTML = nextPhase ? phaseIcon(nextPhase) : "";
    }
    if (!initial) {
      entry.livePh.update(sub.label, sub.live, sub.tone);
      entry.liveDetail.update(sub.detail, sub.live, "");
    }
    updateRowSide(entry, row);
    const prevCardKey = entry.cardKey;
    if (!focusedRequest) {
      if (entry.cardEl) { entry.cardEl.remove(); entry.cardEl = null; entry.cardKey = ""; }
    } else {
      const cardHtml = requestCard(row, focusedRequest);
      // Typing in #custom-answer mutates question.custom in place without rebuilding the card.
      const cardKey = cardHtml.replace(/id="custom-answer" placeholder="[^"]*" value="[^"]*"/, "") +
        JSON.stringify({ i: question.index, a: question.answers });
      if (entry.cardKey !== cardKey) {
        const active = document.activeElement;
        const customFocused = active && active.id === "custom-answer" && entry.cardEl && entry.cardEl.contains(active);
        const selection = customFocused ? [active.selectionStart, active.selectionEnd] : null;
        entry.cardKey = cardKey;
        const tmp = document.createElement("div");
        tmp.innerHTML = cardHtml;
        const nextCard = tmp.firstElementChild;
        if (entry.cardEl) entry.cardEl.replaceWith(nextCard);
        else entry.el.appendChild(nextCard);
        entry.cardEl = nextCard;
        if (customFocused && open) {
          const custom = nextCard && nextCard.querySelector("#custom-answer");
          if (custom) { custom.focus(); custom.setSelectionRange(selection[0], selection[1]); }
        }
      }
    }
    if (entry.phase === "enter" && prevCardKey !== entry.cardKey && entry.el.isConnected) {
      const h = entry.el.scrollHeight || entry.targetHeight;
      if (h > 0) { entry.targetHeight = h; entry.el.style.setProperty("--row-h", h + "px"); }
    }
  }

  // Who asks (when a subagent does) and where this request sits among all of them.
  function subagentNote(row, request, label) {
    const list = M.openRequests(snapshot, answered);
    const who = request.threadId !== row.thread.threadId ? "A subagent asks" : "";
    const index = list.findIndex((entry) => entry.id === M.requestId(request));
    const pager = list.length > 1 ? '<span class="pager">' + (index + 1) + " of " + list.length + " · ⌘↓</span>" : "";
    const text = [who, label].filter(Boolean).join(" · ");
    return text || pager ? '<div class="req-label"><span>' + esc(text) + "</span>" + pager + "</div>" : "";
  }

  function approvalCard(row, approval) {
    let html = subagentNote(row, approval, approval.title);
    // A word joiner between hyphens keeps a flag like --reporter whole when the command wraps.
    if (approval.detail) html += '<div class="code">' + esc(approval.detail).replace(/-(?=-)/g, "-\u2060") + "</div>";
    if (approval.reason) html += '<div class="reason">' + esc(approval.reason) + "</div>";
    if (!approval.canRespond) {
      return html + '<div class="actions"><span class="spacer reason">Answer this one in Matter.</span><button class="btn primary" data-action="open-thread" data-env="' +
        esc(row.thread.environmentId) + '" data-thread="' + esc(row.thread.threadId) + '">Open ↗</button></div>';
    }
    html += '<div class="actions">';
    for (const [i, option] of M.orderedApprovalOptions(approval).entries()) {
      html += '<button class="btn' + (option.decision === "accept" ? " primary" : "") + '" data-action="approve" data-request="' + esc(approval.requestId) +
        '" data-decision="' + option.decision + '" title="' + esc(option.warning || "") + '">' + esc(option.label) + "<kbd>" + (i + 1) + "</kbd></button>";
    }
    return html + "</div>";
  }

  function questionState(input) {
    if (question.id !== input.requestId) question = { id: input.requestId, index: 0, answers: {}, custom: "" };
    return question;
  }

  function hasAnswer(state, q) {
    const picked = state.answers[q.id];
    return (Array.isArray(picked) ? picked.length > 0 : picked !== undefined) || state.custom.trim().length > 0;
  }

  function questionCard(row, input) {
    const state = questionState(input);
    const q = input.questions[state.index] || input.questions[0];
    if (!q) return "";
    const picked = state.answers[q.id];
    const pickedSet = new Set(Array.isArray(picked) ? picked : picked ? [picked] : []);
    let html = subagentNote(row, input, "") + '<div class="q-text" title="' + esc(q.question) + '">' + esc(q.question) +
      (input.questions.length > 1 ? '<span class="q-step">' + (state.index + 1) + "/" + input.questions.length + "</span>" : "") + "</div>";
    html += '<div class="options">' + q.options.map((option, i) =>
      '<button class="option' + (pickedSet.has(option.value) ? " is-picked" : "") + '" data-action="pick-option" data-value="' + esc(option.value) + '">' +
      '<span class="letter">' + String.fromCharCode(65 + i) + "</span><span><div>" + esc(option.label) + "</div>" +
      (option.description ? '<div class="desc">' + esc(option.description) + "</div>" : "") + "</span></button>").join("") + "</div>";
    if (q.allowCustomAnswer) html += '<input class="custom" id="custom-answer" placeholder="Something else…" value="' + esc(state.custom) + '" />';
    const last = state.index >= input.questions.length - 1;
    html += '<div class="actions">' + (input.dismissible ? '<button class="btn" data-action="skip-question">Skip</button>' : "") +
      '<span class="spacer"></span><button class="btn primary" data-action="submit-question"' + (hasAnswer(state, q) ? "" : " disabled") + ">" +
      (last ? "Submit" : "Next") + "<kbd>↵</kbd></button></div>";
    return html;
  }

  function planCard(row, plan) {
    let html = subagentNote(row, plan, "") + (plan.title ? '<div class="plan-title">' + esc(plan.title) + "</div>" : "");
    if (plan.steps.length > 0) {
      html += '<ul class="steps">' + plan.steps.slice(0, 4).map((step) => "<li>" + esc(step) + "</li>").join("") +
        (plan.stepCount > Math.min(4, plan.steps.length) ? '<li class="more">+' + (plan.stepCount - Math.min(4, plan.steps.length)) + " more</li>" : "") + "</ul>";
    }
    const data = ' data-env="' + esc(plan.environmentId) + '" data-thread="' + esc(plan.threadId) + '"';
    return html + '<div class="actions"><button class="btn" data-action="open-thread"' + data + '>Open ↗</button><span class="spacer"></span>' +
      '<button class="btn" data-action="revise"' + data + ">Revise…</button>" +
      (plan.canApprove ? '<button class="btn primary" data-action="approve-plan" data-plan="' + esc(plan.planId) + '"' + data + ">Approve<kbd>↵</kbd></button>" : "") + "</div>";
  }

  function requestCard(row, request) {
    const inner = request.kind === "approval" ? approvalCard(row, request)
      : request.kind === "question" ? questionCard(row, request) : planCard(row, request);
    return '<div class="card">' + inner + "</div>";
  }

  // The focused request stays put while it exists; otherwise the first one.
  function focusedRequest() {
    const list = M.openRequests(snapshot, answered);
    if (list.length === 0) { focusedId = null; return null; }
    const found = list.find((entry) => entry.id === focusedId);
    const entry = found || list[0];
    focusedId = entry.id;
    return entry;
  }

  function dropStage() {
    const selected = snapshot.selectedThread;
    const zone = (id, label, sub, enabled) =>
      '<div class="zone' + (dropZone === id ? " is-over" : "") + (enabled ? "" : " is-disabled") + '" data-zone="' + id + '"><b>' + esc(label) + "</b><span>" + esc(sub) + "</span></div>";
    const html = '<div class="zones">' +
      zone("thread", "This thread", selected ? selected.title : "None open", Boolean(selected)) +
      zone("new-thread", "New thread", "Start with it", Boolean(snapshot.canStartThread)) +
      zone("task", "New task", "Save for later", Boolean(snapshot.canCreateTask)) +
      '</div><div class="hint">Drop to attach, then add a note before sending.</div>';
    return { key: "drop:" + dropZone + ":" + (selected ? selected.title : ""), html };
  }

  function botRowMeta(row) {
    const live = row.state === "working" || row.state === "waiting";
    const tone = row.state === "working" ? "working" : row.state === "error" ? "error" : row.state === "needs-you" ? "needs-you" : "";
    return { live, tone };
  }

  let botFaceId = 0;
  function createBotRow(row, labels) {
    const meta = botRowMeta(row);
    const el = document.createElement("div");
    el.dataset.rowKey = row.key;
    const main = document.createElement("button");
    main.className = "row-main";
    main.dataset.action = "open-bot";
    main.dataset.key = row.key;
    const avatarEl = document.createElement("span");
    avatarEl.className = "avatar";
    const textEl = document.createElement("span");
    textEl.className = "text";
    const titleEl = document.createElement("span");
    titleEl.className = "title";
    const subEl = document.createElement("span");
    subEl.className = "sub";
    const livePh = createLiveText("ph", row.label, meta.live, meta.tone, false);
    const detailEl = document.createElement("span");
    detailEl.className = "detail";
    subEl.append(livePh.el, detailEl);
    textEl.append(titleEl, subEl);
    main.append(avatarEl, textEl);
    const actionSlot = document.createElement("span");
    actionSlot.style.display = "contents";
    el.append(main, actionSlot);
    const entry = {
      key: row.key,
      el,
      mainEl: main,
      avatarEl,
      faceId: "island-face-" + (++botFaceId),
      avatarHtml: "",
      titleEl,
      livePh,
      detailEl,
      actionSlot,
      actionHtml: "",
      phase: "steady",
      closing: false,
      targetHeight: 0,
      cancelPresence: null,
      measure() { livePh.measure(); },
      stopLive() { livePh.stopLive(); },
      destroy() {
        if (entry.cancelPresence) { entry.cancelPresence(); entry.cancelPresence = null; }
        livePh.destroy();
      },
    };
    updateBotRow(entry, row, labels, true);
    return entry;
  }

  function updateBotRow(entry, row, labels, initial) {
    entry.el.className = "row bot-row state-" + row.state + (replyKey === row.key ? " is-focused" : "");
    const title = row.name + " · " + row.host;
    if (entry.mainEl.title !== title) entry.mainEl.title = title;
    const face = row.face ? { kind: "svg", color: row.face.color, markup: GLYPHS.botFaces[row.face.shape]?.replaceAll("island-face", entry.faceId) } : null;
    const av = projectIcon({ projectIcon: face, providerName: row.name });
    if (entry.avatarHtml !== av) { entry.avatarHtml = av; entry.avatarEl.innerHTML = av; }
    if (entry.titleEl.textContent !== row.name) entry.titleEl.textContent = row.name;
    const hostText = "· " + row.host;
    if (entry.detailEl.textContent !== hostText) entry.detailEl.textContent = hostText;
    const meta = botRowMeta(row);
    if (!initial) entry.livePh.update(row.label, meta.live, meta.tone);
    const key = esc(row.key);
    const busy = botPending ? " disabled" : "";
    const action = row.runId
      ? '<button class="icon-btn" data-action="stop-bot" data-key="' + key + '" data-run="' + esc(row.runId) +
        '" title="' + esc(labels.stop) + '" aria-label="' + esc(labels.stop + " · " + row.name) + '"' + busy +
        '><svg viewBox="0 0 16 16"><rect x="3" y="3" width="10" height="10" rx="2"/></svg></button>'
      : row.canReply && row.key !== replyKey
        ? '<button class="btn small" data-action="reply-bot" data-key="' + key + '"' + busy + '>' + esc(labels.reply) + '</button>'
        : "";
    if (entry.actionHtml !== action) { entry.actionHtml = action; entry.actionSlot.innerHTML = action; }
  }

  function paintBotReply() {
    const panel = botsOpen && !dropActive ? snapshot.botPanel : null;
    const row = panel && panel.rows.find((item) => item.key === replyKey);
    botReply.classList.toggle("is-hidden", !row);
    const message = panel && botFeedback ? botFeedback : row && !row.canReply && !botPending ? panel.labels.unavailable : "";
    if (botNotice.textContent !== message) botNotice.textContent = message;
    if (!row) {
      if (botText.value) botText.value = "";
      if (botRecipient.textContent) botRecipient.textContent = "";
      return;
    }
    const labels = panel.labels;
    const text = botDrafts.get(replyKey) || "";
    if (botText.value !== text) botText.value = text;
    botRecipient.textContent = row.name + " · " + row.host;
    botRecipient.title = botRecipient.textContent;
    botText.placeholder = labels.reply;
    botSend.title = labels.send;
    botCancel.title = labels.cancel;
    botCancel.disabled = Boolean(botPending);
    botText.readOnly = Boolean(botPending);
    botSend.disabled = !row.canReply || !!botPending || !text.trim();
  }

  botText.addEventListener("input", () => {
    if (replyKey === null) return;
    botDrafts.set(replyKey, botText.value);
    botFeedback = null;
    paintBotReply();
  });

  function submitBot(key, runId) {
    if (!botsOpen || botPending || !snapshot.botPanel) return;
    const row = snapshot.botPanel.rows.find((item) => item.key === key);
    const text = (botDrafts.get(key) || "").trim();
    if (!row || (runId ? runId !== row.runId : !row.canReply || !text || key !== replyKey)) return;
    const requestId = String(Date.now()) + ":" + key;
    botPending = { requestId, key, runId };
    botFeedback = null;
    bridge.sendAction(runId ? {type:"stop-bot", key, runId, requestId} : {type:"reply-bot", key, text, requestId});
    render();
  }

  // ---- Keyed row list & presence ----
  let listState = null;

  function clearListState() {
    if (!listState) return;
    for (const entry of listState.entries.values()) entry.destroy();
    listState.entries.clear();
    if (rowsObserver) rowsObserver.disconnect();
    listState = null;
  }

  function hasPresenceAnimation() {
    if (!listState) return false;
    for (const entry of listState.entries.values()) {
      if (entry.phase === "enter" || entry.phase === "exit") return true;
    }
    return false;
  }

  function beginRowEnter(state, entry) {
    if (entry.cancelPresence) { entry.cancelPresence(); entry.cancelPresence = null; }
    const h = entry.el.getBoundingClientRect().height || entry.targetHeight || 46;
    entry.targetHeight = h;
    entry.phase = "enter";
    entry.closing = false;
    entry.el.style.setProperty("--row-h", h + "px");
    entry.el.dataset.presence = "enter";
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      entry.el.removeEventListener("animationend", onEnd);
      entry.cancelPresence = null;
      if (entry.phase !== "enter") return;
      entry.phase = "steady";
      delete entry.el.dataset.presence;
      entry.el.style.removeProperty("--row-h");
      if (listState === state) markOverflow(state.rowsEl);
    };
    const onEnd = (event) => {
      if (event.animationName === "island-row-pop") { finish(); return; }
      if (event.target === entry.el && event.animationName === "island-row-open") {
        const popRunning = typeof entry.mainEl.getAnimations === "function"
          && entry.mainEl.getAnimations().some((a) => a.animationName === "island-row-pop");
        if (!popRunning) finish();
      }
    };
    entry.el.addEventListener("animationend", onEnd);
    entry.cancelPresence = () => { done = true; entry.el.removeEventListener("animationend", onEnd); };
    endWithoutAnimation(entry.el, "island-row-open", finish);
  }

  function finishRowExit(state, entry) {
    if (entry.cancelPresence) { entry.cancelPresence(); entry.cancelPresence = null; }
    entry.destroy();
    entry.el.remove();
    state.entries.delete(entry.key);
    if (listState === state) {
      markOverflow(state.rowsEl);
      syncOpenGeometry();
    }
  }

  function beginRowExit(state, entry) {
    if (entry.phase === "exit") return;
    if (entry.cancelPresence) { entry.cancelPresence(); entry.cancelPresence = null; }
    const h = entry.el.getBoundingClientRect().height || entry.targetHeight || 46;
    entry.targetHeight = h;
    entry.phase = "exit";
    entry.closing = false;
    entry.stopLive();
    entry.el.inert = true;
    entry.el.style.setProperty("--row-h", h + "px");
    entry.el.dataset.presence = "exit";
    let done = false;
    const onStart = (event) => {
      if (event.target !== entry.el || event.animationName !== "island-row-close") return;
      entry.closing = true;
      if (listState === state) syncOpenGeometry();
    };
    const finish = () => {
      if (done) return;
      done = true;
      entry.el.removeEventListener("animationstart", onStart);
      entry.el.removeEventListener("animationend", onEnd);
      entry.cancelPresence = null;
      finishRowExit(state, entry);
    };
    const onEnd = (event) => {
      if (event.target === entry.el && event.animationName === "island-row-close") finish();
    };
    entry.el.addEventListener("animationstart", onStart);
    entry.el.addEventListener("animationend", onEnd);
    entry.cancelPresence = () => {
      done = true;
      entry.el.removeEventListener("animationstart", onStart);
      entry.el.removeEventListener("animationend", onEnd);
    };
    endWithoutAnimation(entry.el, "island-row-close", finish);
  }

  function syncRowOrder(state, items, keyOf) {
    const { rowsEl, entries } = state;
    // Insert brand-new rows beside their next existing sibling without moving steady siblings.
    for (let i = items.length - 1; i >= 0; i -= 1) {
      const entry = entries.get(keyOf(items[i]));
      if (!entry || entry.el.isConnected) continue;
      let anchor = null;
      for (let j = i + 1; j < items.length; j += 1) {
        const next = entries.get(keyOf(items[j]));
        if (next && next.el.isConnected) { anchor = next.el; break; }
      }
      rowsEl.insertBefore(entry.el, anchor);
    }
    const desired = items.map((item) => entries.get(keyOf(item)).el);
    const active = [...rowsEl.children].filter((child) => {
      const entry = entries.get(child.dataset.rowKey);
      return entry && entry.phase !== "exit";
    });
    const inOrder = active.length === desired.length && active.every((el, idx) => el === desired[idx]);
    if (inOrder) return;
    for (let i = desired.length - 1; i >= 0; i -= 1) {
      const el = desired[i];
      const next = desired[i + 1] || null;
      if (el.nextElementSibling !== next) rowsEl.insertBefore(el, next);
    }
  }

  function reconcileList(state, items, keyOf, createRow, updateRow, firstPaint) {
    const nextKeys = new Set(items.map(keyOf));
    const toEnter = [];
    if (!firstPaint) {
      for (const entry of [...state.entries.values()]) {
        if (!nextKeys.has(entry.key)) beginRowExit(state, entry);
      }
    }
    for (const item of items) {
      const key = keyOf(item);
      let entry = state.entries.get(key);
      if (entry) {
        if (entry.phase === "exit") {
          if (entry.cancelPresence) { entry.cancelPresence(); entry.cancelPresence = null; }
          entry.el.inert = false;
          delete entry.el.dataset.presence;
          entry.el.style.removeProperty("--row-h");
          entry.phase = "steady";
          entry.closing = false;
          updateRow(entry, item, false);
          toEnter.push(entry);
        } else {
          updateRow(entry, item, false);
        }
      } else {
        entry = createRow(item);
        state.entries.set(key, entry);
        if (!firstPaint) toEnter.push(entry);
      }
    }
    syncRowOrder(state, items, keyOf);
    for (const item of items) {
      const entry = state.entries.get(keyOf(item));
      if (entry) entry.measure();
    }
    for (const entry of toEnter) beginRowEnter(state, entry);
    markOverflow(state.rowsEl);
  }

  function swapStageView(wasEmpty, sameKind, buildView) {
    const old = stage.querySelector(".view:not(.content-out)");
    if (old && !sameKind && !wasEmpty && !reducedMotion.matches) {
      old.inert = true;
      old.classList.add("content-out");
      old.addEventListener("animationend", () => old.remove(), { once: true });
    } else if (old) {
      old.remove();
    }
    for (const stale of stage.querySelectorAll(".content-out")) if (stale !== old) stale.remove();
    if (!buildView) return null;
    const view = document.createElement("div");
    view.className = "view" + (sameKind && !wasEmpty ? "" : " content-in");
    buildView(view);
    stage.appendChild(view);
    return view;
  }

  function paintStage() {
    composer.classList.toggle("is-hidden", !open || dropActive || botsOpen);
    noticeEl.hidden = chipsEl.hidden = botsOpen;
    paintBotReply();
    if (mode !== "open") {
      inputGuard = M.stepInputGuard(inputGuard, "", Date.now());
      if (lastStageKey === "none") return;
      const wasEmpty = lastStageKey === "" || lastStageKey === "none";
      lastStageKey = "none";
      clearListState();
      swapStageView(wasEmpty, false, null);
      return;
    }
    if (dropActive) {
      inputGuard = M.stepInputGuard(inputGuard, "", Date.now());
      const next = dropStage();
      if (next.key === lastStageKey) return;
      const wasEmpty = lastStageKey === "" || lastStageKey === "none";
      const sameKind = lastStageKey.split(":")[0] === "drop";
      lastStageKey = next.key;
      clearListState();
      swapStageView(wasEmpty, sameKind, (view) => { view.innerHTML = next.html; });
      return;
    }
    if (botsOpen) {
      inputGuard = M.stepInputGuard(inputGuard, "", Date.now());
      const { rows, labels } = snapshot.botPanel;
      if (rows.length === 0) {
        const key = "bots-empty:" + labels.empty;
        if (key === lastStageKey) return;
        const wasEmpty = lastStageKey === "" || lastStageKey === "none";
        lastStageKey = key;
        clearListState();
        swapStageView(wasEmpty, false, (view) => { view.innerHTML = '<div class="empty">' + esc(labels.empty) + "</div>"; });
        return;
      }
      if (listState && listState.kind === "bots") {
        reconcileList(listState, rows, (r) => r.key, (r) => createBotRow(r, labels), (e, r, init) => updateBotRow(e, r, labels, init), false);
        return;
      }
      const wasEmpty = lastStageKey === "" || lastStageKey === "none";
      lastStageKey = "bots";
      clearListState();
      const rowsEl = document.createElement("div");
      rowsEl.className = "rows";
      const view = swapStageView(wasEmpty, false, (v) => { v.appendChild(rowsEl); });
      listState = { kind: "bots", view, rowsEl, entries: new Map() };
      reconcileList(listState, rows, (r) => r.key, (r) => createBotRow(r, labels), (e, r, init) => updateBotRow(e, r, labels, init), true);
      if (rowsObserver) { rowsObserver.disconnect(); rowsObserver.observe(rowsEl); }
      return;
    }
    focusedRequest();
    const all = M.rows(snapshot, answered);
    inputGuard = M.stepInputGuard(inputGuard, focusedId || "", Date.now());
    if (all.length === 0) {
      if (lastStageKey === "empty") return;
      const wasEmpty = lastStageKey === "" || lastStageKey === "none";
      lastStageKey = "empty";
      clearListState();
      swapStageView(wasEmpty, false, (view) => {
        view.innerHTML = '<div class="empty">No agents running. <span class="hint-inline">Type to start one.</span></div>';
      });
      return;
    }
    if (listState && listState.kind === "rows") {
      reconcileList(listState, all, (r) => r.thread.key, createThreadRow, updateThreadRow, false);
      return;
    }
    const wasEmpty = lastStageKey === "" || lastStageKey === "none";
    lastStageKey = "rows";
    clearListState();
    const rowsEl = document.createElement("div");
    rowsEl.className = "rows";
    const view = swapStageView(wasEmpty, false, (v) => { v.appendChild(rowsEl); });
    listState = { kind: "rows", view, rowsEl, entries: new Map() };
    reconcileList(listState, all, (r) => r.thread.key, createThreadRow, updateThreadRow, true);
    if (rowsObserver) { rowsObserver.disconnect(); rowsObserver.observe(rowsEl); }
  }

  const rowsObserver = typeof ResizeObserver === "function"
    ? new ResizeObserver((entries) => { for (const entry of entries) markOverflow(entry.target); })
    : null;

  function markOverflow(el) {
    el.classList.toggle("has-more", el.scrollTop + el.clientHeight < el.scrollHeight - 8);
  }

  function targetLabel(t) {
    if (!t) return "No target";
    if (t.kind === "new-thread") return "New thread";
    if (t.kind === "task") return "Task";
    return M.threadTitle(snapshot, t.environmentId + ":" + t.threadId) || "Thread";
  }

  function ensureTarget() {
    target = M.reconcileTarget(snapshot, target);
    return M.captureTargets(snapshot);
  }

  function hasLocalPaths() {
    return files.length > 0 || urls.some((u) => /^file:/i.test(u));
  }

  const REMOTE_PATHS_NOTICE = "Local files can't go to a thread on another computer.";

  // The composer is built once, so typing and dictation never lose the caret.
  function paintComposer() {
    if (!open || dropActive || botsOpen) return;
    ensureTarget();
    const parsed = M.parseCapturePrefix(draft);
    const listening = snapshot.voice.phase !== "idle" && snapshot.voice.phase !== "error";
    document.getElementById("target-label").textContent = targetLabel(target);
    const badge = document.getElementById("mode-badge");
    badge.textContent = parsed.interactionMode === "plan" ? "Plan" : parsed.interactionMode === "goal" ? "Goal" : "";
    badge.classList.toggle("is-on", parsed.interactionMode !== "default");
    const chips = files.map((f, i) => '<span class="chip"><span>' + esc(f.name) + '</span><button data-action="remove-file" data-index="' + i + '">×</button></span>')
      .concat(urls.map((u, i) => '<span class="chip"><span>' + esc(u) + '</span><button data-action="remove-url" data-index="' + i + '">×</button></span>')).join("");
    if (chipsEl.dataset.key !== chips) { chipsEl.dataset.key = chips; chipsEl.innerHTML = chips; }
    const voice = snapshot.voice;
    const blocked = !notice && voice.micBlocked;
    const noticeHtml = blocked
      ? esc(blocked.help) + ' <button data-action="mic-settings">' + esc(blocked.openSettings) + "</button>"
      : esc(notice || voice.error || "");
    if (noticeEl.dataset.key !== noticeHtml) { noticeEl.dataset.key = noticeHtml; noticeEl.innerHTML = noticeHtml; }
    sendEl.disabled = !(target && (parsed.text.length > 0 || files.length > 0 || urls.length > 0));
    micEl.classList.toggle("is-on", listening);
    micEl.title = dictationHeld ? "Release ⌃ to stop" : "Dictate (hold ⌃)";
    draftEl.placeholder = listening ? "Listening…" : target && target.kind === "thread" ? "Reply or ask…" : "Ask or add a task…";
    if (draftEl.value !== draft) { draftEl.value = draft; autosize(); }
    let preview = document.getElementById("voice-preview");
    if (listening) {
      if (!preview) {
        preview = document.createElement("div");
        preview.id = "voice-preview";
        preview.setAttribute("aria-live", "polite");
        draftEl.parentElement.appendChild(preview);
      }
      paintVoicePreview(preview);
    } else if (preview) {
      preview.remove();
    }
  }

  // The live words sit after the draft inside the field: the draft prefix only lays them out.
  function paintVoicePreview(preview) {
    const committed = snapshot.voice.previewCommitted.trim();
    const tentative = snapshot.voice.previewTentative.trim();
    if (committed || tentative) draftEl.placeholder = "";
    const spacer = draft && !draft.endsWith(" ") && !draft.endsWith("\\n") ? " " : "";
    const prefix = draft ? '<span style="color:transparent">' + esc(draft) + spacer + "</span>" : "";
    preview.innerHTML = prefix + esc(committed) + (committed && tentative ? " " : "") + '<span class="tentative">' + esc(tentative) + "</span>";
  }

  function autosize() {
    draftEl.style.height = "auto";
    draftEl.style.height = Math.min(76, draftEl.scrollHeight) + "px";
  }

  // ---- Geometry ----
  function springFor(from, to, wingWidthChanged) {
    if (to === "voice-open") return from === "open" || from === "voice-open" ? "morph" : "expand";
    if (to === "voice") return from === "hidden" ? "notification" : from === "voice" ? "morph" : "collapse";
    if (to === "open") return from === "open" ? "morph" : "expand";
    if (to === "hud") return from === "open" ? "collapse" : "notification";
    if (to === "compact") {
      if (from === "hidden") return "notification";
      if (from === "compact") return wingWidthChanged ? "pop" : "morph";
      return "collapse";
    }
    return "collapse";
  }

  let lastCompact = null;

  function openPanelHeight() {
    if (!listState || !listState.rowsEl.isConnected || !hasPresenceAnimation()) {
      return Math.ceil(panel.offsetHeight);
    }
    let rowsSum = 0;
    let count = 0;
    for (const child of listState.rowsEl.children) {
      const entry = listState.entries.get(child.dataset.rowKey);
      if (!entry) continue;
      if (entry.phase === "exit") {
        if (entry.closing) continue;
        rowsSum += entry.targetHeight;
        count += 1;
      } else if (entry.phase === "enter") {
        rowsSum += entry.targetHeight;
        count += 1;
      } else {
        rowsSum += child.getBoundingClientRect().height;
        count += 1;
      }
    }
    const targetRowsH = Math.min(384, rowsSum + Math.max(0, count - 1) * 2);
    const chromeH = panel.getBoundingClientRect().height - listState.rowsEl.getBoundingClientRect().height;
    return Math.round(chromeH + targetRowsH);
  }

  function syncOpenGeometry() {
    if (mode !== "open" || !lastCompact) return;
    applyGeometry(lastCompact);
  }

  function applyGeometry(c) {
    lastCompact = c;
    // The voice layout takes its final width before it is measured, so captions wrap once.
    if (mode === "voice" || mode === "voice-open") root.style.setProperty("--voice-w", M.shellGeometry(mode, c, metrics, 0).width + "px");
    const contentH = mode === "open" ? openPanelHeight()
      : mode === "voice" || mode === "voice-open" ? Math.ceil(voiceEl.offsetHeight) : 0;
    const g = M.shellGeometry(mode, c, metrics, contentH);
    root.style.setProperty("--bar-h", metrics.notchHeight + "px");
    root.style.setProperty("--notch-w", (g.pill && mode !== "compact" ? 24 : metrics.notchWidth) + "px");
    const key = [mode, g.width, g.height, g.topRadius, g.bottomRadius, g.pill].join(",");
    if (key === lastGeometryKey) return;
    lastGeometryKey = key;
    const spring = springFor(previousMode, mode, previousWingWidth !== c.wingWidth);
    root.style.setProperty("--shell-ease", "var(--island-ease-" + spring + ")");
    root.style.setProperty("--shell-dur", "var(--island-dur-" + spring + ")");
    const top = g.pill ? M.PILL_TOP : 0;
    const d = 'path("' + M.shellPath(g, window.innerWidth, top) + '")';
    fillPath.style.d = d;
    rimPath.style.d = d;
    body.style.width = g.width + "px";
    body.style.height = g.height + "px";
    const br = g.pill ? Math.min(g.bottomRadius, g.height / 2) : g.bottomRadius;
    body.style.borderRadius = g.pill ? br + "px" : "0 0 " + br + "px " + br + "px";
    island.classList.toggle("is-pill", g.pill);
    for (const name of ["hidden", "compact", "hud", "open", "voice", "voice-open"]) island.classList.toggle("mode-" + name, mode === name);
    island.classList.toggle("is-hidden", mode === "hidden");
    previousMode = mode;
    previousWingWidth = c.wingWidth;
    if (mode === "hidden") scheduleIdleNotice();
  }

  let idleNoticeTimer = 0;
  function scheduleIdleNotice() {
    clearTimeout(idleNoticeTimer);
    const wait = reducedMotion.matches ? 0 : 420;
    idleNoticeTimer = setTimeout(() => { if (mode === "hidden" && bridge.notifyAnimationIdle) bridge.notifyAnimationIdle(); }, wait);
  }

  function applyBloom() {
    const bloom = pointerInside && (mode === "compact" || mode === "hidden" || mode === "hud") && !open;
    const sx = pressed ? ${t.press} : bloom ? ${t.hoverBloom.x} : 1;
    const sy = pressed ? ${t.press} : bloom ? ${t.hoverBloom.y} : 1;
    root.style.setProperty("--sx", String(sx));
    root.style.setProperty("--sy", String(sy));
    island.classList.toggle("is-pressed", pressed);
  }

  // Elapsed times tick once a second, only while the open island shows them.
  function syncClock() {
    const want = mode === "open" && stage.querySelector("[data-since]");
    if (want && !clockTimer) {
      clockTimer = setInterval(() => {
        const now = Date.now();
        for (const el of stage.querySelectorAll("[data-since]")) {
          const text = M.formatElapsed(now - Number(el.dataset.since));
          if (el.textContent !== text) el.textContent = text;
        }
      }, 1000);
    } else if (!want && clockTimer) {
      clearInterval(clockTimer);
      clockTimer = 0;
    }
  }

  // ---- Render ----
  function scheduleDeadline(c) {
    clearTimeout(deadlineTimer);
    const now = Date.now();
    const expiries = [...answered.values()].map((at) => at + M.ANSWER_TIMEOUT_MS);
    const deadlines = [hud.current ? hud.current.until : null, c.expiresAt, voiceWakeAt, ...expiries].filter((value) => typeof value === "number" && value > now);
    if (deadlines.length === 0) return;
    deadlineTimer = setTimeout(render, Math.min(...deadlines) - now + 16);
  }

  function render() {
    if (!snapshot) return;
    const now = Date.now();
    answered = M.pruneAnswered(answered, new Set(M.openRequests(snapshot).map((entry) => entry.id)), now);
    const c = M.deriveCompact(snapshot, now, answered);
    const event = M.activeHud(hud, now);
    const voiceStep = M.stepVoiceHold(voiceHold, snapshot.voiceSession || null, now);
    voiceHold = voiceStep.hold;
    voiceWakeAt = voiceStep.wakeAt;
    if (!voiceHold) voicePinned = false;
    const session = voiceHold ? voiceHold.session : null;
    const voiceSize = session
      ? M.voiceSize(session.view, { hover, pinned: voicePinned, mainWindowFocused: snapshot.mainWindowFocused, orbPanel: snapshot.settings.voiceOverlay !== "island" })
      : null;
    mode = session?.global ? "voice-open" : snapshot.settings.enabled
      ? M.resolveMode({ open, dropActive, hover, hud: Boolean(event), compactKind: c.kind, voice: voiceSize })
      : "hidden";
    const voiceMode = mode === "voice" || mode === "voice-open";
    if (!open || !snapshot.botPanel || voiceMode || !snapshot.settings.enabled) botsOpen = false;
    island.classList.toggle("voice-light", Boolean(session) && !metrics.hasNotch && snapshot.theme === "light");
    const wings = voiceMode ? { left: NONE, right: NONE } : mode === "open" ? openWings(c) : mode === "hud" ? hudContent(event) : mode === "compact" ? compactWings(c) : { left: NONE, right: NONE };
    paintWing(wingLeft, "left", wings.left);
    paintWing(wingRight, "right", wings.right);
    paintHudRow(wings.row || NONE);
    paintVoice(session, voiceSize === "expanded");
    paintStage();
    paintComposer();
    applyGeometry(c);
    // After the geometry: the voice canvas takes its size from the shell's width.
    mountWave();
    applyBloom();
    syncClock();
    scheduleDeadline(c);
  }

  if (typeof ResizeObserver === "function") {
    // Only height changes reshape the island; the width follows the body on every frame of a morph.
    const heights = new WeakMap();
    const regrow = new ResizeObserver((entries) => {
      let grew = false;
      for (const entry of entries) {
        const height = entry.target.offsetHeight;
        if (heights.get(entry.target) !== height) { heights.set(entry.target, height); grew = true; }
      }
      if (grew && (mode === "open" || mode === "voice" || mode === "voice-open")) {
        if (mode === "open" && hasPresenceAnimation()) syncOpenGeometry();
        else { lastGeometryKey = ""; render(); }
      }
    });
    regrow.observe(panel);
    regrow.observe(voiceEl);
  }

  // ---- Open / close ----
  function openIsland(reason) {
    if(snapshot?.voiceSession?.global)return;
    // The target is fixed when the island opens, so a busy thread can't take over the draft.
    // With nothing running, the composer starts a new thread rather than replying to an old one.
    if (!open && snapshot) target = M.reconcileTarget(snapshot, M.rows(snapshot, answered).length === 0 ? { kind: "new-thread" } : null);
    const wasOpen = open;
    open = true;
    if (!wasOpen && snapshot) targetFocusedRow();
    hover = false;
    hud = { ...hud, current: null };
    if (reason !== "drop") bridge.focusWindow();
    render();
    // With nothing to answer, the keyboard goes straight to the draft.
    if (!wasOpen && (reason !== "click" || M.openRequests(snapshot, answered).length === 0)) {
      if (M.openRequests(snapshot, answered).length === 0) focusDraft();
    }
  }

  function focusDraft() {
    draftEl.focus();
    draftEl.setSelectionRange(draft.length, draft.length);
  }

  function closeIsland() {
    flushDraft();
    const wasOpen = open;
    open = false;
    botFeedback = null;
    hover = false;
    dictationHeld = false;
    dropActive = false;
    dropZone = null;
    notice = "";
    focusedId = null;
    if (snapshot && snapshot.voice.phase === "recording") bridge.sendAction({ type: "voice-stop" });
    if (snapshot && snapshot.voice.phase === "error") bridge.sendAction({ type: "voice-cancel" });
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    if (wasOpen) bridge.releaseFocus();
    // Main made the window click-through; the next pointer move re-sends what the pointer is over.
    lastPassthrough = null;
    render();
  }

  // A click on the hover-opened island must not keep the keyboard from the app the user was in.
  function afterPassiveAction() {
    if (open) return;
    bridge.releaseFocus();
    lastPassthrough = null;
  }

  let draftTimer = 0;
  function flushDraft() {
    clearTimeout(draftTimer);
    draftTimer = 0;
    if (draft === lastSyncedDraft) return;
    lastSyncedDraft = draft;
    bridge.sendAction({ type: "update-draft", text: draft });
  }

  // Keystrokes reach main at most every 150 ms; submit, close, target and dictation changes flush first.
  function syncDraft(text, immediate) {
    draft = text;
    clearTimeout(draftTimer);
    draftTimer = 0;
    if (immediate) flushDraft();
    else if (text !== lastSyncedDraft) draftTimer = setTimeout(flushDraft, 150);
  }

  function submitCapture() {
    ensureTarget();
    const parsed = M.parseCapturePrefix(draft);
    if (!target || (!parsed.text && files.length === 0 && urls.length === 0)) return;
    if (hasLocalPaths() && !M.capturePathsAllowed(snapshot, target)) { notice = REMOTE_PATHS_NOTICE; render(); return; }
    notice = "";
    bridge.sendAction({ type: "submit-capture", target, text: parsed.text, interactionMode: parsed.interactionMode, files, urls });
    files = [];
    urls = [];
    syncDraft("", true);
    draftEl.value = "";
    closeIsland();
  }

  function findRequest(id) {
    const entry = M.openRequests(snapshot, answered).find((item) => item.id === id);
    return entry ? entry.request : null;
  }

  function respondApproval(requestId, decision) {
    const approval = findRequest(requestId);
    if (!approval || approval.kind !== "approval") return;
    answered.set(requestId, Date.now());
    bridge.sendAction({ type: "respond-approval", environmentId: approval.environmentId, threadId: approval.threadId, requestId, decision });
    afterPassiveAction();
    render();
  }

  function approvePlan(planId) {
    const plan = findRequest(planId);
    if (!plan || plan.kind !== "plan" || !plan.canApprove) return;
    answered.set(planId, Date.now());
    bridge.sendAction({ type: "approve-plan", environmentId: plan.environmentId, threadId: plan.threadId, planId });
    afterPassiveAction();
    render();
  }

  function inputBlocked() { return M.isInputGuarded(inputGuard, Date.now()); }

  function currentQuestionInput() {
    const entry = focusedRequest();
    return entry && entry.request.kind === "question" ? entry.request : null;
  }

  function pickOption(value) {
    const input = currentQuestionInput();
    if (!input) return;
    const state = questionState(input);
    const q = input.questions[state.index];
    if (!q) return;
    if (q.multiSelect) {
      const current = Array.isArray(state.answers[q.id]) ? state.answers[q.id] : [];
      state.answers[q.id] = current.includes(value) ? current.filter((v) => v !== value) : current.concat([value]);
    } else {
      state.answers[q.id] = value;
      state.custom = "";
    }
    render();
  }

  function submitQuestion() {
    const input = currentQuestionInput();
    if (!input) return;
    const state = questionState(input);
    const q = input.questions[state.index];
    if (q && state.custom.trim()) state.answers[q.id] = q.multiSelect ? [state.custom.trim()] : state.custom.trim();
    if (q && !hasAnswer(state, q)) return;
    if (state.index < input.questions.length - 1) {
      state.index += 1;
      state.custom = "";
      render();
      return;
    }
    answered.set(input.requestId, Date.now());
    bridge.sendAction({ type: "respond-user-input", environmentId: input.environmentId, threadId: input.threadId, requestId: input.requestId, answers: state.answers });
    afterPassiveAction();
    render();
  }

  function stepFocus(delta) {
    const list = M.openRequests(snapshot, answered);
    if (list.length < 2) return;
    const index = Math.max(0, list.findIndex((entry) => entry.id === focusedId));
    focusedId = list[(index + delta + list.length) % list.length].id;
    targetFocusedRow();
    render();
  }

  // While a request card is open, an empty composer replies to that chat.
  function targetFocusedRow() {
    if (hasDraftWork()) return;
    const entry = focusedRequest();
    if (entry) target = { kind: "thread", environmentId: entry.row.thread.environmentId, threadId: entry.row.thread.threadId };
  }

  function onRowClick(key) {
    const row = M.rows(snapshot, answered).find((candidate) => candidate.thread.key === key);
    if (!row) return;
    if (row.requests.length > 0 && !row.requests.some((r) => M.requestId(r) === focusedId)) {
      focusedId = M.requestId(row.requests[0]);
      if (open) targetFocusedRow();
      render();
      return;
    }
    if (row.requests.length > 0) return;
    bridge.sendAction({ type: "open-thread", environmentId: row.thread.environmentId, threadId: row.thread.threadId });
    closeIsland();
  }

  document.addEventListener("click", (event) => {
    const el = event.target.closest("[data-action]");
    const inside = event.target.closest("#body");
    if (!el) {
      if (!inside) { if (open) closeIsland(); return; }
      // A click on the voice layout keeps it open; only its buttons ever reach the keyboard.
      if (!open && voiceHold) { voicePinned = !voicePinned; render(); return; }
      if (!open) openIsland("click");
      if (event.target.closest("#composer")) focusDraft();
      return;
    }
    const d = el.dataset;
    if (d.action.startsWith("v-")) { voiceAction(d.action, d); return; }
    const answers = d.action === "approve" || d.action === "approve-plan" || d.action === "pick-option" || d.action === "submit-question" || d.action === "skip-question";
    if (answers && inputBlocked()) { event.stopPropagation(); return; }
    switch (d.action) {
      case "bots":
        if (!open || !snapshot.botPanel) return;
        flushDraft();
        botsOpen = true;
        render();
        return;
      case "threads":
        botsOpen = false;
        render();
        focusDraft();
        return;
      case "open-bot":
        if (!botsOpen) return;
        bridge.sendAction({type:"open-bot", key:d.key});
        closeIsland();
        return;
      case "reply-bot":
        replyKey = d.key;
        botFeedback = null;
        render();
        botText.focus();
        return;
      case "cancel-bot":
        botDrafts.delete(replyKey);
        replyKey = null;
        botFeedback = null;
        render();
        return;
      case "stop-bot": submitBot(d.key, d.run); return;
      case "send-bot": submitBot(replyKey, null); return;
      case "approve": respondApproval(d.request, d.decision); return;
      case "approve-plan": approvePlan(d.plan); return;
      case "row": onRowClick(d.key); return;
      case "open-thread":
        bridge.sendAction({ type: "open-thread", environmentId: d.env, threadId: d.thread });
        closeIsland();
        return;
      case "dismiss":
        bridge.sendAction({ type: "dismiss-done", key: d.key });
        afterPassiveAction();
        return;
      case "revise":
        target = { kind: "thread", environmentId: d.env, threadId: d.thread };
        if (!open) openIsland("click");
        syncDraft(draft.startsWith("/plan") ? draft : "/plan " + draft, true);
        draftEl.value = draft;
        focusDraft();
        render();
        return;
      case "pick-option": pickOption(d.value); return;
      case "submit-question": submitQuestion(); return;
      case "skip-question": {
        const input = currentQuestionInput();
        if (!input) return;
        answered.set(input.requestId, Date.now());
        bridge.sendAction({ type: "dismiss-user-input", environmentId: input.environmentId, threadId: input.threadId, requestId: input.requestId });
        afterPassiveAction();
        render();
        return;
      }
      case "cycle-target": flushDraft(); target = M.nextTarget(ensureTarget(), target); render(); return;
      case "remove-file": files = files.filter((_, i) => i !== Number(d.index)); render(); return;
      case "remove-url": urls = urls.filter((_, i) => i !== Number(d.index)); render(); return;
      case "mic": toggleDictation(); return;
      case "mic-settings": bridge.sendAction({ type: "voice-session-open-mic-settings" }); closeIsland(); return;
      case "send": submitCapture(); return;
      case "voice-mode":
        bridge.sendAction({ type: "assistant-open-voice-mode-modal" });
        closeIsland();
        return;
    }
  });

  function toggleDictation() {
    if (!snapshot) return;
    if (!snapshot.voice.available) { bridge.sendAction({ type: "open-voice-settings" }); closeIsland(); return; }
    if (!open) openIsland("click");
    syncDraft(draft, true);
    bridge.sendAction({ type: snapshot.voice.phase === "recording" ? "voice-stop" : "voice-start" });
  }

  draftEl.addEventListener("input", () => {
    syncDraft(draftEl.value);
    autosize();
    render();
  });
  draftEl.addEventListener("focus", () => paintComposer());
  draftEl.addEventListener("blur", () => paintComposer());

  document.addEventListener("input", (event) => {
    if (event.target.id !== "custom-answer") return;
    question.custom = event.target.value;
    const input = currentQuestionInput();
    const q = input ? input.questions[questionState(input).index] : null;
    const submit = stage.querySelector('.view:not(.content-out) [data-action="submit-question"]');
    if (submit && q) submit.disabled = !hasAnswer(question, q);
  });

  window.addEventListener("focus", () => { windowKey = true; render(); });
  window.addEventListener("blur", () => { windowKey = false; render(); });

  window.addEventListener("keydown", (event) => {
    // Only while a voice button made the panel key: M mutes, Return opens the chat, Esc ends.
    if (!open && voiceHold && !event.metaKey && !event.ctrlKey && !event.altKey && !event.repeat) {
      // Return on a focused button presses that button (Allow, Retry…), not Open in chat.
      const onButton = event.target instanceof Element && event.target.closest("button");
      const action = event.key === "Escape" ? "v-end" : event.key === "Enter" && !onButton ? "v-open-chat" : event.key.toLowerCase() === "m" ? "v-mute" : null;
      if (action) { event.preventDefault(); voiceAction(action, {}); }
      return;
    }
    if (!open) return;
    if (event.key === "Escape") { event.preventDefault(); closeIsland(); return; }
    if (dropActive) return;
    if (botsOpen || event.target.closest?.("[data-action=bots]")) {
      if (event.key === "Enter" && event.target === botText && !event.isComposing && event.keyCode !== 229) {
        const shortcut = snapshot.botPanel?.sendShortcut;
        const needsModifier = shortcut === "mod-enter" || (shortcut === "mod-enter-multiline" && botText.value.includes("\\n"));
        if (event.altKey || event.shiftKey || (needsModifier && !event.ctrlKey && !event.metaKey)) return;
        event.preventDefault();
        if (!event.repeat) submitBot(replyKey, null);
      }
      return;
    }
    if (event.key === "Tab" && event.shiftKey && snapshot.botPanel) {
      const showBots = wingRight.querySelector("[data-action=bots]");
      if (showBots) { event.preventDefault(); showBots.focus(); return; }
    }
    const inDraft = event.target === draftEl;
    const typing = inDraft || (event.target && event.target.tagName === "INPUT");
    if (event.metaKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) { event.preventDefault(); stepFocus(event.key === "ArrowDown" ? 1 : -1); return; }
    if (inDraft) {
      if (event.key === "Tab") { event.preventDefault(); flushDraft(); target = M.nextTarget(ensureTarget(), target); render(); return; }
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); if (!event.repeat) submitCapture(); }
      return;
    }
    if (event.key === "Tab") { event.preventDefault(); focusDraft(); return; }
    const entry = focusedRequest();
    if (entry && !event.metaKey && !event.ctrlKey && !event.altKey) {
      // Held keys and presses right after the request changed never answer the next one.
      if (event.repeat || inputBlocked()) return;
      const request = entry.request;
      if (request.kind === "approval" && request.canRespond) {
        const ordered = M.orderedApprovalOptions(request);
        const digit = Number.parseInt(event.key, 10);
        if (digit >= 1 && digit <= ordered.length) { event.preventDefault(); respondApproval(request.requestId, ordered[digit - 1].decision); return; }
        if (event.key === "Enter") {
          const accept = request.options.find((o) => o.decision === "accept");
          if (accept) { event.preventDefault(); respondApproval(request.requestId, accept.decision); }
          return;
        }
      }
      if (request.kind === "question") {
        if (event.key === "Enter") { event.preventDefault(); submitQuestion(); return; }
        if (!typing && event.key.length === 1) {
          const index = event.key.toUpperCase().charCodeAt(0) - 65;
          const q = request.questions[questionState(request).index];
          if (q && index >= 0 && index < q.options.length) { event.preventDefault(); pickOption(q.options[index].value); return; }
        }
      }
      if (request.kind === "plan" && event.key === "Enter") { event.preventDefault(); approvePlan(request.planId); return; }
    }
    // Any other printable key starts a draft.
    if (!typing && event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      syncDraft(draft + event.key);
      draftEl.value = draft;
      focusDraft();
      autosize();
      render();
    }
  });

  document.addEventListener("scroll", (event) => {
    if (event.target.classList && event.target.classList.contains("rows")) markOverflow(event.target);
  }, true);

  // ---- Hover, press, passthrough ----
  function shellContains(x, y) {
    if (!snapshot || !snapshot.settings.enabled) return false;
    if (mode === "hidden") {
      if (!metrics.hasNotch) return false;
      const half = metrics.notchWidth / 2;
      const cx = window.innerWidth / 2;
      return x >= cx - half && x <= cx + half && y >= 0 && y <= metrics.notchHeight;
    }
    const rect = body.getBoundingClientRect();
    const ear = mode === "open" || mode === "voice-open" ? 18 : mode === "voice" ? 12 : 10;
    return x >= rect.left - ear && x <= rect.right + ear && y >= rect.top && y <= rect.bottom;
  }

  function hasDraftWork() {
    return draft.trim().length > 0 || files.length > 0 || urls.length > 0;
  }

  function onEnter() {
    clearTimeout(leaveTimer);
    if (open) return;
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => { if (pointerInside && !open && !hover) { hover = true; render(); } }, M.HOVER_DWELL_MS);
    applyBloom();
  }

  function onLeave() {
    clearTimeout(hoverTimer);
    pressed = false;
    applyBloom();
    clearTimeout(leaveTimer);
    leaveTimer = setTimeout(() => {
      if (pointerInside || !hover || open) return;
      hover = false;
      if (!hasDraftWork()) focusedId = null;
      render();
    }, M.HOVER_LEAVE_MS);
  }

  window.addEventListener("pointermove", (event) => {
    if(snapshot?.voiceSession?.global){
      setPassthrough(!document.elementFromPoint(event.clientX,event.clientY)?.closest("#voice button[data-action]"));
      return;
    }
    const inside = open || dropActive || shellContains(event.clientX, event.clientY);
    setPassthrough(!inside);
    if (inside === pointerInside) return;
    pointerInside = inside;
    if (inside) onEnter(); else onLeave();
  });
  document.addEventListener("mouseleave", () => {
    if(snapshot?.voiceSession?.global){setPassthrough(true);return;}
    if (open || dropActive) return;
    pointerInside = false;
    setPassthrough(true);
    onLeave();
  });
  body.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || open || hover || event.target.closest("[data-action]")) return;
    pressed = true;
    applyBloom();
  });
  window.addEventListener("pointerup", () => { if (pressed) { pressed = false; applyBloom(); } });
  body.addEventListener("contextmenu", (event) => { event.preventDefault(); bridge.showContextMenu(); });
  window.addEventListener("blur", () => { if (open && !dropActive) closeIsland(); });

  // ---- Drop ----
  function looksLikeUrl(text) { return /^https?:[/][/][^ ]+$/i.test(text.trim()); }

  function zoneAt(x, y) {
    const el = document.elementFromPoint(x, y);
    const zone = el && el.closest ? el.closest(".zone") : null;
    return zone && !zone.classList.contains("is-disabled") ? zone.dataset.zone : null;
  }

  window.addEventListener("dragenter", (event) => { event.preventDefault(); if (!dropActive) { dropActive = true; render(); } });
  window.addEventListener("dragleave", (event) => {
    // Only a leave out of the window itself; leaves between child elements keep the zones up.
    const out = event.clientX <= 0 || event.clientY <= 0 || event.clientX >= window.innerWidth || event.clientY >= window.innerHeight;
    if (out && dropActive) { dropActive = false; dropZone = null; render(); }
  });
  window.addEventListener("dragover", (event) => {
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    const zone = zoneAt(event.clientX, event.clientY);
    if (zone !== dropZone) { dropZone = zone; render(); }
  });
  window.addEventListener("drop", (event) => {
    if(snapshot?.voiceSession?.global){event.preventDefault();return;}
    event.preventDefault();
    const zone = zoneAt(event.clientX, event.clientY);
    const data = event.dataTransfer;
    if (!zone || !data) { dropActive = false; dropZone = null; render(); return; }
    const targets = M.captureTargets(snapshot);
    target = zone === "thread" ? targets.find((t) => t.kind === "thread") || target : { kind: zone };
    const pathsAllowed = M.capturePathsAllowed(snapshot, target);
    let refused = false;
    for (const file of data.files) {
      const path = bridge.getPathForFile(file);
      if (!path || M.hasControlCharacters(path)) continue;
      if (!pathsAllowed) { refused = true; continue; }
      files.push({ name: M.stripControlCharacters(file.name || path.split("/").pop() || "") || "file", path });
    }
    if (data.files.length === 0) {
      const list = M.acceptedDropLinks(data.getData("text/uri-list") || "");
      const plain = data.getData("text/plain") || "";
      for (const link of list.length ? list : looksLikeUrl(plain) ? [plain.trim()] : []) {
        if (/^file:/i.test(link) && !pathsAllowed) { refused = true; continue; }
        if (!urls.includes(link)) urls.push(link);
      }
      if (!list.length && plain && !looksLikeUrl(plain)) syncDraft((draft ? draft + "\\n" : "") + plain);
    }
    notice = refused ? REMOTE_PATHS_NOTICE : "";
    dropActive = false;
    dropZone = null;
    open = true;
    botsOpen = false;
    hover = false;
    bridge.focusWindow();
    render();
    focusDraft();
  });

  // ---- Bridge ----
  bridge.onDisplayMetrics((next) => {
    metrics = {
      hasNotch: Boolean(next.hasNotch),
      notchWidth: Number(next.notchWidth) || 200,
      notchHeight: Number(next.notchHeight) || 32,
      windowWidth: Number(next.windowWidth) || 520,
    };
    lastGeometryKey = "";
    render();
  });

  bridge.onSnapshot((next) => {
    const wasGlobal=!!snapshot?.voiceSession?.global;
    snapshot = next;
    if(wasGlobal!==!!next.voiceSession?.global){lastPassthrough=null;setPassthrough(true);dropActive=false;hover=false;pointerInside=false;}
    if(next.voiceSession?.global){render();return;}
    if (!next.settings.enabled) {
      botDrafts.clear();
      replyKey = null;
      botFeedback = null;
    }
    if (botPending && next.botResult?.requestId === botPending.requestId) {
      const { key, runId } = botPending;
      const labels = next.botPanel?.labels;
      if (next.botResult.ok && !runId) {
        botDrafts.delete(key);
        if (replyKey === key) replyKey = null;
      }
      botFeedback = next.botResult.ok ? (runId ? labels?.stopped : labels?.sent) : labels?.failed;
      botPending = null;
    }
    // Adopt the host's draft only when dictation wrote it; keystrokes stay the island's own.
    if (next.voice.draftRevision !== draftRevision) {
      draftRevision = next.voice.draftRevision;
      clearTimeout(draftTimer);
      draftTimer = 0;
      draft = next.voice.draftText;
      lastSyncedDraft = draft;
      if (draftEl.value !== draft) { draftEl.value = draft; autosize(); }
    }
    const canAnnounce = !open && !hover && !next.voiceSession && next.settings.showNotifications && !next.mainWindowFocused;
    hud = M.stepHud(hud, next, Date.now(), canAnnounce);
    render();
  });

  bridge.onCommand((command) => {
    if(snapshot?.voiceSession?.global)return;
    if (command.type === "close-panel") { closeIsland(); return; }
    if (command.type === "open") {
      if (open && command.reason === "shortcut") { closeIsland(); return; }
      openIsland(command.reason);
      return;
    }
    if (command.type === "dictation-hold") {
      if (!open || botsOpen) return;
      dictationHeld = command.phase === "start";
      if (command.phase === "start") { focusDraft(); syncDraft(draft, true); bridge.sendAction({ type: "voice-start" }); }
      else bridge.sendAction({ type: command.phase === "end" ? "voice-stop" : "voice-cancel" });
      render();
      return;
    }
    if (command.type === "drag") {
      lastPassthrough = null;
      if (command.phase === "near") { if (!dropActive) { dropActive = true; render(); } return; }
      if (dropActive) { dropActive = false; dropZone = null; render(); }
    }
  });

  render();
})();
</script>
</body>
</html>`;
}
