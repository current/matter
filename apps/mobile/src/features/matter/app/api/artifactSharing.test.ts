import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  artifactLinkDraft,
  artifactFile,
  artifactShareUrl,
  artifactWordCopy,
} from "./artifactSharing";
import { strFromU8, unzipSync } from "fflate";

import { chatArtifacts } from "./chatArtifacts";
import { reviewArtifact, saveReview } from "./artifactClient";
import { botArtifacts, saveReviewedArtifact } from "./matterBotArtifacts";
import { botComputerOrigin, matterBotsDownload, matterBotsRequest } from "./matterBots";

vi.mock("./matterBots", () => ({
  botComputerOrigin: vi.fn(),
  isMatterBotsRequestError: (error: unknown) => error instanceof Error && "status" in error,
  matterBotsDownload: vi.fn(),
  matterBotsRequest: vi.fn(),
}));

const path = `/api/mattr/shared-artifact?token=${"a".repeat(43)}`;

describe("artifact sharing", () => {
  it("keeps the same audience only for a matching custom address", () => {
    expect(artifactLinkDraft("  Q3-Plan ", "q3-plan").keepsAddress).toBe(true);
    expect(artifactLinkDraft("q4-plan", "q3-plan").keepsAddress).toBe(false);
    expect(artifactLinkDraft("", "q3-plan").keepsAddress).toBe(false);
    expect(artifactLinkDraft("").keepsAddress).toBe(false);
  });

  it("rejects older host responses and never shares a different saved version or a changed origin", async () => {
    const owner = { environmentId: EnvironmentId.make("host"), botId: "notes" };
    const origin = "https://machine.ts.net";
    const send = vi.mocked(matterBotsRequest).mockClear();
    send.mockResolvedValueOnce({ bot: { id: owner.botId } });
    await expect(botArtifacts.shareStatus(owner, "doc")).rejects.toMatchObject({
      _tag: "ArtifactsUnavailable",
    });

    vi.mocked(botComputerOrigin).mockReturnValueOnce("http://localhost:3000");
    await expect(botArtifacts.createShare(owner, "doc", 2, origin)).rejects.toThrow("host changed");
    expect(send).toHaveBeenCalledTimes(1);

    vi.mocked(botComputerOrigin).mockReturnValueOnce(origin);
    send.mockResolvedValueOnce({ path, version: 3, expiresAt: "2030-01-01T00:00:00Z" });
    await expect(botArtifacts.createShare(owner, "doc", 2, origin)).rejects.toMatchObject({
      _tag: "ArtifactsUnavailable",
    });
    expect(send).toHaveBeenLastCalledWith(owner.environmentId, {
      method: "POST",
      path: "/api/mattr/native-bots/notes/artifacts/doc/share",
      body: { expectedVersion: 2 },
    });
  });

  it("keeps legacy links pinned and requires the host to confirm the requested mode", async () => {
    const owner = { environmentId: EnvironmentId.make("host"), botId: "notes" };
    const origin = "https://machine.ts.net";
    const share = { version: 2, expiresAt: "2030-01-01T00:00:00Z" };
    const send = vi.mocked(matterBotsRequest);
    send.mockResolvedValueOnce({ share });
    await expect(botArtifacts.shareStatus(owner, "doc")).resolves.toEqual({
      canFollowLatest: false,
      share: { ...share, followLatest: false },
    });
    vi.mocked(botComputerOrigin).mockReturnValueOnce(origin);
    send.mockResolvedValueOnce({ ...share, path });
    await expect(botArtifacts.createShare(owner, "doc", 2, origin)).resolves.toMatchObject({
      followLatest: false,
    });

    send.mockResolvedValueOnce({ canFollowLatest: true, share: null });
    await expect(botArtifacts.shareStatus(owner, "doc")).resolves.toEqual({
      canFollowLatest: true,
      share: null,
    });
    const following = { ...share, followLatest: true };
    send.mockResolvedValueOnce({ canFollowLatest: true, share: following });
    await expect(botArtifacts.shareStatus(owner, "doc")).resolves.toEqual({
      canFollowLatest: true,
      share: following,
    });
    vi.mocked(botComputerOrigin).mockReturnValueOnce(origin);
    send.mockResolvedValueOnce({ ...following, path });
    await expect(botArtifacts.createShare(owner, "doc", 2, origin, true)).resolves.toEqual({
      ...following,
      url: origin + path,
    });
    expect(send).toHaveBeenLastCalledWith(owner.environmentId, {
      method: "POST",
      path: "/api/mattr/native-bots/notes/artifacts/doc/share",
      body: { expectedVersion: 2, followLatest: true },
    });

    vi.mocked(botComputerOrigin).mockReturnValueOnce(origin).mockReturnValueOnce(origin);
    send.mockResolvedValueOnce({ ...following, path }).mockResolvedValueOnce({ ...share, path });
    await expect(botArtifacts.createShare(owner, "doc", 2, origin)).rejects.toMatchObject({
      _tag: "ArtifactsUnavailable",
    });
    await expect(botArtifacts.createShare(owner, "doc", 2, origin, true)).rejects.toMatchObject({
      _tag: "ArtifactsUnavailable",
    });
  });

  it("shares only the reader capability on the machine’s origin", () => {
    const base = "https://name:pw@machine.ts.net:4443/pair?session=private#key";
    expect(artifactShareUrl(base, path)).toBe(`https://machine.ts.net:4443${path}`);
    for (const other of [
      `//other.test${path}`,
      `${path}&session=private`,
      "/api/mattr/native-bots",
    ]) {
      expect(artifactShareUrl(base, other)).toBeNull();
    }
  });

  it("never hands a recipient a loopback or wildcard address", () => {
    for (const host of [
      "localhost",
      "machine.localhost.",
      "127.0.0.2",
      "[::1]",
      "[::ffff:127.0.0.1]",
      "0.0.0.0",
      "[::]",
    ]) {
      expect(artifactShareUrl(`http://${host}:7777`, path)).toBeNull();
    }
  });

  it("exports the selected saved document as a local Word file with a safe name", async () => {
    const file = await artifactWordCopy({
      kind: "doc",
      title: "../Résumé.docx",
      version: 3,
      content: "# Résumé\n\n**Café** & tea",
    });
    expect(file.attachment.name).toBe("Résumé v3.docx");
    expect(file.attachment.mimeType).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    const xml = strFromU8(unzipSync(file.bytes)["word/document.xml"]!);
    expect(xml).toContain("Café");
    expect(xml).toContain("&amp; tea");
    await expect(
      artifactWordCopy({ kind: "html", title: "Outside", version: 1, content: "<script />" }),
    ).rejects.toThrow();
  });

  const owner = {
    environmentId: EnvironmentId.make("host"),
    botId: "47f67176-5735-44a5-82a4-40f9bd1a6cda",
  };
  const doc = {
    id: "73094b4c-1df3-4637-a0dc-721f5c74937b",
    botId: owner.botId,
    title: "../Résumé.pdf",
    version: 3,
    kind: "doc" as const,
    createdAt: "2026-03-15T12:00:00Z",
    updatedAt: "2026-03-16T12:00:00Z",
    content: "Private text",
    canExportPdf: true,
  };

  it("only suggests renaming a conflicting slug after checking the file version", async () => {
    const send = vi.mocked(matterBotsRequest);
    send
      .mockResolvedValueOnce({ artifacts: [doc] })
      .mockResolvedValueOnce({ artifacts: [doc] })
      .mockResolvedValueOnce({ artifacts: [] });
    await expect(botArtifacts.shareConflict(owner, doc.id, 2)).resolves.toBe("version");
    await expect(botArtifacts.shareConflict(owner, doc.id, 3)).resolves.toBe("slug");
    await expect(botArtifacts.shareConflict(owner, doc.id, 3)).rejects.toMatchObject({
      _tag: "ArtifactsUnavailable",
    });
  });

  it("never falls back to an unprotected copy when recovering a protected draft", async () => {
    const send = vi.mocked(matterBotsRequest).mockClear();
    const input = { title: doc.title, kind: doc.kind, content: "Recovered edits" };
    send.mockResolvedValueOnce({
      artifact: { ...doc, ...input, version: 1, botReadOnly: false, botAccessVersion: 0 },
    });
    await expect(botArtifacts.create(owner, input, true)).rejects.toThrow();
    expect(send).toHaveBeenCalledExactlyOnceWith(owner.environmentId, {
      method: "POST",
      path: `/api/mattr/native-bots/${owner.botId}/artifacts/protected`,
      body: input,
    });
  });

  it("rejects a stale or inconsistent head before discarding edits, and accepts a legacy head", async () => {
    const send = vi.mocked(matterBotsRequest).mockClear();
    const known = { ...doc, botReadOnly: true, botAccessVersion: 2 };
    const allowed = () => true;
    for (const artifact of [
      { ...known, kind: "html" },
      { ...known, version: 2 },
      { ...known, content: "Wrong revision" },
      { ...known, botAccessVersion: 1 },
      { ...known, botReadOnly: false },
      { ...doc, botReadOnly: false },
      doc,
    ]) {
      send.mockResolvedValueOnce({ artifact });
      await expect(botArtifacts.latest(owner, known, allowed)).rejects.toThrow();
    }
    const next = { ...doc, version: 4 };
    send.mockResolvedValueOnce({ artifact: next });
    await expect(botArtifacts.latest(owner, doc, allowed)).resolves.toEqual(next);
    expect(send).toHaveBeenLastCalledWith(owner.environmentId, {
      method: "GET",
      path: `/api/mattr/native-bots/${owner.botId}/artifacts/${doc.id}`,
      allowed,
    });
  });

  it("pins recovery to the reviewed file and both revisions, including access zero", async () => {
    const send = vi.mocked(matterBotsRequest).mockClear();
    const latest = { ...doc, botReadOnly: true, botAccessVersion: 0 };
    const draft = { kind: doc.kind, title: "New title", content: "Complete draft" };
    const review = { latest, draft, identical: false };
    const saved = { ...latest, ...draft, version: 4 };
    const allowed = () => true;
    const path = `/api/mattr/native-bots/${owner.botId}/artifacts/${doc.id}`;
    send.mockRejectedValueOnce(new Error("Lost reply")).mockResolvedValueOnce({ artifact: saved });
    await expect(saveReviewedArtifact(owner, review, allowed)).resolves.toEqual(saved);
    expect(send.mock.calls).toEqual([
      [
        owner.environmentId,
        {
          method: "PUT",
          path,
          allowed,
          body: {
            title: draft.title,
            content: draft.content,
            expectedVersion: 3,
            expectedAccessVersion: 0,
          },
        },
      ],
      [owner.environmentId, { method: "GET", path: path + "?version=4", allowed }],
    ]);

    const conflict = Object.assign(new Error("Conflict"), { status: 409 });
    send.mockClear().mockRejectedValueOnce(conflict);
    await expect(saveReviewedArtifact(owner, review, allowed)).rejects.toBe(conflict);
    expect(send).toHaveBeenCalledTimes(1);
    const pending = Promise.withResolvers<unknown>();
    let active = true;
    send.mockClear().mockReturnValueOnce(pending.promise);
    const result = saveReviewedArtifact(owner, review, () => active);
    active = false;
    pending.reject(new Error("Superseded"));
    await expect(result).resolves.toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("changes bot access only for the selected file and both confirmed versions", async () => {
    const send = vi.mocked(matterBotsRequest).mockClear();
    const original = { ...doc, botReadOnly: false, botAccessVersion: 0 };
    const locked = { ...doc, botReadOnly: true, botAccessVersion: 1 };
    await expect(botArtifacts.setBotAccess(owner, doc, true)).rejects.toThrow();
    await expect(
      botArtifacts.setBotAccess(owner, { ...original, botId: "other" }, true),
    ).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();

    send.mockResolvedValueOnce({ artifact: locked });
    const saved = await botArtifacts.setBotAccess(owner, original, true);
    expect(saved).toEqual(locked);
    expect(send).toHaveBeenLastCalledWith(owner.environmentId, {
      method: "PUT",
      path: `/api/mattr/native-bots/${owner.botId}/artifacts/${doc.id}/bot-access`,
      body: { expectedVersion: 3, expectedAccessVersion: 0, botReadOnly: true },
    });
    const unlocked = { ...original, botAccessVersion: 2 };
    for (const artifact of [
      original,
      { ...unlocked, version: 4 },
      { ...unlocked, botReadOnly: true },
      { ...unlocked, id: owner.botId },
      { ...unlocked, title: "Other file" },
    ]) {
      send.mockResolvedValueOnce({ artifact });
      await expect(botArtifacts.setBotAccess(owner, saved, false)).rejects.toThrow();
    }
    send.mockResolvedValueOnce({ artifact: unlocked });
    await expect(botArtifacts.setBotAccess(owner, saved, false)).resolves.toEqual(unlocked);
    expect(send.mock.lastCall?.[1].body).toEqual({
      expectedVersion: 3,
      expectedAccessVersion: 1,
      botReadOnly: false,
    });
  });

  const headers = { "content-type": "application/pdf" };
  const pdf = "%PDF-1.7\n%%EOF\n";
  function respond(response: Response) {
    vi.mocked(matterBotsDownload).mockImplementationOnce((_host, input) =>
      input.read(response, input.signal),
    );
  }

  it("requests only the selected saved PDF revision from its owner and never uploads content", async () => {
    const download = vi.mocked(matterBotsDownload).mockClear();
    vi.mocked(matterBotsRequest)
      .mockResolvedValueOnce({ artifact: { ...doc, version: 4 } })
      .mockResolvedValueOnce({ artifact: doc });
    await expect(botArtifacts.read(owner, doc.id, 3)).rejects.toThrow();
    const saved = await botArtifacts.read(owner, doc.id, 3);
    const { signal } = new AbortController();
    for (const other of [
      { ...doc, botId: "another" },
      { ...doc, kind: "html" as const },
      { ...doc, canExportPdf: false },
      { ...doc, version: 0 },
    ]) {
      await expect(botArtifacts.pdf(owner, other, signal)).rejects.toThrow();
    }
    expect(download).not.toHaveBeenCalled();
    respond(new Response(pdf, { headers: { "content-type": "Application/PDF; version=1.7" } }));
    const result = await botArtifacts.pdf(owner, saved, signal);
    expect(download).toHaveBeenCalledWith(owner.environmentId, {
      path: `/api/mattr/native-bots/${owner.botId}/artifacts/${doc.id}/pdf?version=3`,
      signal,
      accept: "application/pdf",
      timeoutMs: expect.any(Number),
      read: expect.any(Function),
    });
    expect(result.attachment).toEqual({ name: "Résumé v3.pdf", mimeType: "application/pdf" });
    expect(result.bytes).toEqual(new TextEncoder().encode(pdf));
  });

  it("refuses error pages, invalid PDFs and oversized bodies even without a length header", async () => {
    const { signal } = new AbortController();
    const max = 8 * 1024 * 1024;
    const cancelled = vi.fn();
    for (const response of [
      new Response(pdf, { status: 403, headers }),
      new Response(pdf, { headers: { "content-type": "text/html" } }),
      new Response("<html>%%EOF", { headers }),
      new Response("%PDF-1.7", { headers }),
      new Response(pdf, { headers: { ...headers, "content-length": String(max + 1) } }),
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("%PDF-"));
            controller.enqueue(new Uint8Array(max - 4));
          },
          cancel: cancelled,
        }),
        { headers },
      ),
    ]) {
      respond(response);
      await expect(botArtifacts.pdf(owner, doc, signal)).rejects.toThrow();
    }
    expect(cancelled).toHaveBeenCalledOnce();
  });

  it("cancels a stalled PDF read without handing off partial bytes", async () => {
    const controller = new AbortController();
    const cancelled = vi.fn();
    const reading = Promise.withResolvers<void>();
    respond(
      new Response(
        new ReadableStream({
          start(stream) {
            stream.enqueue(new TextEncoder().encode("%PDF-"));
          },
          pull() {
            reading.resolve();
          },
          cancel: cancelled,
        }),
        { headers },
      ),
    );
    const result = botArtifacts.pdf(owner, doc, controller.signal);
    await reading.promise;
    controller.abort();
    await expect(result).rejects.toThrow();
    expect(cancelled).toHaveBeenCalledOnce();
  });

  it("keeps the extension and selected revision under the file name limit even for untrusted titles", () => {
    const file = artifactFile({
      kind: "doc",
      title: `../notes/\u202e${"文".repeat(128)}.html`,
      version: 4,
    });
    expect(file.name).toMatch(/ v4\.md$/);
    expect(file.name).not.toMatch(/[/\u202e]/);
    expect(new TextEncoder().encode(file.name).length).toBeLessThanOrEqual(255);

    const uiFile = artifactFile({ kind: "ui", title: "Launch Dashboard.json", version: 2 });
    expect(uiFile).toEqual({ name: "Launch Dashboard v2.json", mimeType: "application/json" });
  });

  it("publishes custom slugs and preserves the server canonical share URL including custom domains", async () => {
    const send = vi.mocked(matterBotsRequest).mockClear();
    const shareOwner = { environmentId: EnvironmentId.make("host"), botId: "notes" };
    const customDomain = "https://docs.example.com";
    const canonicalUrl = "https://docs.example.com/q3-roadmap";
    const expiresAt = "2030-01-01T00:00:00Z";

    send.mockResolvedValueOnce({
      canFollowLatest: true,
      share: {
        version: 4,
        expiresAt,
        followLatest: true,
        slug: "q3-roadmap",
        url: canonicalUrl,
        fallbackUrl: "https://machine.ts.net/a/q3-roadmap",
      },
    });
    await expect(botArtifacts.shareStatus(shareOwner, "doc")).resolves.toEqual({
      canFollowLatest: true,
      share: {
        version: 4,
        expiresAt,
        followLatest: true,
        slug: "q3-roadmap",
        url: canonicalUrl,
        fallbackUrl: "https://machine.ts.net/a/q3-roadmap",
      },
    });

    send.mockResolvedValueOnce({
      path: "/a/q3-roadmap",
      url: canonicalUrl,
      fallbackUrl: "https://machine.ts.net/a/q3-roadmap",
      slug: "q3-roadmap",
      version: 4,
      expiresAt,
      followLatest: true,
    });
    const created = await botArtifacts.createShare(shareOwner, "doc", 4, null, true, {
      slug: "q3-roadmap",
      customDomain,
    });
    expect(created).toEqual({
      url: canonicalUrl,
      fallbackUrl: "https://machine.ts.net/a/q3-roadmap",
      slug: "q3-roadmap",
      version: 4,
      expiresAt,
      followLatest: true,
    });
    expect(send).toHaveBeenLastCalledWith(shareOwner.environmentId, {
      method: "POST",
      path: "/api/mattr/native-bots/notes/artifacts/doc/share",
      body: { expectedVersion: 4, followLatest: true, slug: "q3-roadmap" },
    });
  });
});

