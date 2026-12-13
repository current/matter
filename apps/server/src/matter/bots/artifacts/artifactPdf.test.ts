// @effect-diagnostics nodeBuiltinImport:off -- Exercise the trusted layout probe against a synthetic document.
import * as NodeVM from "node:vm";
import { chromium, type Browser } from "playwright-core";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { renderArtifactPdf } from "./artifactPdf.ts";

const executable = "/test/chrome-headless-shell";
const pdf = "%PDF-1.7\n<</Type /Page /Contents 3 0 R /Font 4 0 R>>\n%%EOF";
const failure = new Error("PDF export failed.");

function engine() {
  const row = { offsetHeight: 40 };
  const document = {
    fonts: { ready: Promise.resolve() },
    documentElement: { scrollWidth: 650, scrollHeight: 900 },
    querySelectorAll: (selector: string) =>
      selector === "table" ? [{ tHead: { offsetHeight: 24 }, tBodies: [{ rows: [row] }] }] : [],
    createTreeWalker() {
      const nodes = [{ data: this.text }];
      return { nextNode: () => nodes.pop() };
    },
    text: "Test",
    createElement: () => {
      let pixel = 0;
      return {
        getContext: () => ({
          clearRect() {},
          fillText(char: string) {
            pixel = char === "文" || char === "\u0378" ? 42 : char.codePointAt(0)!;
          },
          getImageData: () => ({ data: new Uint32Array([pixel]) }),
        }),
      };
    },
  };
  const page = {
    emulateMedia: vi.fn(),
    setContent: vi.fn(),
    evaluate: vi.fn(
      (script: string) =>
        NodeVM.runInNewContext(script, {
          document,
          NodeFilter: { SHOW_TEXT: 4 },
          getComputedStyle: () => ({
            fontFamily: "system-ui",
            fontStyle: "normal",
            fontWeight: "400",
          }),
          innerWidth: 657,
          innerHeight: 986,
        }) as Promise<boolean>,
    ),
  };
  const parts = [pdf];
  const send = vi.fn(async (method: string, _params: unknown) => {
    if (method === "Page.printToPDF") return { stream: "stream" };
    if (method === "IO.read")
      return {
        data: Buffer.from(parts.shift()!).toString("base64"),
        base64Encoded: true,
        eof: !parts.length,
      };
    if (method === "IO.close") return {};
    throw new Error(method);
  });
  const abort = vi.fn();
  const context = {
    route: vi.fn((_pattern: string, handler: (route: { abort: typeof abort }) => void) =>
      handler({ abort }),
    ),
    newPage: vi.fn(async () => page),
    newCDPSession: vi.fn(async () => ({ send })),
  };
  const browser = { newContext: vi.fn(async () => context), close: vi.fn(async () => {}) };
  const launch = vi.spyOn(chromium, "launch").mockResolvedValue(browser as unknown as Browser);
  const controller = new AbortController();
  const render = (source = "Test") =>
    renderArtifactPdf(executable, "Notes", source, controller.signal);
  return { render, controller, launch, browser, page, document, row, abort, send, parts };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("prints only generated markup in an isolated offline browser and joins the binary stream", async () => {
  const { render, launch, browser, page, abort, send, parts } = engine();
  parts.splice(0, 1, pdf.slice(0, 4), pdf.slice(4));
  expect(await render("<script>private()</script>\n\n![text](https://example.com/image)")).toEqual(
    Buffer.from(pdf),
  );
  expect(launch).toHaveBeenCalledWith(
    expect.objectContaining({ executablePath: executable, chromiumSandbox: true, headless: true }),
  );
  expect(browser.newContext).toHaveBeenCalledWith(
    expect.objectContaining({
      javaScriptEnabled: false,
      serviceWorkers: "block",
      offline: true,
      acceptDownloads: false,
    }),
  );
  expect(abort).toHaveBeenCalledOnce();
  const [html] = page.setContent.mock.calls[0]!;
  expect(html).toContain("default-src 'none'");
  expect(html).toContain("size: A4");
  expect(html).toContain("&lt;script&gt;");
  expect(html).not.toContain("https://");
  expect(send).toHaveBeenCalledWith(
    "Page.printToPDF",
    expect.objectContaining({ preferCSSPageSize: true, displayHeaderFooter: false }),
  );
  expect(send).toHaveBeenLastCalledWith("IO.close", { handle: "stream" });
  expect(browser.close).toHaveBeenCalledOnce();
});

it("rejects invalid or cancelled input before launch, counting UTF-8 bytes", async () => {
  const { render, launch, controller } = engine();
  for (const source of ["  ", "\ud800", "x\0", ("文".repeat(1000) + "\n").repeat(88)]) {
    await expect(render(source)).rejects.toThrow(failure);
  }
  controller.abort();
  await expect(render()).rejects.toThrow(failure);
  expect(launch).not.toHaveBeenCalled();
});

it("fails before printing when text is missing, clipped or exceeds the layout budget", async () => {
  const { render, browser, send, document, row } = engine();
  for (const text of [" ", "Some 文"]) {
    document.text = text;
    await expect(render()).rejects.toThrow(failure);
  }
  document.text = "Test";
  document.documentElement.scrollWidth = 900;
  await expect(render()).rejects.toThrow(failure);
  document.documentElement.scrollWidth = 650;
  document.documentElement.scrollHeight = 100_000;
  await expect(render()).rejects.toThrow(failure);
  document.documentElement.scrollHeight = 900;
  row.offsetHeight = 970;
  await expect(render()).rejects.toThrow(failure);
  expect(send).not.toHaveBeenCalled();
  expect(browser.close).toHaveBeenCalledTimes(5);
});

it("drops empty, invalid, incomplete and over-paginated print results", async () => {
  const { render, parts } = engine();
  for (const output of [
    "",
    pdf.slice(1),
    pdf.slice(0, -5),
    "%PDF-1.7\n%%EOF",
    pdf.replace("/Font 4 0 R", "/Font << /BaseFont /ABCDEF+LastResort >>"),
    pdf.replace("/Contents", "/Empty"),
    pdf.replace("/Type /Page", "/Type /Page ".repeat(101)),
  ]) {
    parts[0] = output;
    await expect(render()).rejects.toThrow(failure);
  }
});

it("closes an oversized stream before reading the rest", async () => {
  const { render, parts, send, browser } = engine();
  parts.unshift(...Array<string>(32).fill("a".repeat(256 * 1024)), "x");
  await expect(render()).rejects.toThrow(failure);
  expect(parts).toEqual([pdf]);
  expect(send).toHaveBeenLastCalledWith("IO.close", { handle: "stream" });
  expect(browser.close).toHaveBeenCalledOnce();
});

it("closes a browser that launches after cancellation without opening a context", async () => {
  const { launch, render, browser, controller } = engine();
  const late = Promise.withResolvers<Browser>();
  const closed = Promise.withResolvers<void>();
  launch.mockReturnValueOnce(late.promise);
  browser.close.mockImplementationOnce(async () => closed.resolve());
  const result = render();
  expect(launch).toHaveBeenCalledOnce();
  controller.abort(new Error("private reason"));
  await expect(result).rejects.toThrow(failure);
  late.resolve(browser as unknown as Browser);
  await closed.promise;
  expect(browser.newContext).not.toHaveBeenCalled();
});

it.each(["abort", "deadline"])(
  "closes a stalled page on %s and hides browser failures",
  async (reason) => {
    vi.useFakeTimers();
    const { render, page, browser, launch, controller } = engine();
    launch.mockRejectedValueOnce(new Error("private path"));
    await expect(render()).rejects.toThrow(failure);
    const entered = Promise.withResolvers<void>();
    const pending = Promise.withResolvers<boolean>();
    page.evaluate.mockImplementationOnce(() => {
      entered.resolve();
      return pending.promise;
    });
    const result = expect(render()).rejects.toThrow(failure);
    await entered.promise;
    if (reason === "abort") controller.abort();
    else await vi.runAllTimersAsync();
    await result;
    expect(browser.close).toHaveBeenCalledOnce();
    pending.reject(new Error("private content"));
  },
);
