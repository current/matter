import { useEffect, useEffectEvent, useState } from "react";

/** One read from a bot's machine, again whenever `key` changes; `reload` reads it once more. */
export function useBotRequest<T>(load: () => Promise<T>, enabled: boolean, key: string) {
  const [result, setResult] = useState<{
    readonly key: string;
    readonly value: T | null;
    readonly error: unknown;
  }>({ key: "", value: null, error: null });
  const [generation, setGeneration] = useState(0);
  const read = useEffectEvent(load);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the bot's data over HTTP from its machine
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    read().then(
      (value) => live && setResult({ key, value, error: null }),
      (error: unknown) => live && setResult({ key, value: null, error }),
    );
    return () => {
      live = false;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- a new generation is a reload
  }, [enabled, key, generation]);
  const current = result.key === key ? result : { value: null, error: null };
  return {
    value: current.value,
    error: current.error,
    reload: () => setGeneration((value) => value + 1),
  };
}
