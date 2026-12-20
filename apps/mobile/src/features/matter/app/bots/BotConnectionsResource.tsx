import { useEffect, useRef, useState } from "react";

import { useStableCallback } from "../../../../lib/useStableCallback";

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
    const request = write ?? read;
    try {
      const next = await request();
      setValue(next);
      setFailure(null);
      return active.current
        ? ({ ok: true, value: next } as const)
        : ({ ok: false, error: null } as const);
    } catch (error) {
      setValue(null);
      setFailure({ error, writing: write !== undefined });
      return { ok: false, error } as const;
    } finally {
      pending.current = false;
      setOperation(null);
    }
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
    refresh: () => run(),
  };
}
