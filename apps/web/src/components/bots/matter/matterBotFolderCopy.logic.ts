import {
  MATTER_DESKTOP_FILE_BYTES,
  MatterDesktopDocuments,
} from "@t3tools/contracts/matterNativeBots";
import * as Schema from "effect/Schema";
import { matterApiRequest } from "../../../addons/matterApi";
import { readDocumentSource, validDocumentName } from "./matterBotDocuments.logic";
import type { BotDocuments } from "./useBotDocuments";

export const folderEntries = 500;
export const batchFiles = 20;
export const batchMB = 32;
const decodeDocuments = Schema.decodeUnknownSync(MatterDesktopDocuments);

function nameKey(name: string) {
  return name.normalize("NFKC").toUpperCase().toLowerCase();
}

function excluded(name: string) {
  const key = nameKey(name);
  return (
    /^[.\s~]|[/\\:\p{C}]|[.\s]$/u.test(key) ||
    /secret|password|passwd|passphrase|credential|token|private|cookie|keychain|config|setting|session|oauth|login|recovery|wallet|access[ _-]?key|service[ _-]?account|id[._-]?(rsa|dsa|ed25519|ecdsa)/u.test(
      key,
    ) ||
    /(?:^|[^a-z])(?:env|auth|creds|keys?|api[ _-]?keys?|ssh|pem|p12|pfx|cert|kube|aws|gcloud|netrc|npmrc|history|seeds?)(?:[^a-z]|$)/u.test(
      key,
    )
  );
}

export function reviewFolder(files: ArrayLike<File>, documents: MatterDesktopDocuments) {
  if (files.length > folderEntries) return "large";
  if (documents.truncated) return "incomplete";
  const root = files[0]?.webkitRelativePath?.split("/")[0];
  if (!root || excluded(root)) return "invalid";
  const existing = new Set(documents.files.map(({ name }) => nameKey(name)));
  const seen = new Set<string>();
  const ambiguous = new Set<string>();
  const candidates: File[] = [];
  const skipped = { nested: 0, excluded: 0, oversized: 0, conflict: 0, ambiguous: 0 };
  for (const file of Array.from(files)) {
    const parts = file.webkitRelativePath.split("/");
    if (parts[0] !== root) return "invalid";
    const key = nameKey(file.name);
    if (parts.length > 2) skipped.nested++;
    else if (
      parts.length !== 2 ||
      parts[1] !== file.name ||
      excluded(file.name) ||
      !validDocumentName(file.name) ||
      !validDocumentName(key) ||
      key.endsWith(".json")
    )
      skipped.excluded++;
    else if (
      !Number.isSafeInteger(file.size) ||
      file.size < 0 ||
      file.size > MATTER_DESKTOP_FILE_BYTES
    )
      skipped.oversized++;
    else if (existing.has(key)) skipped.conflict++;
    else candidates.push(file);
    if (parts.length === 2) {
      if (seen.has(key)) ambiguous.add(key);
      seen.add(key);
    }
  }
  const eligible = candidates.filter((file) => !ambiguous.has(nameKey(file.name)));
  skipped.ambiguous = candidates.length - eligible.length;
  return { root, eligible, skipped };
}

export function folderTotals(files: readonly File[]) {
  const bytes = files.reduce((sum, file) => sum + file.size, 0);
  return { bytes, over: files.length > batchFiles || bytes > batchMB * 1024 * 1024 };
}

export type FolderResult = "copied" | "exists";

export async function copyFolder(
  target: Pick<BotDocuments, "config" | "path" | "validate">,
  files: readonly File[],
  signal: AbortSignal,
  record: (name: string, result: FolderResult) => void,
) {
  signal.throwIfAborted();
  if (!files.length || folderTotals(files).over) return "limit";
  const path = target.path + "/documents";
  const documents = decodeDocuments(await matterApiRequest(target.config, path, { signal }));
  if (documents.truncated) return "limit";
  const review = reviewFolder(files, documents);
  if (
    typeof review === "string" ||
    review.eligible.length + review.skipped.conflict !== files.length
  )
    return "invalid";
  const eligible = new Set(review.eligible);
  for (const file of files) {
    signal.throwIfAborted();
    if (!eligible.has(file)) {
      record(file.name, "exists");
      continue;
    }
    const stream = file
      .stream()
      .pipeThrough(new TransformStream<Uint8Array, Uint8Array>(), { signal });
    const { data, bytes } = await readDocumentSource(new Response(stream), file.size);
    signal.throwIfAborted();
    if (!(await target.validate(signal))) return "access";
    signal.throwIfAborted();
    const receipt = await matterApiRequest<{ name: string; bytes: number }>(
      target.config,
      path + "/upload",
      { method: "POST", body: { name: file.name, data }, signal },
    );
    signal.throwIfAborted();
    if (receipt.name !== file.name || receipt.bytes !== bytes) return "unconfirmed";
    record(file.name, "copied");
  }
  return "done";
}
