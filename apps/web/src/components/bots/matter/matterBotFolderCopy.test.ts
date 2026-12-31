import { MATTER_DESKTOP_FILE_BYTES } from "@t3tools/contracts/matterNativeBots";
import { expect, it, vi } from "vite-plus/test";
import {
  batchFiles,
  copyFolder,
  folderEntries,
  folderTotals,
  reviewFolder,
} from "./matterBotFolderCopy.logic";

function local(name: string, path = "Reports/" + name, size?: number) {
  const file = new File([new Uint8Array([0, 255, 128])], name);
  Object.defineProperty(file, "webkitRelativePath", { value: path });
  if (size !== undefined) Object.defineProperty(file, "size", { value: size });
  return file;
}

const empty = { files: [], truncated: false };
const existing = (name: string) => ({ name, bytes: 3, updatedAt: "2026-12-12" });

it("reviews only direct children of one visible folder and excludes every ambiguous match", () => {
  const good = local("Summary.pdf");
  expect(
    reviewFolder(
      [
        good,
        local("draft.md", "Reports/sub/draft.md"),
        local("wrong.pdf", "Reports/other.pdf"),
        local(".hidden.txt"),
        local("service-account.json"),
        local("API_KEYS.txt"),
        local("Passwords.csv"),
        local("app.config.md"),
        local("script.sh"),
        local("huge.pdf", undefined, MATTER_DESKTOP_FILE_BYTES + 1),
        local("Résumé.txt"),
        local("RÉSUMÉ.TXT"),
        local("May.csv"),
      ],
      { files: [existing("may.csv")], truncated: false },
    ),
  ).toEqual({
    root: "Reports",
    eligible: [good],
    skipped: { nested: 1, excluded: 7, oversized: 1, conflict: 1, ambiguous: 2 },
  });
  for (const path of ["", "/x.txt", ".ssh/x.txt", "credentials/x.txt"])
    expect(reviewFolder([local("x.txt", path)], empty)).toBe("invalid");
  expect(reviewFolder([good, local("x.txt", "Other/x.txt")], empty)).toBe("invalid");
  expect(reviewFolder([good], { ...empty, truncated: true })).toBe("incomplete");
  expect(reviewFolder({ length: folderEntries + 1 }, empty)).toBe("large");
});

const target = {
  config: { baseUrl: "https://host.example", headers: {} },
  path: "/api/mattr/native-bots/editor/computer",
  validate: async () => true,
};
const url = target.config.baseUrl + target.path + "/documents";

it("bounds the confirmed batch and never uploads a file whose byte count changed", async () => {
  using fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json(empty));
  const copy = (files: File[]) => copyFolder(target, files, new AbortController().signal, vi.fn());
  const batch = Array.from({ length: 4 }, (_, i) =>
    local(i + ".pdf", undefined, MATTER_DESKTOP_FILE_BYTES),
  );
  expect(folderTotals(batch)).toEqual({ bytes: MATTER_DESKTOP_FILE_BYTES * 4, over: false });
  expect(await copy([...batch, local("extra.txt")])).toBe("limit");
  expect(await copy(Array.from({ length: batchFiles + 1 }, (_, i) => local(i + ".txt")))).toBe(
    "limit",
  );
  expect(fetch).not.toHaveBeenCalled();
  await expect(copy([local("changed.txt", undefined, 2)])).rejects.toThrow();
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("rechecks Documents after a lost receipt, leaves edits alone and copies only remaining bytes", async () => {
  const files = [local("one.pdf"), local("two.txt"), local("three.csv")];
  const documents = new Map<string, string>();
  using fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    if (input === url && init?.method === "GET")
      return Response.json({ files: Array.from(documents.keys(), existing), truncated: false });
    expect(input).toBe(url + "/upload");
    expect(init?.method).toBe("POST");
    const body = JSON.parse(String(init?.body)) as { name: string; data: string };
    documents.set(body.name, body.data);
    return Response.json({ name: body.name, bytes: body.name === "two.txt" ? 2 : 3 });
  });
  const record = vi.fn();
  const copy = (batch: File[]) => copyFolder(target, batch, new AbortController().signal, record);
  expect(await copy(files)).toBe("unconfirmed");
  expect(record.mock.calls).toEqual([["one.pdf", "copied"]]);
  documents.set("two.txt", "edited");
  expect(await copy(files.slice(1))).toBe("done");
  expect(fetch).toHaveBeenCalledTimes(5);
  expect(record.mock.calls).toEqual([
    ["one.pdf", "copied"],
    ["two.txt", "exists"],
    ["three.csv", "copied"],
  ]);
  expect([...documents]).toEqual([
    ["one.pdf", "AP+A"],
    ["two.txt", "edited"],
    ["three.csv", "AP+A"],
  ]);
});

it("stops before the next upload after a permission change or cancellation during validation", async () => {
  using fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) =>
      Response.json(input === url ? empty : { name: "one.pdf", bytes: 3 }),
    );
  const files = [local("one.pdf"), local("two.pdf")];
  const controller = new AbortController();
  const record = vi.fn();
  const validate = async () => !record.mock.calls.length;
  expect(await copyFolder({ ...target, validate }, files, controller.signal, record)).toBe(
    "access",
  );
  expect(record.mock.calls).toEqual([["one.pdf", "copied"]]);
  const cancel = async () => {
    controller.abort();
    return true;
  };
  await expect(
    copyFolder({ ...target, validate: cancel }, files, controller.signal, record),
  ).rejects.toThrow();
  expect(fetch.mock.calls.map(([input]) => input)).toEqual([url, url + "/upload", url]);
});

it("cancels a pending local read and never retries a conflict in the background", async () => {
  const controller = new AbortController();
  const first = local("first.txt");
  const read = Promise.withResolvers<void>();
  const blocked = new ReadableStream<Uint8Array<ArrayBuffer>>(
    { pull: () => read.resolve() },
    { highWaterMark: 0 },
  );
  using stream = vi.spyOn(first, "stream").mockReturnValueOnce(blocked);
  using fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) =>
      input === url ? Response.json(empty) : Response.json({ error: "conflict" }, { status: 409 }),
    );
  const copy = (signal: AbortSignal) =>
    copyFolder(target, [first, local("second.txt")], signal, vi.fn());
  const pending = copy(controller.signal);
  await read.promise;
  controller.abort();
  await expect(pending).rejects.toThrow();
  expect(stream).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledOnce();
  await expect(copy(new AbortController().signal)).rejects.toMatchObject({ status: 409 });
  expect(fetch.mock.calls.map(([input]) => input)).toEqual([url, url, url + "/upload"]);
});
