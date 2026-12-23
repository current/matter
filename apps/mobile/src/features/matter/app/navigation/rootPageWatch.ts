export const ROOT_PAGE_FIRST_CHECK_MS = 2_000;
export const ROOT_PAGE_RECHECK_MS = 1_000;
/** A stack that stays empty through this many replacements has another cause. */
const MAX_REMOUNTS = 3;

/**
 * A safety net: UIKit can drop a page put on the root stack while the device folds or turns, and
 * nothing tries it again, so the app would stay blank until it is relaunched. After each change
 * this looks for the page, and one missing twice in a row gets a new native stack.
 */
export function createRootPageWatch(isMissing: () => Promise<boolean>, remount: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let misses = 0;
  let remounts = 0;
  let stopped = false;
  // A check already waiting stays, so steady changes can't put it off.
  const checkIn = (ms: number) => {
    if (!stopped) timer ??= setTimeout(() => void check(), ms);
  };
  const check = async () => {
    timer = undefined;
    const missing = await isMissing().catch(() => false);
    if (stopped) return;
    if (!missing) {
      misses = 0;
      remounts = 0;
      return;
    }
    misses += 1;
    if (misses === 2) {
      misses = 0;
      if (remounts === MAX_REMOUNTS) return;
      remounts += 1;
      remount();
    }
    checkIn(ROOT_PAGE_RECHECK_MS);
  };
  return {
    changed: () => checkIn(ROOT_PAGE_FIRST_CHECK_MS),
    stop: () => {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
