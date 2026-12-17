import { useGT } from "gt-react";
import { useLayoutEffect, useRef, useState } from "react";

import { useMediaQuery } from "../../hooks/useMediaQuery";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { Kbd } from "../ui/kbd";
import { isPredictionClamped } from "./promptPrediction.matter";

/**
 * Matter: the predicted next message as composer ghost text, clamped to three lines. The accept
 * chip follows the last word; once the text is clamped it floats to the end of the third line,
 * after the ellipsis, so it never drops out of view or grows the composer.
 */
export function PromptPredictionGhost(props: {
  readonly text: string;
  readonly onAccept: () => void;
  readonly onFocusEditor?: () => void;
}) {
  // A new prediction remounts, so the clamp is measured afresh for its text.
  return (
    <PredictionGhostText
      key={props.text}
      text={props.text}
      onAccept={props.onAccept}
      onFocusEditor={props.onFocusEditor}
    />
  );
}

function PredictionGhostText(props: {
  readonly text: string;
  readonly onAccept: () => void;
  readonly onFocusEditor?: (() => void) | undefined;
}) {
  const gt = useGT();
  const hasFinePointer = useMediaQuery("(any-pointer: fine)");
  const isCoarsePointer = useMediaQuery({ pointer: "coarse" });
  const mousePressRef = useRef(false);
  const textRef = useRef<HTMLSpanElement>(null);
  const [clamped, setClamped] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the rendered line count, which only layout knows.
  useLayoutEffect(() => {
    const node = textRef.current;
    if (node === null) return;
    const measure = () => setClamped(isPredictionClamped(node));
    measure();
    return observeResize(node, measure);
  }, []);

  const chip = (
    // The placeholder ignores pointer events so clicks reach the editor; only this chip opts back in.
    <button
      type="button"
      tabIndex={-1}
      aria-label={gt`Use suggested prompt`}
      data-matter-prediction-chip=""
      className={cn(
        "pointer-events-auto relative inline-flex cursor-pointer rounded align-[1px] [&:hover_kbd]:text-foreground",
        // A larger invisible hit area for touch, without moving the chip.
        "before:absolute before:-inset-1.5 before:content-['']",
        clamped ? "float-right clear-both ml-1.5" : "ml-2",
      )}
      onPointerDown={(event) => {
        event.preventDefault();
        // A mouse click here is usually aimed at the editor; inserting an agent-facing reply stays a deliberate Tab or tap.
        mousePressRef.current = !isCoarsePointer && event.pointerType === "mouse";
        if (mousePressRef.current) {
          props.onFocusEditor?.();
        }
      }}
      onClick={(event) => {
        const focusOnly = mousePressRef.current;
        mousePressRef.current = false;
        if (focusOnly && event.detail > 0) return;
        props.onAccept();
      }}
    >
      <Kbd variant="outline">
        {hasFinePointer
          ? "⇥ Tab"
          : gt({ context: "button, fills the suggested message into the composer" })`Use`}
      </Kbd>
    </button>
  );

  return (
    <span className="flex min-w-0">
      <span
        ref={textRef}
        data-matter-prediction-ghost=""
        className="line-clamp-3 min-w-0 [overflow-wrap:anywhere]"
      >
        {clamped ? <span aria-hidden className="float-right h-[calc(100%-1lh)]" /> : null}
        {clamped ? chip : null}
        {props.text}
        {clamped ? null : chip}
      </span>
    </span>
  );
}
