import type { MatterBotAvatarState as State } from "./motion.ts";
import type { MatterBotAvatarShapeKey } from "./shapes.ts";
export type Expression =
  | "neutral"
  | "happy"
  | "surprised"
  | "sad"
  | "sleepy"
  | "squinted"
  | "calm"
  | "inspecting"
  | "confused";
export type Poke = "bounce" | "nod" | "spin";
export type Gaze = [number, number];
export interface SvgNode {
  tag: string;
  attrs: Record<string, string | number>;
  children: SvgNode[];
}
export function shapeToBody(shape: MatterBotAvatarShapeKey): string;
export function makeAppearance(ink: string, eye?: string): { inkPaint: string };
export function pointerToGaze(
  rect: { left: number; top: number; width: number; height: number },
  point: { x: number; y: number },
): Gaze;
interface Options {
  id: string;
  body: string;
  appearance: ReturnType<typeof makeAppearance>;
  size: number;
  state: State;
  isPlaying: boolean;
  isStatic: boolean;
  isVisible: boolean;
  isEmphasized: boolean;
  gazeStyle: "smooth" | "spring";
  maxFrameRate: number;
  seed: string;
}
interface Gestures {
  poke(kind: Poke, options?: { turns: number }): void;
  blink(): void;
  setExpression(name: Expression | null): void;
}
export interface BotMark extends Gestures {
  attach(nodes: { host: unknown; canvas: unknown }): () => void;
  update(options: Partial<Options>): void;
  setState(state: State): void;
  setPlaying(playing: boolean): void;
  setVisible(visible: boolean): void;
  gaze(point: Gaze | null): void;
  frame(): unknown;
  onPaint(listener: () => void): () => void;
  /** Draws the leader's frames, as it paints them, instead of this mark's own. */
  follow(leader: BotMark | null): void;
}
export function createBotMark(options: Options): BotMark;
interface Sim extends Gestures {
  frame(): unknown;
  advance(seconds: number): void;
  setBody(body: string): void;
}
export function createBotSim(options: { body: string }): Sim;
export function createStatePlayer(
  sim: Sim,
  state: State,
  options: { seed: number; isCompact: boolean },
): { state: State; clip: string; advance(seconds: number): void; setState(state: State): void };
export function renderFrame(
  frame: unknown,
  appearance: ReturnType<typeof makeAppearance>,
  size: number,
  id: string,
): SvgNode;
