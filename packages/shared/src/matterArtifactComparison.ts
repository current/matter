import {
  exceedsMatterArtifactLimit,
  MATTER_BOT_MAX_ARTIFACT_VERSIONS,
  MatterBotArtifactCreateRequest,
  MatterBotArtifactDetail,
} from "@t3tools/contracts/matterBotArtifacts";
import * as Schema from "effect/Schema";
import { foldArtifactMedia } from "./matterArtifactMedia.ts";
import { readTableDocument } from "./matterArtifactTable.ts";

export type ArtifactRevision = Pick<MatterBotArtifactDetail, "kind" | "title" | "content">;

// Each app supplies its own version of diff. Keep the same limits for both clients.
type LineDiff = (
  before: string,
  after: string,
  options: { maxEditLength: number; timeout: number },
) => ReadonlyArray<{ added: boolean; removed: boolean; count: number; value: string }> | undefined;

interface CellChange {
  row: string;
  column: string;
  before: string;
  after: string;
}

function simpleTable(content: string) {
  // Keep synchronous Markdown parsing off the large-input source diff path.
  if (content.length > 16 * 1024 || !content.includes("|")) return null;
  const doc = readTableDocument(content);
  return !doc.unsupported && doc.tables.length === 1 ? doc.tables[0] : null;
}

