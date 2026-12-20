import {
  buildClientSchema,
  buildSchema,
  getNamedType,
  isEnumType,
  isInputObjectType,
  isLeafType,
  isListType,
  isNonNullType,
  isObjectType,
  type GraphQLInputType,
  type IntrospectionQuery,
} from "graphql";

type Fields = Record<string, unknown>;
const invalid = () => new Error("Unsupported operation schema");
const obj = (value: unknown): Fields => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
  return value as Fields;
};
const list = (value: unknown): unknown[] => {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw invalid();
  return value;
};
const record = (properties: Fields, required: string[]) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
export function openApiSchema(spec: Fields, item: Fields, operation: Fields) {
  let budget = 4000;
  function expand(value: unknown, depth = 0): unknown {
    if (depth > 24 || --budget < 0) throw invalid();
    if (Array.isArray(value)) return value.map((v) => expand(v, depth + 1));
    if (!value || typeof value !== "object") return value;
    const fields = obj(value);
    if (typeof fields.$ref === "string") {
      if (!fields.$ref.startsWith("#/")) throw invalid();
      let ref: unknown = spec;
      for (const k of fields.$ref.slice(2).split("/")) {
        const key = k.replaceAll("~1", "/").replaceAll("~0", "~");
        if (!Object.hasOwn(obj(ref), key)) throw invalid();
        ref = obj(ref)[key];
      }
      return expand(ref, depth + 1);
    }
    return Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, expand(v, depth + 1)]));
  }
  const params = [...list(item.parameters), ...list(operation.parameters)].map((v) =>
    obj(expand(v)),
  );
  const properties: Fields = {},
    required: string[] = [];
  for (const group of ["path", "query"]) {
    const entries = new Map<string, Fields>();
    for (const p of params) {
      if (p.in !== group) {
        if (p.in !== "path" && p.in !== "query" && p.required) throw invalid();
        continue;
      }
      if (typeof p.name !== "string") throw invalid();
      entries.set(p.name, p);
    }
    if (!entries.size) continue;
    const keys = Array.from(entries)
      .filter(([, p]) => group === "path" || p.required)
      .map(([k]) => k);
    properties[group] = record(
      Object.fromEntries(
        Array.from(entries, ([k, p]) => [k, p.schema ?? { type: p.type ?? "string" }]),
      ),
      keys,
    );
    if (keys.length) required.push(group);
  }
  if (operation.requestBody) {
    const body = obj(expand(operation.requestBody));
    properties.body = obj(obj(body.content)["application/json"]).schema ?? {};
    if (body.required) required.push("body");
  }
  return record(properties, required);
}

export function graphqlOperations(document: string) {
  const json: unknown = document.trimStart().startsWith("{") ? JSON.parse(document) : undefined;
  const schema = json
    ? buildClientSchema((obj(json).data ?? json) as IntrospectionQuery)
    : buildSchema(document);
  let budget = 10000;
  function input(type: GraphQLInputType, depth = 0): Fields {
    if (depth > 16 || --budget < 0) throw invalid();
    if (isNonNullType(type)) return input(type.ofType, depth + 1);
    if (isListType(type)) return { type: "array", items: input(type.ofType, depth + 1) };
    if (isEnumType(type)) return { type: "string", enum: type.getValues().map((v) => v.name) };
    if (isInputObjectType(type)) return parameters(Object.values(type.getFields()), depth + 1);
    return {
      type:
        type.name === "Int"
          ? "integer"
          : type.name === "Float"
            ? "number"
            : type.name === "Boolean"
              ? "boolean"
              : "string",
    };
  }
  function parameters(
    args: ReadonlyArray<{ name: string; type: GraphQLInputType; defaultValue: unknown }>,
    depth = 0,
  ): Fields {
    return record(
      Object.fromEntries(args.map((a) => [a.name, input(a.type, depth)])),
      args.filter((a) => isNonNullType(a.type) && a.defaultValue === undefined).map((a) => a.name),
    );
  }
  return (["query", "mutation"] as const).flatMap((kind) => {
    const root = kind === "query" ? schema.getQueryType() : schema.getMutationType();
    return Object.values(root?.getFields() ?? {}).map((field) => {
      const args = field.args;
      const defs = args.map((a) => "$" + a.name + ":" + String(a.type));
      const vars = args.map((a) => a.name + ":$" + a.name);
      const type = getNamedType(field.type);
      const leaves = isObjectType(type)
        ? Object.values(type.getFields())
            .filter((f) => isLeafType(getNamedType(f.type)) && !f.args.length)
            .slice(0, 40)
            .map((f) => f.name)
        : [];
      const selection = isLeafType(type) ? "" : " { " + (leaves.join(" ") || "__typename") + " }";
      const wrap = (values: string[]) => (values.length ? "(" + values.join(", ") + ")" : "");
      return {
        name: kind + "_" + field.name,
        readOnly: kind === "query",
        inputSchema: parameters(args),
        query: kind + wrap(defs) + " { " + field.name + wrap(vars) + selection + " }",
      };
    });
  });
}
