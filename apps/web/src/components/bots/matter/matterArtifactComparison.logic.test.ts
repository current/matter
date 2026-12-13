import {
  prepareArtifactReview,
  saveArtifactReview,
} from "@t3tools/shared/matterArtifactComparison";
import { expect, it } from "vite-plus/test";
import { compareArtifactRevisions } from "./matterArtifactComparison.logic";

const survey = {
  title: "Wetlands survey",
  kind: "doc",
  content: [
    "# Wetlands survey",
    "",
    "Location | Species | Visits",
    "--- | ---: | ---:",
    "Levee | 34 | 5",
    "North marsh | 21 | 2",
    "Footbridge | 19 | 3",
    "",
    "Bring a recorder.",
  ].join("\r\n"),
} as const;

it("shows every edited cell and keeps the original Markdown available without injecting the title", () => {
  const content = survey.content
    .replace("North marsh | 21 | 2", "| North marsh | 23 | 4 |")
    .replace("19 | 3", "19 | 6");
  const result = compareArtifactRevisions(survey, { ...survey, content });
  expect(result.cells).toEqual([
    { row: "North marsh", column: "Species", before: "21", after: "23" },
    { row: "North marsh", column: "Visits", before: "2", after: "4" },
    { row: "Footbridge", column: "Visits", before: "3", after: "6" },
  ]);
  expect(result.source?.map(({ marker, text }) => [marker, text])).toEqual([
    ["", survey.content.slice(0, survey.content.indexOf("North marsh"))],
    ["−", "North marsh | 21 | 2"],
    ["−", "Footbridge | 19 | 3"],
    ["+", "| North marsh | 23 | 4 |"],
    ["+", "Footbridge | 19 | 6"],
    ["", "\r\nBring a recorder."],
  ]);
});

it("keeps title changes separate from the body even when both change", () => {
  expect(compareArtifactRevisions(survey, survey)).toEqual({
    title: null,
    cells: null,
    source: [],
  });
  const renamed = { ...survey, title: "Wetlands census" };
  const title = { before: survey.title, after: renamed.title };
  expect(compareArtifactRevisions(survey, renamed)).toEqual({ title, cells: null, source: [] });
  const result = compareArtifactRevisions(survey, {
    ...renamed,
    content: survey.content.replace("21", "23"),
  });
  expect(result.title).toEqual(title);
  expect(result.cells).toHaveLength(1);
});

it("falls back to the entire source if a cell summary could hide other edits or misidentify a value", () => {
  const edited = survey.content.replace("21", "23");
  const app = { ...survey, kind: "html" } as const;
  expect(compareArtifactRevisions(app, { ...app, content: edited }).cells).toBeNull();
  for (const content of [
    edited.replace("recorder", "camera"),
    edited.replace("Visits", "Trips"),
    edited.replace("---:", ":---"),
    edited.replace("Levee | 34 | 5\r\n", ""),
    edited.replace("North marsh", "South marsh"),
    edited.replace("23", "**23**"),
    edited.replace("Levee | 34", "Levee | extra | 34"),
  ]) {
    const result = compareArtifactRevisions(survey, { ...survey, content });
    expect(result.cells).toBeNull();
    expect(result.source?.some((part) => part.marker === "+")).toBe(true);
  }
  for (const content of [
    survey.content.replace("Levee", "North marsh"),
    survey.content.replace("Visits", "Species"),
    "~~~\n" + survey.content + "\n~~~",
    survey.content + "\n\n" + survey.content,
  ]) {
    const before = { ...survey, content };
    const after = { ...survey, content: content.replace("21", "23") };
    expect(compareArtifactRevisions(before, after).cells).toBeNull();
  }
});

it("keeps large unchanged runs together and stops at the source diff limit", () => {
  const content = "line\n".repeat(20000);
  const before = { ...survey, content };
  expect(
    compareArtifactRevisions(before, { ...survey, content: content + "end" }).source,
  ).toHaveLength(2);
  expect(compareArtifactRevisions(before, { ...survey, content: "" }).source).toBeUndefined();
});

const head = {
  ...survey,
  id: "d1a8ee23-eab7-4d78-b994-d903afd0127c",
  botId: "heron",
  version: 8,
  botAccessVersion: 3,
  botReadOnly: true,
  createdAt: "2026-08-20T08:00:00Z",
  updatedAt: "2026-08-22T08:00:00Z",
};
const mine = { title: "Wetlands in August", content: "35 species" };

it("reviews the latest saved text, deduplicates a matching save and fails closed on missing access", async () => {
  const base = { ...head, version: 5 };
  const { botAccessVersion, botReadOnly, ...legacy } = head;
  expect(prepareArtifactReview(base, legacy, mine)).toBe("unsupported");
  for (const bad of [
    { ...legacy, botAccessVersion },
    { ...legacy, botReadOnly },
    { ...head, version: 4 },
    { ...head, botId: "raven" },
  ]) {
    expect(prepareArtifactReview(base, bad, mine)).toBe("invalid");
  }
  const review = prepareArtifactReview(base, head, { ...survey, title: "   " + head.title + " " });
  if (typeof review === "string") throw new Error(review);
  const unexpected = () => {
    throw new Error("Unexpected write or read");
  };
  expect(
    await saveArtifactReview(review, {
      current: () => true,
      isConflict: () => false,
      update: unexpected,
      read: unexpected,
    }),
  ).toEqual(head);
});

it("reconciles a dropped save only with the pinned next revision and unchanged protection", async () => {
  const review = prepareArtifactReview(head, head, mine);
  if (typeof review === "string") throw new Error(review);
  const saved = { ...head, ...mine, version: 9 };
  const lost = new Error("Offline");
  const attempts: number[] = [];
  const run = (result: typeof saved) =>
    saveArtifactReview(review, {
      current: () => true,
      isConflict: () => false,
      update: async (latest) => {
        attempts.push(latest.version);
        throw lost;
      },
      read: async (version) => {
        expect(version).toBe(9);
        return result;
      },
    });
  expect(await run(saved)).toEqual(saved);
  expect(attempts).toEqual([8]);
  for (const mismatch of [
    { ...saved, version: 10 },
    { ...saved, botAccessVersion: 5 },
    { ...saved, content: "36 species" },
  ]) {
    await expect(run(mismatch)).rejects.toBe(lost);
  }
});

it("keeps an explicit refusal separate from a lost acknowledgment and drops stale completions", async () => {
  const review = prepareArtifactReview(head, head, mine);
  if (typeof review === "string") throw new Error(review);
  let reads = 0;
  let current = true;
  const ops = {
    current: () => current,
    isConflict: (error: unknown) => error === "conflict",
    read: async () => {
      reads++;
      return { ...head, ...mine, version: 9 };
    },
  };
  for (const cause of ["conflict", { status: 403 }]) {
    await expect(
      saveArtifactReview(review, {
        ...ops,
        update: async () => {
          throw cause;
        },
      }),
    ).rejects.toBe(cause);
  }
  expect(
    await saveArtifactReview(review, {
      ...ops,
      update: async () => {
        current = false;
        return { ...head, ...mine, version: 9 };
      },
    }),
  ).toBeNull();
  expect(reads).toBe(0);
});