describe("chat artifacts", () => {
  const thread = { environmentId: EnvironmentId.make("host"), threadId: ThreadId.make("chat/1") };
  const api = chatArtifacts(thread);
  const send = vi.mocked(matterBotsRequest);
  const file = {
    threadId: thread.threadId,
    id: "73094b4c-1df3-4637-a0dc-721f5c74937b",
    kind: "doc" as const,
    title: "Trip",
    version: 3,
    createdAt: "2026-03-15T12:00:00Z",
    updatedAt: "2026-03-16T12:00:00Z",
    trashedAt: null,
    content: "Plan",
  };
  const path = "/api/mattr/threads/chat%2F1/artifacts/" + file.id;
  const domain = "https://docs.example";
  const share = {
    url: domain + "/roadmap",
    fallbackUrl: "https://host.example/a/roadmap",
    slug: "roadmap",
    version: 3,
    followLatest: false,
    token: "a".repeat(43),
    expiresAt: "2030-01-01T00:00:00Z",
  };

  it("keeps revisions in their own chat and compares against the latest before saving a draft", async () => {
    send
      .mockResolvedValueOnce({ artifacts: [{ ...file, threadId: "other" }] })
      .mockResolvedValueOnce({ artifact: file });
    await expect(api.list()).rejects.toMatchObject({ _tag: "ArtifactsUnavailable" });
    await expect(api.read(file.id, 2)).rejects.toMatchObject({ _tag: "ArtifactsUnavailable" });
    expect(send).toHaveBeenLastCalledWith(thread.environmentId, {
      method: "GET",
      path: path + "?version=2",
    });
    const latest = { ...file, version: 4, content: "New plan" };
    const review = reviewArtifact(file, latest, { title: "Trip", content: "My plan" });
    if (typeof review === "string") throw new Error(review);
    send.mockResolvedValueOnce({ artifact: { ...latest, version: 5, content: "My plan" } });
    await expect(saveReview(thread, review, () => true)).resolves.toMatchObject({ version: 5 });
    expect(send).toHaveBeenLastCalledWith(
      thread.environmentId,
      expect.objectContaining({
        method: "PATCH",
        path,
        body: { expectedVersion: 4, title: "Trip", content: "My plan" },
      }),
    );
  });

  it("trashes the selected revision and restores from the thread's trash", async () => {
    send
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ artifacts: [{ ...file, trashedAt: file.updatedAt }] })
      .mockResolvedValueOnce({ artifact: file });
    await api.trash(file);
    expect(send).toHaveBeenLastCalledWith(thread.environmentId, {
      method: "DELETE",
      path: path + "?version=3",
    });
    const [deleted] = await api.list(true);
    await expect(api.restore(deleted!)).resolves.toEqual(file);
    expect(send).toHaveBeenLastCalledWith(thread.environmentId, {
      method: "POST",
      path: path + "/restore",
    });
  });

  it("keeps the host's canonical URL and verifies pinning when replacing the same slug", async () => {
    const options = { slug: "roadmap", customDomain: domain };
    send
      .mockResolvedValueOnce(share)
      .mockResolvedValueOnce({ ...share, followLatest: true })
      .mockResolvedValueOnce(share)
      .mockResolvedValueOnce({ ok: true });
    await expect(api.createShare(file.id, 3, null, false, options)).resolves.toMatchObject({
      url: share.url,
      followLatest: false,
    });
    await expect(api.createShare(file.id, 3, null, true, options)).resolves.toMatchObject({
      url: share.url,
      followLatest: true,
    });
    expect(send).toHaveBeenLastCalledWith(thread.environmentId, {
      method: "POST",
      path: path + "/share",
      body: { expectedVersion: 3, followLatest: true, slug: "roadmap" },
    });
    await expect(api.createShare(file.id, 3, null, true, options)).rejects.toMatchObject({
      _tag: "ArtifactsUnavailable",
    });
    await api.revokeShare(file.id);
    expect(send).toHaveBeenLastCalledWith(thread.environmentId, {
      method: "DELETE",
      path: path + "/share",
    });
  });

  it("reopens non-expiring chat token links and disambiguates 409s from current metadata", async () => {
    const url = domain + "/a/t/" + share.token;
    send
      .mockResolvedValueOnce({ share: { ...share, slug: null, url, expiresAt: null } })
      .mockResolvedValueOnce({ artifacts: [file] })
      .mockResolvedValueOnce({ artifacts: [file] });
    await expect(api.shareStatus("https://host.example", null, file.id)).resolves.toMatchObject({
      share: { url, expiresAt: null },
    });
    await expect(api.shareConflict(file.id, 3)).resolves.toBe("slug");
    await expect(api.shareConflict(file.id, 2)).resolves.toBe("version");
  });
});
