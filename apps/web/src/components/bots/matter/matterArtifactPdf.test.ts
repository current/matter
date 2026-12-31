import type { MatterBotArtifactDetail } from "@t3tools/contracts/matterBotArtifacts";
import { expect, it, vi } from "vite-plus/test";

import { downloadBlob } from "../../matterDesign/lib/downloadBlob";
import { artifactPdfTarget, downloadArtifactPdf } from "./matterArtifactPdf";

vi.mock("../../matterDesign/lib/downloadBlob", () => ({ downloadBlob: vi.fn() }));

const config = {
  baseUrl: "https://studio.example.test",
  headers: { authorization: "Bearer fixture" },
};
const botId = "47f67176-5735-44a5-82a4-40f9bd1a6cda";
const saved = {
  botId,
  id: "241ed42c-58b8-4491-91d1-de832eea057e",
  kind: "doc",
  version: 2,
  title: "../Café / notes\u202e.pdf",
  content: "Saved notes",
  createdAt: "2026-12-11T12:00:00.000Z",
  updatedAt: "2026-12-12T09:01:00.000Z",
  canExportPdf: true,
} satisfies MatterBotArtifactDetail;
const head = { ...saved, version: 3, title: "New title" };
const pdf = "%PDF-1.7\n<</Type /Page>>\n%%EOF\n";
const headers = { "Content-Type": "application/pdf" };
const target = artifactPdfTarget(botId, head, saved)!;

it("downloads only the selected saved revision from its own authorized host", async () => {
  const download = vi.mocked(downloadBlob).mockClear();
  using request = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(
      new Response(pdf, { headers: { "Content-Type": "application/pdf; charset=binary" } }),
    );
  const { canExportPdf: _, ...oldHost } = saved;
  expect(artifactPdfTarget(botId, head, oldHost)).toBeNull();
  expect(artifactPdfTarget(botId, head, { ...saved, kind: "html" })).toBeNull();
  expect(artifactPdfTarget(botId, head, { ...saved, botId: saved.id })).toBeNull();
  expect(artifactPdfTarget(botId, head, { ...saved, id: botId })).toBeNull();
  expect(artifactPdfTarget(botId, head, { ...saved, version: 0 })).toBeNull();
  expect(request).not.toHaveBeenCalled();
  await downloadArtifactPdf(config, target, new AbortController().signal, () => true);
  expect(request).toHaveBeenCalledTimes(1);
  const [url, init] = request.mock.calls[0]!;
  expect(url).toBe(
    `${config.baseUrl}/api/mattr/native-bots/${botId}/artifacts/${saved.id}/pdf?version=2`,
  );
  expect(init?.method).toBe("GET");
  expect(init?.body).toBeUndefined();
  expect(new Headers(init?.headers).get("authorization")).toBe(config.headers.authorization);
  expect(download).toHaveBeenCalledTimes(1);
  const [blob, name] = download.mock.calls[0]!;
  expect(name).toBe("Café notes v2.pdf");
  expect(blob.type).toBe("application/pdf");
  expect(await blob.text()).toBe(pdf);
});

it("rejects an error, an old host response, a truncated PDF and over-budget streams", async () => {
  const download = vi.mocked(downloadBlob).mockClear();
  using request = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected request"));
  const max = 8 * 1024 * 1024;
  const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("%PDF-"));
      controller.enqueue(new Uint8Array(max));
      controller.enqueue(new TextEncoder().encode("%%EOF"));
      controller.close();
    },
  });
  for (const response of [
    new Response(pdf, { status: 403, headers }),
    new Response(pdf, { headers: { "Content-Type": "application/pdfx" } }),
    new Response("<html>%%EOF", { headers }),
    new Response("%PDF-1.7", { headers }),
    new Response(pdf, { headers: { ...headers, "Content-Length": String(max + 1) } }),
    new Response(stream, { headers }),
  ]) {
    request.mockResolvedValueOnce(response);
    await expect(
      downloadArtifactPdf(config, target, new AbortController().signal, () => true),
    ).rejects.toThrow();
  }
  expect(download).not.toHaveBeenCalled();
});

it("drops a late result on session change and cancels a stalled body when the view leaves", async () => {
  const download = vi.mocked(downloadBlob).mockClear();
  const owner = new AbortController();
  let current = true;
  const late = new ReadableStream<Uint8Array<ArrayBuffer>>(
    {
      pull(controller) {
        current = false;
        controller.enqueue(new TextEncoder().encode(pdf));
        controller.close();
      },
    },
    { highWaterMark: 0 },
  );
  using request = vi
    .spyOn(globalThis, "fetch")
    .mockRejectedValue(new Error("Unexpected request"))
    .mockResolvedValueOnce(new Response(late, { headers }));
  await downloadArtifactPdf(config, target, owner.signal, () => false);
  expect(request).not.toHaveBeenCalled();
  await downloadArtifactPdf(config, target, owner.signal, () => current);
  const started = Promise.withResolvers<void>();
  const body = new ReadableStream<Uint8Array<ArrayBuffer>>(
    { pull: () => started.resolve() },
    { highWaterMark: 0 },
  );
  request.mockResolvedValueOnce(new Response(body, { headers }));
  const stalled = downloadArtifactPdf(config, target, owner.signal, () => true);
  await started.promise;
  owner.abort();
  await expect(stalled).rejects.toThrow();
  expect(download).not.toHaveBeenCalled();
});
