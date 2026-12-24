/** Machines that fail together answer within moments of each other. */
const GATHER_MS = 250;

/**
 * One alert for failures that come one machine at a time. Those that land together share it, and
 * any that land while it is up wait for it to close and then share the next, so none ever stack.
 */
export function createFailureAlert() {
  const lines = new Set<string>();
  let busy = false;
  const gather = (show: (message: string, closed: () => void) => void) => {
    if (busy || lines.size === 0) return;
    busy = true;
    setTimeout(() => {
      const message = [...lines].join("\n\n");
      lines.clear();
      show(message, () => {
        busy = false;
        gather(show);
      });
    }, GATHER_MS);
  };
  return (line: string, show: (message: string, closed: () => void) => void) => {
    lines.add(line);
    gather(show);
  };
}
