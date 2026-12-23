export const MATTER_DEFAULTS_PINS_FILE = "matter-defaults-pins.json";
export const MATTER_CLIENT_DEFAULTS_PINS_FILE = "matter-client-defaults-pins.json";
export const MATTER_LOCAL_STORAGE_DEFAULTS_PINS_KEY = "mattr:defaults-pins:v1";

export interface DefaultsPinMarker {
  readonly version: 1;
  readonly evaluated: readonly string[];
}

export interface DefaultPinEntry {
  readonly id: string;
}

export interface ObjectDefaultPin extends DefaultPinEntry {
  readonly path: readonly [string, ...string[]];
  readonly legacyDefault: unknown;
}

/** Shared across desktop `client-settings.json` and browser `t3code:client-settings:v1`. */
export const CLIENT_DEFAULT_PINS: readonly ObjectDefaultPin[] = [];

export function parsePinMarker(raw: string | null | undefined): DefaultsPinMarker | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed) ||
      (parsed as { version?: unknown }).version !== 1 ||
      !Array.isArray((parsed as { evaluated?: unknown }).evaluated)
    ) {
      return null;
    }
    const evaluated = (parsed as { evaluated: unknown[] }).evaluated.filter(
      (entry): entry is string => typeof entry === "string" && entry.length > 0,
    );
    return { version: 1, evaluated };
  } catch {
    return null;
  }
}

export function serializePinMarker(evaluated: ReadonlyArray<string>): string {
  const unique = [...new Set(evaluated)].sort();
  return `${JSON.stringify({ version: 1, evaluated: unique }, null, 2)}\n`;
}

export interface PinPlan<T extends DefaultPinEntry> {
  readonly toApply: readonly T[];
  readonly nextEvaluated: readonly string[];
  readonly markerChanged: boolean;
}

/**
 * Decides which legacy-default pins apply on startup.
 * A present marker proves the install booted an earlier pinned build, so newly added pin IDs apply.
 * Without a marker, `isExistingPrePinInstall` separates an existing install from a brand-new one.
 */
export function planDefaultPins<T extends DefaultPinEntry>(input: {
  readonly marker: DefaultsPinMarker | null;
  readonly isExistingPrePinInstall: boolean;
  readonly pins: readonly T[];
}): PinPlan<T> {
  const seen = new Set(input.marker?.evaluated ?? []);
  const isExisting = input.marker !== null || input.isExistingPrePinInstall;
  const unseen = input.pins.filter((pin) => !seen.has(pin.id));
  const nextEvaluated = [...new Set([...seen, ...input.pins.map((pin) => pin.id)])].sort();
  return {
    toApply: isExisting ? unseen : [],
    nextEvaluated,
    markerChanged: input.marker === null || unseen.length > 0,
  };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function setMissingPath(
  record: Record<string, unknown>,
  path: readonly string[],
  legacyDefault: unknown,
): { readonly changed: boolean; readonly next: Record<string, unknown> } {
  const [head, ...tail] = path;
  if (head === undefined) return { changed: false, next: record };
  if (tail.length === 0) {
    if (Object.hasOwn(record, head) && record[head] !== undefined) {
      return { changed: false, next: record };
    }
    return { changed: true, next: { ...record, [head]: legacyDefault } };
  }
  const existing = record[head];
  if (existing !== undefined && !isPlainRecord(existing)) {
    return { changed: false, next: record };
  }
  const child = setMissingPath(existing ?? {}, tail, legacyDefault);
  if (!child.changed) return { changed: false, next: record };
  return { changed: true, next: { ...record, [head]: child.next } };
}

/** Injects legacy defaults only for keys absent from the stored JSON object. */
export function applyObjectDefaultPins(
  rawRecord: Record<string, unknown>,
  pins: readonly ObjectDefaultPin[],
): { readonly changed: boolean; readonly next: Record<string, unknown> } {
  let current = rawRecord;
  let changed = false;
  for (const pin of pins) {
    const step = setMissingPath(current, pin.path, pin.legacyDefault);
    if (step.changed) {
      current = step.next;
      changed = true;
    }
  }
  return { changed, next: current };
}
