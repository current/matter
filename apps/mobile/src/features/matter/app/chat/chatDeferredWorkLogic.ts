export function deferredWorkAnchorsKey(
  deferredWorkItemIds: ReadonlyArray<string> | undefined,
): string {
  if (deferredWorkItemIds === undefined || deferredWorkItemIds.length === 0) return "";
  return deferredWorkItemIds.filter((id) => id.length > 0).join("\n");
}

export function isDeferredWorkLoadOk(
  result:
    | { readonly _tag: "Failure" }
    | { readonly _tag: "Success"; readonly value: { readonly _tag: string } },
): boolean {
  return result._tag === "Success" && result.value._tag !== "error";
}

export interface DeferredWorkAnchorDeduper {
  readonly load: (key: string, run: () => Promise<boolean>) => Promise<boolean>;
}

/**
 * Coalesces concurrent loads of the same deferred work anchor across rapid toggles or remounts
 * while clearing on settle so an explicit retry after failure starts a fresh request.
 */
export function createDeferredWorkAnchorDeduper(): DeferredWorkAnchorDeduper {
  const inFlight = new Map<string, Promise<boolean>>();
  return {
    load: (key, run) => {
      const existing = inFlight.get(key);
      if (existing !== undefined) return existing;
      let raw: Promise<boolean>;
      try {
        raw = run().catch(() => false);
      } catch {
        raw = Promise.resolve(false);
      }
      const tracked = raw.finally(() => {
        if (inFlight.get(key) === tracked) inFlight.delete(key);
      });
      inFlight.set(key, tracked);
      return tracked;
    },
  };
}
