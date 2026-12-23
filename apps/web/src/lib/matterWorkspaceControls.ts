import { observeResize } from "./observeResize";

// The panel buttons float over whichever header is under them, and they remount between the chat
// header and the workspace root, so each cluster announces itself instead of being looked up once.
const clusters = new Set<HTMLElement>();
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

/** Ref for a floating cluster of panel buttons, whatever it holds. */
export function trackWorkspaceControls(cluster: HTMLElement | null) {
  if (!cluster) return;
  clusters.add(cluster);
  const stop = observeResize(cluster, notify);
  notify();
  return () => {
    stop();
    clusters.delete(cluster);
  };
}

/** Runs when a cluster mounts or changes size, before the change paints. */
export function onWorkspaceControlsChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The visible cluster on the same page as `element`; other pages and windows can hold their own. */
export function workspaceControlsNear(element: Element | null): DOMRect | undefined {
  const visible = [...clusters]
    .map((cluster) => ({ cluster, box: cluster.getBoundingClientRect() }))
    .filter(({ box }) => box.width > 0);
  for (let scope = element; scope && visible.length > 0; scope = scope.parentElement) {
    const found = visible.find(({ cluster }) => scope.contains(cluster));
    if (found) return found.box;
  }
  return undefined;
}
