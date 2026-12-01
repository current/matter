// A reader for Kiwi (Evan Wallace's schema-based binary format, MIT), written from the format's
// description: a binary schema of enums, structs and messages, then values encoded against it.
// Figma's clipboard carries its own schema, so nothing here knows Figma's types. The input is
// untrusted: every length is checked against the bytes left and nesting is bounded.

export type KiwiKind = "ENUM" | "STRUCT" | "MESSAGE";
export type KiwiField = { name: string; type: string; isArray: boolean; value: number };
export type KiwiDefinition = { name: string; kind: KiwiKind; fields: KiwiField[] };
export type KiwiSchema = { definitions: KiwiDefinition[] };
export type KiwiValue =
  | boolean
  | number
  | string
  | Uint8Array
  | KiwiValue[]
  | { [field: string]: KiwiValue };

export const KIWI_NATIVE_TYPES = [
  "bool",
  "byte",
  "int",
  "uint",
  "float",
  "string",
  "int64",
  "uint64",
] as const;
export const KIWI_KINDS: readonly KiwiKind[] = ["ENUM", "STRUCT", "MESSAGE"];
const MAX_DEPTH = 64;

export class KiwiReader {
  index = 0;
  private readonly view: DataView;
  constructor(readonly data: Uint8Array) {
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  }
  private need(count: number) {
    if (count < 0 || this.index + count > this.data.length) throw new Error("Kiwi data ends early");
  }
  byte(): number {
    this.need(1);
    return this.data[this.index++]!;
  }
  bytes(): Uint8Array {
    const length = this.varUint();
    this.need(length);
    const bytes = this.data.slice(this.index, this.index + length);
    this.index += length;
    return bytes;
  }
  varUint(): number {
    let value = 0;
    let shift = 0;
    let byte: number;
    do {
      byte = this.byte();
      value |= (byte & 127) << shift;
      shift += 7;
    } while (byte & 128 && shift < 35);
    return value >>> 0;
  }
  varInt(): number {
    const value = this.varUint() | 0;
    return value & 1 ? ~(value >>> 1) : value >>> 1;
  }
  /** Zero is one byte; anything else is four, the exponent moved to the low byte. */
  varFloat(): number {
    this.need(1);
    if (this.data[this.index] === 0) {
      this.index++;
      return 0;
    }
    this.need(4);
    const bits = this.view.getUint32(this.index, true);
    this.index += 4;
    const scratch = new DataView(new ArrayBuffer(4));
    scratch.setUint32(0, ((bits << 23) | (bits >>> 9)) >>> 0, true);
    return scratch.getFloat32(0, true);
  }
  /** A null-terminated UTF-8 string. */
  string(): string {
    const end = this.data.indexOf(0, this.index);
    if (end < 0) throw new Error("Kiwi string has no end");
    const text = new TextDecoder().decode(this.data.subarray(this.index, end));
    this.index = end + 1;
    return text;
  }
  varUint64(): bigint {
    let value = 0n;
    let shift = 0n;
    let byte: number;
    while ((byte = this.byte()) & 128 && shift < 56n) {
      value |= BigInt(byte & 127) << shift;
      shift += 7n;
    }
    return value | (BigInt(byte) << shift);
  }
  varInt64(): bigint {
    const value = this.varUint64();
    return value & 1n ? ~(value >> 1n) : value >> 1n;
  }
}

