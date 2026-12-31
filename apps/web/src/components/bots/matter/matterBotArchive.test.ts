import { MATTER_BOT_MAX_ARTIFACTS } from "@t3tools/contracts/matterBotArtifacts";
import { expect, it, vi } from "vite-plus/test";
import {
  BOT_ARCHIVE_MAX_BYTES,
  BOT_ARCHIVE_MIN_PASSWORD,
  type BotArchive,
  openBotArchive,
  sealBotArchive,
  validateBotArchive,
} from "./matterBotArchive";

const password = "synthetic 水🌱";
const doc = { title: "Notes 🪴", kind: "doc", content: "東京\nRésumé" } as const;
const notes = [
  { path: "IDENTITY.md", content: "# Test bot" },
  { path: "MEMORY.md", content: "月曜日\n" },
];
const archive = {
  version: 1,
  createdAt: "2026-12-12T00:00:00.000Z",
  projectRequired: true,
  profile: {
    name: "Test bot",
    avatar: { kind: "mascot", shape: 7, color: "blue" },
    rolePrompt: "Take notes 📚 for the syllabus at https://example.test/class",
    usageCap: 20,
  },
  memory: [
    ...notes,
    { path: "topics/Research-1.md", content: "" },
    { path: "playbooks/a.b.md", content: "Read the notes" },
    { path: "journal/2026-12-12.md", content: "☃" },
  ],
  artifacts: [doc, { ...doc, kind: "html", botReadOnly: true }, { ...doc, kind: "react" }],
} satisfies BotArchive;

it("round-trips Unicode with a fresh salt and IV and a fixed-size envelope", async () => {
  const file = await sealBotArchive(archive, password);
  const second = await sealBotArchive(archive, password);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const other = new Uint8Array(await second.arrayBuffer());
  expect(bytes.slice(5, 21)).not.toEqual(other.slice(5, 21));
  expect(bytes.slice(21, 33)).not.toEqual(other.slice(21, 33));
  expect(file.size).toBe(new TextEncoder().encode(JSON.stringify(archive)).length + 49);
  expect(new TextDecoder().decode(bytes)).not.toContain(archive.profile.name);
  expect(await openBotArchive(file, password)).toEqual(archive);
});

it("rejects a short password, a wrong password, tampering and truncation", async () => {
  const short = "🌱".repeat(BOT_ARCHIVE_MIN_PASSWORD - 1);
  await expect(sealBotArchive(archive, short)).rejects.toThrow();
  const file = await sealBotArchive(archive, password);
  await expect(openBotArchive(file, password + " ")).rejects.toThrow();
  const bytes = new Uint8Array(await file.arrayBuffer());
  for (const offset of [4, 5, 21, 33, bytes.length - 1]) {
    const changed = bytes.slice();
    changed[offset] = (changed[offset] ?? 0) ^ 1;
    await expect(openBotArchive(new Blob([changed]), password)).rejects.toThrow();
  }
  await expect(openBotArchive(file.slice(0, -1), password)).rejects.toThrow();
});

it("checks size before reading a file and counts JSON escapes against the plaintext limit", async () => {
  const file = new Blob();
  using read = vi.spyOn(file, "arrayBuffer");
  using size = vi.spyOn(file, "size", "get");
  size.mockReturnValue(BOT_ARCHIVE_MAX_BYTES + 1);
  await expect(openBotArchive(file, password)).rejects.toThrow();
  size.mockReturnValue(1);
  await expect(openBotArchive(file, password)).rejects.toThrow();
  expect(read).not.toHaveBeenCalled();

  const content = "\n".repeat(262144);
  const files = Array.from({ length: 64 }, (_, i) => ({ path: "topics/" + i + ".md", content }));
  await expect(
    sealBotArchive({ ...archive, memory: [...notes, ...files] }, password),
  ).rejects.toThrow();
});

