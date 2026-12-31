import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import type * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

export interface DriverRemapOptions {
  /** The driver the wrapped adapter believes it is. */
  readonly inner: ProviderDriverKind;
  /** The driver everything outside it sees. */
  readonly outer: ProviderDriverKind;
  readonly capabilities: unknown;
}

type Direction = "in" | "out";

const isPlain = (value: object): boolean => {
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

/** Rewrites `driver` fields through plain data, keeping the identity of whatever did not change. */
export const makeDriverRemap = (options: DriverRemapOptions) => {
  /** Rewritten turn items, so a delivery receipt can name the adapter's own object. */
  const originals = new WeakMap<object, object>();

  const data = (value: unknown, direction: Direction): unknown => {
    if (typeof value !== "object" || value === null) return value;
    if (direction === "in") {
      const original = originals.get(value);
      if (original !== undefined) return original;
    }
    if (Array.isArray(value)) {
      let changed = false;
      const next = value.map((entry) => {
        const mapped = data(entry, direction);
        changed ||= mapped !== entry;
        return mapped;
      });
      return changed ? next : value;
    }
    if (!isPlain(value)) return value;
    const [from, to] =
      direction === "in" ? [options.outer, options.inner] : [options.inner, options.outer];
    let next: Record<string, unknown> | undefined;
    for (const [key, entry] of Object.entries(value)) {
      const mapped =
        key === "driver" && entry === from
          ? to
          : direction === "out" &&
              key === "capabilities" &&
              typeof entry === "object" &&
              entry !== null &&
              "sessions" in entry &&
              "turns" in entry
            ? options.capabilities
            : data(entry, direction);
      if (mapped !== entry) (next ??= { ...value })[key] = mapped;
    }
    if (next === undefined) return value;
    if (direction === "out") originals.set(next, value);
    return next;
  };

  const out = (value: unknown): unknown => {
    // The wrapper keeps each member's own type; only the data inside it is rewritten.
    // oxlint-disable-next-line effecttsgo/unsafe-effect-type-assertion, effecttsgo/any-unknown-in-error-context -- errors and requirements pass through
    if (Effect.isEffect(value)) return Effect.map(value as Effect.Effect<unknown>, out);
    // oxlint-disable-next-line effecttsgo/unsafe-effect-type-assertion -- errors and requirements pass through
    if (Stream.isStream(value)) return Stream.map(value as Stream.Stream<unknown>, out);
    if (typeof value === "function") {
      return (...args: ReadonlyArray<unknown>) =>
        out(
          (value as (...input: ReadonlyArray<unknown>) => unknown)(
            ...args.map((arg) => (typeof arg === "function" ? incoming(arg) : data(arg, "in"))),
          ),
        );
    }
    return data(value, "out");
  };

  /** A callback the caller passed in: it reads the outer driver's data. */
  const incoming =
    (callback: unknown) =>
    (...args: ReadonlyArray<unknown>) =>
      (callback as (...input: ReadonlyArray<unknown>) => unknown)(
        ...args.map((arg) => data(arg, "out")),
      );

  const members = <A extends object>(target: A): A => {
    const next: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(target)) next[key] = out(value);
    return next as A;
  };

  const session = (
    runtime: ProviderAdapter.ProviderAdapterSessionRuntime,
  ): ProviderAdapter.ProviderAdapterSessionRuntime => {
    // The session's background work runs in the cloud and outlives the reader here.
    const { backgroundTasksEndWithProcess: _endsWithProcess, ...rest } = runtime;
    return { ...members(rest), driver: options.outer };
  };

  return {
    session,
    adapter: (
      adapter: ProviderAdapter.ProviderAdapter["Service"],
    ): ProviderAdapter.ProviderAdapter["Service"] => ({
      ...members(adapter),
      driver: options.outer,
      openSession: (input) =>
        adapter
          .openSession(data(input, "in") as Parameters<typeof adapter.openSession>[0])
          .pipe(Effect.map(session)),
    }),
  };
};

/** Ids name their driver, so the wrapped adapter must allocate them under the outer one. */
export const remapIdAllocator = (
  allocator: IdAllocator.IdAllocatorV2["Service"],
  from: ProviderDriverKind,
  to: ProviderDriverKind,
): IdAllocator.IdAllocatorV2["Service"] => {
  const wrap = <A extends object>(group: A): A =>
    Object.fromEntries(
      Object.entries(group).map(([name, allocate]) => [
        name,
        (input: Readonly<Record<string, unknown>>) =>
          (allocate as (input: unknown) => unknown)(
            input.driver === from ? { ...input, driver: to } : input,
          ),
      ]),
    ) as A;
  return { ...allocator, allocate: wrap(allocator.allocate), derive: wrap(allocator.derive) };
};