export function decodeKiwiSchema(data: Uint8Array): KiwiSchema {
  const reader = new KiwiReader(data);
  const count = reader.varUint();
  if (count > data.length) throw new Error("Kiwi schema is malformed");
  const raw: { name: string; kind: KiwiKind; fields: (KiwiField & { typeIndex: number })[] }[] = [];
  for (let at = 0; at < count; at++) {
    const name = reader.string();
    const kind = KIWI_KINDS[reader.byte()];
    if (!kind) throw new Error(`Kiwi definition ${name} has an unknown kind`);
    const fieldCount = reader.varUint();
    if (fieldCount > data.length) throw new Error("Kiwi schema is malformed");
    const fields = [];
    for (let field = 0; field < fieldCount; field++) {
      const fieldName = reader.string();
      const typeIndex = reader.varInt();
      const isArray = (reader.byte() & 1) === 1;
      const value = reader.varUint();
      fields.push({ name: fieldName, type: "", typeIndex, isArray, value });
    }
    raw.push({ name, kind, fields });
  }
  const definitions = raw.map(({ name, kind, fields }) => ({
    name,
    kind,
    fields: fields.map(({ typeIndex, ...field }) => {
      if (kind === "ENUM") return field;
      const type = typeIndex < 0 ? KIWI_NATIVE_TYPES[~typeIndex] : raw[typeIndex]?.name;
      if (!type) throw new Error(`Kiwi field ${name}.${field.name} has an unknown type`);
      return { ...field, type };
    }),
  }));
  return { definitions };
}

type Compiled = {
  definition: KiwiDefinition;
  byValue: Map<number, KiwiField>;
};

/** Decodes `data` as one value of the schema's `root` type (a struct or message). */
export function decodeKiwiMessage(
  schema: KiwiSchema,
  data: Uint8Array,
  root: string,
): Record<string, KiwiValue> {
  const compiled = new Map<string, Compiled>(
    schema.definitions.map((definition) => [
      definition.name,
      {
        definition,
        byValue: new Map(definition.fields.map((field) => [field.value, field])),
      },
    ]),
  );
  const reader = new KiwiReader(data);

  const single = (type: string, depth: number): KiwiValue => {
    switch (type) {
      case "bool":
        return reader.byte() !== 0;
      case "byte":
        return reader.byte();
      case "int":
        return reader.varInt();
      case "uint":
        return reader.varUint();
      case "float":
        return reader.varFloat();
      case "string":
        return reader.string();
      case "int64":
        return Number(reader.varInt64());
      case "uint64":
        return Number(reader.varUint64());
    }
    const entry = compiled.get(type);
    if (!entry) throw new Error(`Kiwi type ${type} is not defined`);
    return definition(entry, depth + 1);
  };

  const field = (item: KiwiField, depth: number): KiwiValue => {
    if (!item.isArray) return single(item.type, depth);
    if (item.type === "byte") return reader.bytes();
    const length = reader.varUint();
    // Every element takes at least one byte, so a longer array cannot be real.
    if (length > data.length - reader.index) throw new Error("Kiwi array is too long");
    const values: KiwiValue[] = [];
    for (let at = 0; at < length; at++) values.push(single(item.type, depth));
    return values;
  };

  const definition = ({ definition, byValue }: Compiled, depth: number): KiwiValue => {
    if (depth > MAX_DEPTH) throw new Error("Kiwi data nests too deeply");
    if (definition.kind === "ENUM") {
      const value = reader.varUint();
      return byValue.get(value)?.name ?? value;
    }
    const result: Record<string, KiwiValue> = {};
    // Field names come from the payload: define them, so `__proto__` stays an ordinary key.
    const set = (name: string, value: KiwiValue) =>
      Object.defineProperty(result, name, { value, enumerable: true, writable: true });
    if (definition.kind === "STRUCT") {
      for (const item of definition.fields) set(item.name, field(item, depth));
      return result;
    }
    for (;;) {
      const value = reader.varUint();
      if (value === 0) return result;
      const item = byValue.get(value);
      if (!item) throw new Error(`Kiwi message ${definition.name} has an unknown field ${value}`);
      set(item.name, field(item, depth));
    }
  };

  const entry = compiled.get(root);
  if (!entry || entry.definition.kind === "ENUM") throw new Error(`Kiwi root ${root} is missing`);
  return definition(entry, 0) as Record<string, KiwiValue>;
}