it("rejects non-portable fields at every level and invalid profile data", async () => {
  const { profile } = archive;
  const withGrants = { ...archive, profile: { ...profile, grants: {} } };
  await expect(sealBotArchive(withGrants, password)).rejects.toThrow();
  for (const value of [
    { version: 3 },
    { createdAt: "2026-02-30T00:00:00.000Z" },
    { projectRequired: "false" },
    { credentials: {} },
    { profile: { ...profile, usageCap: 0 } },
    { profile: { ...profile, name: " " } },
    { profile: { ...profile, rolePrompt: "x".repeat(8001) } },
    { profile: { ...profile, avatar: { kind: "image", assetId: "https://example.test" } } },
    { profile: { ...profile, avatar: { ...profile.avatar, shape: 28 } } },
    { profile: { ...profile, avatar: { ...profile.avatar, url: "https://example.test" } } },
    { memory: [...notes, { path: "topics/a.md", content: "", sha256: "" }] },
    { artifacts: [{ ...doc, id: "existing" }] },
    { artifacts: [{ ...doc, botReadOnly: false }] },
    { artifacts: [{ ...doc, botReadOnly: true, botAccessVersion: 3 }] },
  ]) {
    expect(() => validateBotArchive({ ...archive, ...value })).toThrow();
  }
});

it("requires both seed notes and distinct, bounded paths the store accepts", () => {
  const files = Array.from({ length: 510 }, (_, i) => ({
    path: "topics/" + i + ".md",
    content: "",
  }));
  expect(validateBotArchive({ ...archive, memory: [...notes, ...files] }).memory).toHaveLength(512);
  for (const memory of [
    notes.slice(1),
    notes.slice(0, 1),
    [...archive.memory, ...files],
    [...archive.memory, { path: "topics/research-1.md", content: "" }],
    [...notes, ...notes],
    [...notes, { path: "topics/a.md", content: "x".repeat(262145) }],
    ...["../MEMORY.md", "topics/../a.md", "topics/a.md\n", "journal/notes.md", "other/a.md"].map(
      (path) => [...notes, { path, content: "" }],
    ),
  ]) {
    expect(() => validateBotArchive({ ...archive, memory })).toThrow();
  }
});

it("applies the artifact count, UTF-8 byte limit and storage text rules", () => {
  const content = "é".repeat(128 * 1024);
  const atLimit = { ...doc, content };
  expect(validateBotArchive({ ...archive, artifacts: [atLimit] }).artifacts).toEqual([atLimit]);
  for (const artifacts of [
    Array.from({ length: MATTER_BOT_MAX_ARTIFACTS + 1 }, () => doc),
    [{ ...doc, content: content + "x" }],
    [{ ...doc, title: "x\0y" }],
    [{ ...doc, content: "\ud800" }],
    [{ ...doc, kind: "script" }],
  ]) {
    expect(() => validateBotArchive({ ...archive, artifacts })).toThrow();
  }
});

it("accepts version 2 archives with USER.md, ARCHIVE.md, profile behavior state, scratchpad, and routines", async () => {
  const v2: BotArchive = {
    version: 2,
    createdAt: "2026-12-12T00:00:00.000Z",
    projectRequired: false,
    profile: {
      ...archive.profile,
      description: "Tracks release status",
      replyMode: "messages",
      dailyCheckIns: true,
    },
    memory: [
      ...notes,
      { path: "USER.md", content: "Prefer terse updates\n" },
      { path: "ARCHIVE.md", content: "Old sprint note (saved 2026-01-01, ends 2026-01-05)\n" },
    ],
    artifacts: [doc],
    scratchpad: [{ title: "Verify deploy", notes: "Check logs after rollout" }],
    routines: [
      {
        title: "Daily digest",
        prompt: "Summarize open items",
        schedule: { type: "fixed_time", timeOfDay: "09:00", weekdays: [1, 2, 3, 4, 5] },
        inChat: true,
        threadMode: "continue",
        sendMode: "queue",
        artifactIndex: 0,
      },
    ],
  };
  const sealed = await sealBotArchive(v2, password);
  expect(await openBotArchive(sealed, password)).toEqual(v2);
  // Reject out-of-range artifact index, sub-minute interval, and non-portable fields in v2.
  expect(() =>
    validateBotArchive({ ...v2, routines: [{ ...v2.routines![0]!, artifactIndex: 1 }] }),
  ).toThrow();
  expect(() =>
    validateBotArchive({
      ...v2,
      routines: [{ ...v2.routines![0]!, schedule: { type: "interval", everyMs: 1000 } }],
    }),
  ).toThrow();
  expect(() => validateBotArchive({ ...v2, profile: { ...v2.profile, grants: {} } })).toThrow();
});
