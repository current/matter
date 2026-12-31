// oxlint-disable effecttsgo/global-timers -- a plain promise that settings and setup await outside an Effect runtime

/** Setup can't be closed while it works, so no step of it may wait forever. */
const CONNECT_STEP_TIMEOUT_MS = 15_000;

/** The promise's own answer, or `late`'s when it takes longer than a step may. */
export function withinConnectStep<T>(work: Promise<T>, late: () => T): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      try {
        resolve(late());
      } catch (error) {
        reject(error);
      }
    }, CONNECT_STEP_TIMEOUT_MS);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}
