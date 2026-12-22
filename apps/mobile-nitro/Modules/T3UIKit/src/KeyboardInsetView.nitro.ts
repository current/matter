import { Android, iOS } from "nitro-core";
import type { View } from "nitro-ui-renderer/hybrids";

export * from "#nitro/KeyboardInsetView";

export interface ChatMetrics {
  readonly event: string;
  readonly viewport: number;
  readonly top: number;
  readonly end: number;
  readonly endKnown: boolean;
  readonly selected: boolean;
  readonly lineDelta: number;
  readonly userTop: number;
  readonly userHeight: number;
  readonly answerTop: number;
  readonly cardTop: number;
  readonly cardHeight: number;
  readonly visibleIndex: number;
  readonly visibleTop: number;
  readonly anchorTop: number;
  readonly reducedMotion: boolean;
}

export interface ChatPosition {
  readonly top: number;
  readonly room: number;
  readonly label: string;
  readonly animating: boolean;
  readonly following: boolean;
  readonly seekIndex: number;
}

/**
 * Keeps a screen clear of the keyboard in UIKit's layout pass on `keyboardLayoutGuide`, so it moves
 * with the keyboard's curve and interactive dismissal: the last child rides the keyboard, and the first
 * scroll view inside gains the overlap plus that child's height as inset. Lay out for no keyboard.
 */
@iOS({ language: "swift", implementation: { className: "HybridKeyboardInsetView" } })
@Android({ language: "kotlin", implementation: { className: "HybridKeyboardInsetView" } })
export declare class KeyboardInsetView extends View {
  public constructor();
  setChatController(controller: ((metrics: ChatMetrics) => ChatPosition) | undefined): void;
  measureChat(count: number, user: number, answer: number, card: number, anchor: number): void;
  /**
   * Raises the other children by this fraction of what the last child and the keyboard cover, so
   * content placed part-way down the full height keeps that place in the space left. 0 leaves them.
   */
  contentRise: number;
}
