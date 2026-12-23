// The painted glint (shimmer.css, status-text.css) redraws its words on every display frame. In
// Chromium two copies of the words stand in for them: one that is still, and one in the glint's
// ink behind a moving window with the band's shape, which moves back by as much, so nothing is
// painted while it runs. Other browsers keep the painted glint: they may not move the two in step.
const LIFTS = typeof navigator !== "undefined" && navigator.userAgent.includes("Chrome/");
// A status phrase's glint, painted and lifted (status-text.css, bot-chat.css).
const BANDS = /^(mst-band|mst-glint-(band|words)|mbc-shimmer|mbc-glint-(band|words))$/;

// Marks a clock inside a label, which stays solid (chat-worklog.css).
const CLOCK = "data-matter-shimmer-static";

function layer(className?: string) {
  const element = document.createElement("span");
  if (className) element.className = className;
  return element;
}

/**
 * The copies, for the end of a positioned element that holds the words; null where the glint is
 * painted. `show` takes the words' own nodes, or their text.
 */
export function createMatterGlint() {
  if (!LIFTS) return null;
  const element = layer("matter-glint");
  const band = layer("matter-glint-band");
  const copies = [layer("matter-glint-words"), layer("matter-glint-words")] as const;
  element.setAttribute("aria-hidden", "true");
  band.append(copies[1]);
  element.append(copies[0], band);
  return {
    element,
    show(parts: ReadonlyArray<string | ChildNode>) {
      for (const words of copies) {
        while (words.childElementCount > parts.length) words.lastElementChild?.remove();
        for (const [index, part] of parts.entries()) {
          const copy = words.children.item(index) ?? words.appendChild(layer());
          const look = part instanceof Element ? part.className : "";
          const text = (typeof part === "string" ? part : part.textContent) ?? "";
          if (copy.className !== look) copy.className = look;
          copy.toggleAttribute(CLOCK, part instanceof Element);
          // Generated content, so the words themselves are all that search, copy and tests read.
          if (copy.getAttribute("data-text") !== text) copy.setAttribute("data-text", text);
        }
      }
    },
  };
}

const bandAnimations = (scope: Element) =>
  scope
    .getAnimations({ subtree: true })
    .filter(
      (animation) => animation instanceof CSSAnimation && BANDS.test(animation.animationName),
    );

/** When the glint inside `scope` started, painted or lifted. */
export const matterGlintStart = (scope: Element) => bandAnimations(scope)[0]?.startTime ?? null;

/** Lets the glint inside `scope` carry on from one that started then. */
export function carryMatterGlint(scope: Element, startTime: CSSNumberish | null) {
  if (startTime === null) return;
  for (const animation of bandAnimations(scope)) animation.startTime = startTime;
}

const lifted = new WeakSet<HTMLElement>();

/**
 * Lifts the glint of a `data-matter-shimmer` element for as long as it exists. React owns its
 * words and may replace every child to write them, so the copy follows them.
 */
export function liftMatterShimmer(host: HTMLElement) {
  if (lifted.has(host) || getComputedStyle(host).display === "inline") return;
  const glint = createMatterGlint();
  if (glint === null) return;
  lifted.add(host);
  const sync = () => {
    const parts = [...host.childNodes].filter((node) => node !== glint.element);
    const copies = parts.every(
      (node) =>
        node instanceof Text ||
        (node instanceof Element && node.hasAttribute(CLOCK) && node.childElementCount === 0),
    );
    host.toggleAttribute("data-matter-glint", copies);
    if (copies) {
      glint.show(parts);
      if (host.lastChild !== glint.element) host.append(glint.element);
    } else glint.element.remove();
    observer.takeRecords();
  };
  const observer = new MutationObserver(sync);
  observer.observe(host, { characterData: true, childList: true, subtree: true });
  sync();
}
