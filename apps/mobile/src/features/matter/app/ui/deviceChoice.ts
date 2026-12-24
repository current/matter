import { useSyncExternalStore } from "react";

import { writeFileAtomically } from "../../../../lib/atomic-file";

export interface DeviceChoice<T> {
  readonly loaded: boolean;
  readonly value: T;
}

/**
 * One choice this device keeps in a small file of its own. The file is read at the first use,
 * before anything draws with it: read later, a stored choice repaints what already shows.
 */
export function createDeviceChoice<T>(options: {
  readonly fileName: string;
  /** Reads the file's text; null when there is none. A throw keeps the default. */
  readonly parse: (text: string | null) => T;
  readonly serialize: (value: T) => string;
  readonly fallback: T;
}) {
  let snapshot: DeviceChoice<T> | null = null;
  let writing: Promise<void> = Promise.resolve();
  const listeners = new Set<() => void>();
  const file = () => {
    // Loaded at the first read, so the rules beside a choice run in tests without the native module.
    const { File, Paths } = require("expo-file-system") as typeof import("expo-file-system");
    return new File(Paths.document, options.fileName);
  };

  const read = (): T => {
    try {
      const stored = file();
      return options.parse(stored.exists ? stored.textSync() : null);
    } catch {
      return options.fallback;
    }
  };
  const get = () => (snapshot ??= { loaded: true, value: read() });
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };

  return {
    get,
    set(value: T) {
      if (get().value === value) return;
      snapshot = { loaded: true, value };
      for (const listener of listeners) listener();
      const text = options.serialize(value);
      // One write at a time, so quick switches land in order.
      writing = writing.then(() => writeFileAtomically(file(), text)).catch(() => undefined);
    },
    // Not `use`: the React Compiler knows a hook only by a name like useX, and caches any other call.
    useChoice: () => useSyncExternalStore(subscribe, get, get),
  };
}
