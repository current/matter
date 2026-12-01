// The rain above a frame an agent works on, for as long as its activity is live. It steps a 2D
// canvas at ~30 fps only while the frame is on screen and the window visible; reduced motion
// (the system's or "Reduce agent animations") draws one still strip.

import { useEffect, useRef, type CSSProperties } from "react";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { useCanvasAgentMotionReduced } from "./canvasAgentMotion";
import { createRain, rainIntensity, RAIN_ROWS, stepRain, type RainColumn } from "./canvasAgentRain";

const DOT = 2;
const PITCH = 4;
const MAX_COLUMNS = 32;
const STEP_MS = 33;
/** How often (in steps) the dot colour is read again, so a theme switch reaches a running strip. */
const COLOR_REFRESH_STEPS = 30;

export function CanvasAgentLiveRain({
  visible,
  className,
  style,
}: {
  visible: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const still = useCanvasAgentMotionReduced();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives a 2D canvas on a timer while the strip is on screen; React renders nothing per step
  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext("2d");
    if (!element || !context) return;
    let columns: RainColumn[] = [];
    let width = 0;
    let color = "";
    let steps = 0;
    let clock = 0;
    let last = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let onScreen = true;

    const draw = () => {
      const ratio = element.width / Math.max(width, 1);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, PITCH * RAIN_ROWS);
      context.fillStyle = color;
      columns.forEach((column, index) => {
        const x = width - index * PITCH - DOT / 2;
        for (let row = 0; row < RAIN_ROWS; row++) {
          context.globalAlpha = rainIntensity(column.head, row);
          context.beginPath();
          context.arc(x, row * PITCH + DOT / 2, DOT / 2, 0, Math.PI * 2);
          context.fill();
        }
      });
      context.globalAlpha = 1;
    };
    const measure = () => {
      width = element.clientWidth;
      const ratio = window.devicePixelRatio || 1;
      element.width = Math.round(width * ratio);
      element.height = Math.round(PITCH * RAIN_ROWS * ratio);
      color = getComputedStyle(element).color;
      const count = Math.min(MAX_COLUMNS, Math.floor((width + PITCH - DOT) / PITCH));
      if (count !== columns.length) columns = createRain(count);
      draw();
    };
    const running = () => !still && onScreen && document.visibilityState === "visible";
    const tick = () => {
      timer = null;
      const now = performance.now();
      clock += now - last;
      columns = stepRain(columns, now - last, clock);
      last = now;
      steps += 1;
      if (steps % COLOR_REFRESH_STEPS === 0) color = getComputedStyle(element).color;
      draw();
      schedule();
    };
    const schedule = () => {
      if (timer !== null || !running()) return;
      last = performance.now();
      timer = setTimeout(tick, STEP_MS);
    };
    const pause = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    };
    const update = () => (running() ? schedule() : pause());

    measure();
    const stopResize = observeResize(element, measure);
    const intersection = new IntersectionObserver(
      ([entry]) => {
        onScreen = entry?.isIntersecting ?? true;
        update();
      },
      { root: element.closest("[data-canvas-viewport]") },
    );
    intersection.observe(element);
    document.addEventListener("visibilitychange", update);
    schedule();
    return () => {
      pause();
      stopResize();
      intersection.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, [still]);
  return (
    <canvas
      ref={canvas}
      aria-hidden
      data-canvas-agent-rain="live"
      data-still={still ? "" : undefined}
      className={cn(
        "block h-2 min-w-0 text-(--canvas-agent) transition-opacity duration-400 ease-out motion-reduce:transition-none",
        className,
      )}
      style={{ ...style, opacity: visible ? 1 : 0 }}
    />
  );
}
