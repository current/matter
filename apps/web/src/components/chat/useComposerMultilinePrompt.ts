import { useRef, useState } from "react";
import { observeResize } from "../../lib/observeResize";

function measureComposerMultilinePrompt(body: HTMLElement): boolean | null {
  const editor = body.querySelector<HTMLElement>('[data-testid="composer-editor"]');
  if (!editor || editor.clientWidth === 0) return null;

  const bodyStyle = getComputedStyle(body);
  const expandedWidth =
    body.clientWidth -
    Number.parseFloat(bodyStyle.paddingLeft) -
    Number.parseFloat(bodyStyle.paddingRight);
  const lineHeight = Number.parseFloat(getComputedStyle(editor).lineHeight);
  const range = document.createRange();
  const surface = body.parentElement;
  const expandedBot = surface?.hasAttribute("data-bot-expanded");
  // Selecting the paragraph itself includes its full block width, even when empty.
  const paragraph = expandedBot && editor.childElementCount === 1 ? editor.firstElementChild : null;
  range.selectNodeContents(paragraph?.tagName === "P" ? paragraph : editor);
  const bounds = range.getBoundingClientRect();

  // Measure against expanded width to prevent inline actions oscillating collapse.
  // A bot draft must fit between the two button groups before it can return inline.
  let inlineWidth = expandedWidth;
  if (surface && expandedBot) {
    const left = surface.querySelector<HTMLElement>("[data-chat-composer-footer] > :first-child");
    const right = surface.querySelector<HTMLElement>('[data-chat-composer-actions="right"]');
    inlineWidth = surface.clientWidth - (left?.offsetWidth ?? 0) - (right?.offsetWidth ?? 0) - 18;
  }
  return bounds.height > lineHeight + 1 || bounds.width > inlineWidth + 1;
}

/** Whether the prompt wraps, and the ref callback that measures it on the composer body. */
export function useComposerMultilinePrompt(): readonly [
  boolean,
  (body: HTMLElement | null) => (() => void) | undefined,
] {
  const [isMultiline, setIsMultiline] = useState(false);
  const measuredMultiline = useRef(false);
  const observeBody = (body: HTMLElement | null) => {
    if (!body) return;
    // Measuring reads layout, so one measurement per frame runs after all of the frame's DOM
    // writes instead of forcing a layout after each mutation.
    let frame: number | null = null;
    const measure = () => {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        const next = measureComposerMultilinePrompt(body);
        if (next === null || next === measuredMultiline.current) return;
        measuredMultiline.current = next;
        setIsMultiline(next);
      });
    };
    measure();
    const editor = body.querySelector<HTMLElement>('[data-testid="composer-editor"]');
    const stopObserving = observeResize(editor ? [body, editor] : body, measure);
    const mutationObserver = new MutationObserver(measure);
    mutationObserver.observe(body, { childList: true, characterData: true, subtree: true });
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      stopObserving();
      mutationObserver.disconnect();
    };
  };
  return [isMultiline, observeBody] as const;
}
