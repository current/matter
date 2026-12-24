import { useEffect, useRef, useState } from "react";

import { useStableCallback } from "../../../../lib/useStableCallback";

async function settleRequest<T>(
  request: () => Promise<T>,
): Promise<
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: unknown }
> {
  try {
    return { ok: true, value: await request() };
  } catch (error) {
    return { ok: false, error };
  }
}

// One writer per list. Only the host's answer changes the displayed permissions.
// After an uncertain write, Retry reads the host instead of repeating the change.
export function useConnectionResource<T>(read: () => Promise<T>, enabled = true) {
  const [value, setValue] = useState<T | null>(null);
  const [operation, setOperation] = useState<"read" | "write" | null>(null);
  const [failure, setFailure] = useState<{ error: unknown; writing: boolean } | null>(null);
  const active = useRef(false);
  const pending = useRef(false);
  const run = useStableCallback(async (write?: () => Promise<T>, expected?: T | null) => {
    if (!enabled || !active.current || pending.current || (write && (!value || value !== expected)))
      return { ok: false, error: null } as const;
    pending.current = true;
    setOperation(write ? "write" : "read");
    const result = await settleRequest(write ?? read);
    if (result.ok) {
      setValue(result.value);
      setFailure(null);
      pending.current = false;
      setOperation(null);
      return active.current
        ? ({ ok: true, value: result.value } as const)
        : ({ ok: false, error: null } as const);
    }
    setValue(null);
    setFailure({ error: result.error, writing: write !== undefined });
    pending.current = false;
    setOperation(null);
    return result;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetch the saved grants once for this host, bot and session
  useEffect(() => {
    active.current = true;
    void run();
    return () => {
      active.current = false;
    };
  }, [run]);
  return {
    value,
    busy: operation !== null,
    refreshing: operation === "read" && value !== null,
    failure,
    save: (write: () => Promise<T>) => run(write, value),
    reload: () => void run(),
    /** Reads again with nothing to show for it: a failure keeps what is there. */
    recheck: async () => {
      if (!enabled || pending.current) return;
      const result = await settleRequest(read);
      if (result.ok && active.current && !pending.current) setValue(result.value);
    },
    refresh: () => run(),
  };
}
