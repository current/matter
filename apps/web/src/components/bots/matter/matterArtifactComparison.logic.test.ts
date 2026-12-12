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
