import { type RefObject, useLayoutEffect } from "react";

/** Grows a controlled textarea with its text in browsers without CSS `field-sizing: content`. */
export function useTextareaAutosize(ref: RefObject<HTMLTextAreaElement | null>) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the laid-out text, which only the DOM knows
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || CSS.supports("field-sizing", "content")) return;
    node.style.height = "auto";
    node.style.height = `${node.scrollHeight}px`;
  });
}
