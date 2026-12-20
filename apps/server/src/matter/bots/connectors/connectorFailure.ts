import * as Schema from "effect/Schema";
import { maskMemoryCredentials } from "../memory/credentials.ts";

export class ConnectorFailure extends Schema.TaggedError<ConnectorFailure>()("ConnectorFailure", {
  message: Schema.String,
  uncertain: Schema.Boolean,
  cause: Schema.optional(Schema.Defect()),
}) {}

export const isConnectorFailure = Schema.is(ConnectorFailure);

// Only surface the connector's public error text, never raw transport exceptions or payloads.
export function connectorMessage(value: unknown): string {
  if (value && typeof value === "object") {
    if ("content" in value && Array.isArray(value.content)) {
      const part = value.content.find(
        (item: unknown) =>
          typeof item === "string" ||
          (!!item && typeof item === "object" && "text" in item && typeof item.text === "string"),
      );
      if (part) return connectorMessage(typeof part === "string" ? part : part.text);
    }
    if ("message" in value && typeof value.message === "string")
      return connectorMessage(value.message);
    if ("error" in value) return connectorMessage(value.error);
  }
  const fallback = "The connector reported an error.";
  if (typeof value !== "string") return fallback;
  if (value.trimStart().startsWith("{") && value.length < 8192) {
    try {
      const data: unknown = JSON.parse(value);
      if (data && typeof data === "object") return connectorMessage(data);
    } catch {
      return fallback;
    }
  }
  const line = value
    .trim()
    .split(/[\r\n]/, 1)[0]
    ?.trim();
  if (!line || /^[{[<]/.test(line)) return fallback;
  return maskMemoryCredentials(line)
    .replace(/https?:\/\/\S+/gi, "[URL]")
    .replace(/\b(?:bearer|basic)\s+\S+/gi, "[redacted]")
    .replace(
      /\b(?:authorization|api[-_]?key|[\w-]*token|secret|cookie|password|credential)\s*[:=].*$/i,
      "[redacted]",
    )
    .replace(/\b(?:sk-|gh[pousr]_|xox[baprs]-)[\w-]+/gi, "[redacted]")
    .replace(/\s+/g, " ")
    .slice(0, 240);
}