// Grid values can still contain inline Markdown. Avoid showing syntax or hiding spacing edits.
function plainText(text: string) {
  return text.trim() === text && !/[`*_~[\]<>\\$]|&[#\w]+;/.test(text);
}

function uniqueLabels(labels: string[]) {
  const keys = labels.map((label) => label.replace(/\s+/g, " ").toLowerCase());
  return labels.every((label) => label && plainText(label)) && new Set(keys).size === keys.length;
}

function compareCells(before: string, after: string) {
  const left = simpleTable(before);
  const right = left && simpleTable(after);
  if (
    !left ||
    !right ||
    before.slice(0, left.start) !== after.slice(0, right.start) ||
    before.slice(left.end) !== after.slice(right.end) ||
    left.eol !== right.eol ||
    left.divider.source !== right.divider.source ||
    left.rows[0]!.source !== right.rows[0]!.source ||
    left.rows.length !== right.rows.length
  )
    return null;

  const headers = left.rows[0]!.cells;
  if (!uniqueLabels(headers) || !uniqueLabels(left.rows.slice(1).map((row) => row.cells[0]!)))
    return null;

  const changes: CellChange[] = [];
  for (let i = 1; i < left.rows.length; i++) {
    const oldRow = left.rows[i]!;
    const newRow = right.rows[i]!;
    if (oldRow.source === newRow.source) continue;
    const row = oldRow.cells[0]!;
    if (oldRow.raw[0] !== newRow.raw[0]) return null;
    const previousCount = changes.length;
    for (let j = 1; j < headers.length; j++) {
      if (oldRow.raw[j] === newRow.raw[j]) continue;
      const column = headers[j]!;
      const from = oldRow.cells[j]!;
      const to = newRow.cells[j]!;
      if (from === to || !plainText(from) || !plainText(to)) return null;
      changes.push({ row, column, before: from, after: to });
      if (changes.length > 64) return null;
    }
    if (changes.length === previousCount) return null;
  }
  return changes.length ? changes : null;
}

function sourceChanges(before: string, after: string, diffLines: LineDiff) {
  const parts = diffLines(foldArtifactMedia(before).text, foldArtifactMedia(after).text, {
    maxEditLength: 240,
    timeout: 50,
  });
  let line = 1;
  return parts?.flatMap((part) => {
    const first = line;
    line += part.count;
    // A long unchanged run stays one text node. Only edited lines need individual markers.
    if (!part.added && !part.removed) return [{ line: first, marker: "", text: part.value }];
    return part.value
      .replace(/\r?\n$/, "")
      .split(/\r?\n/)
      .map((text, index) => ({
        line: first + index,
        marker: part.added ? "+" : "−",
        text,
      }));
  });
}

export function compareArtifactRevisions(
  before: ArtifactRevision,
  after: ArtifactRevision,
  diffLines: LineDiff,
) {
  const title = before.title === after.title ? null : { before: before.title, after: after.title };
  const source =
    before.content === after.content ? [] : sourceChanges(before.content, after.content, diffLines);
  const cells =
    source?.length && before.kind === "doc" && after.kind === "doc"
      ? compareCells(before.content, after.content)
      : null;
  return { title, source, cells };
}

type SavedRevision = MatterBotArtifactDetail & {
  readonly botReadOnly: boolean;
  readonly botAccessVersion: number;
};
type ReviewBase = Pick<MatterBotArtifactDetail, "id" | "botId" | "kind" | "version">;

export interface ArtifactReview {
  readonly latest: SavedRevision;
  readonly draft: ArtifactRevision;
  readonly identical: boolean;
}

const isDetail = Schema.is(MatterBotArtifactDetail);
const isDraft = Schema.is(MatterBotArtifactCreateRequest);

function validText({ title, content }: ArtifactRevision) {
  // A literal NUL or an unpaired surrogate cannot round-trip through the host's UTF-8 storage.
  return (
    !/[\0\uD800-\uDFFF]/u.test(title) &&
    !/[\0\uD800-\uDFFF]/u.test(content) &&
    !exceedsMatterArtifactLimit(content)
  );
}

function sameText(a: ArtifactRevision, b: ArtifactRevision) {
  return a.title === b.title && a.content === b.content;
}

export function prepareArtifactReview(
  base: ReviewBase,
  latest: unknown,
  input: Pick<ArtifactRevision, "title" | "content">,
): "unsupported" | "invalid" | ArtifactReview {
  const draft = { kind: base.kind, title: input.title.trim(), content: input.content };
  if (
    !isDetail(latest) ||
    latest.botId !== base.botId ||
    latest.id !== base.id ||
    latest.kind !== base.kind ||
    !Number.isSafeInteger(base.version) ||
    base.version < 1 ||
    latest.version < base.version ||
    latest.version > MATTER_BOT_MAX_ARTIFACT_VERSIONS ||
    !validText(latest) ||
    !isDraft(draft) ||
    !validText(draft)
  )
    return "invalid";
  const { botReadOnly, botAccessVersion } = latest;
  if (botReadOnly === undefined && botAccessVersion === undefined) return "unsupported";
  if (
    botReadOnly === undefined ||
    botAccessVersion === undefined ||
    !Number.isSafeInteger(botAccessVersion)
  )
    return "invalid";
  return {
    latest: { ...latest, botReadOnly, botAccessVersion },
    draft,
    identical: sameText(latest, draft),
  };
}

interface SaveReviewOptions {
  current(): boolean;
  update(latest: SavedRevision, draft: ArtifactRevision): Promise<MatterBotArtifactDetail>;
  read(version: number): Promise<MatterBotArtifactDetail>;
  isConflict(error: unknown): boolean;
}

function confirmsReview(
  { latest, draft }: ArtifactReview,
  result: unknown,
): result is SavedRevision {
  return (
    isDetail(result) &&
    result.id === latest.id &&
    result.botId === latest.botId &&
    result.kind === latest.kind &&
    result.createdAt === latest.createdAt &&
    result.version === latest.version + 1 &&
    result.botAccessVersion === latest.botAccessVersion &&
    result.botReadOnly === latest.botReadOnly &&
    sameText(result, draft)
  );
}

function rejectedWrite(error: unknown) {
  if (!error || typeof error !== "object" || !("status" in error)) return false;
  const { status } = error;
  return typeof status === "number" && status >= 400 && status < 500 && status !== 408;
}

export async function saveArtifactReview(review: ArtifactReview, options: SaveReviewOptions) {
  if (!options.current()) return null;
  if (review.identical) return review.latest;
  const { latest, draft } = review;
  try {
    const result = await options.update(latest, draft);
    if (!options.current()) return null;
    if (!confirmsReview(review, result)) throw new Error("Unconfirmed artifact revision");
    return result;
  } catch (error) {
    if (!options.current()) return null;
    if (options.isConflict(error) || rejectedWrite(error)) throw error;
    // A response can be lost after commit. Check only the expected history entry, never replay the PUT.
    const saved = await options.read(latest.version + 1).catch(() => null);
    if (!options.current()) return null;
    if (confirmsReview(review, saved)) return saved;
    throw error;
  }
}
