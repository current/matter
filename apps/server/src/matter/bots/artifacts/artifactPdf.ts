// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers -- Own the Playwright launch and cancellation deadline at the Promise boundary.
import { MAX_PDF_BYTES } from "@t3tools/shared/matterArtifactFile";
import { exceedsMatterArtifactLimit } from "@t3tools/contracts/matterBotArtifacts";
import { artifactPrintPage } from "@t3tools/shared/matterArtifactDocumentExport";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import type { Browser, CDPSession } from "playwright-core";

const requirePlaywright = NodeModule.createRequire(import.meta.url);

const maxPages = 100;

// Match artifactPrintPage's A4 printable box (18 mm on each side) in CSS pixels.
const viewport = { width: Math.floor((174 * 96) / 25.4), height: Math.floor((261 * 96) / 25.4) };

// Playwright can inspect the layout with author scripts disabled. No document data enters the script.
// fonts.ready alone succeeds for missing glyphs. Compare ink with the face's missing-glyph boxes.
const printable = String.raw`(async () => {
  await document.fonts.ready;
  const root = document.documentElement;
  if (root.scrollWidth > innerWidth || root.scrollHeight > innerHeight * ${maxPages}) return false;
  for (const block of document.querySelectorAll("pre,th,td,h1,h2,h3,h4,h5,h6")) {
    if (block.scrollWidth > block.clientWidth + 1) return false;
    if (block.matches("h1,h2,h3,h4,h5,h6") && block.offsetHeight > innerHeight) return false;
  }
  for (const table of document.querySelectorAll("table")) {
    const header = table.tHead.offsetHeight;
    if (header > innerHeight / 4) return false;
    for (const row of table.tBodies[0].rows)
      if (row.offsetHeight + header > innerHeight - 4) return false;
  }

  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 48;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const ink = char => {
    ctx.clearRect(0, 0, 48, 48);
    ctx.fillText(char, 8, 32);
    return ctx.getImageData(0, 0, 48, 48).data;
  };
  const same = (a, b) => a.every((value, i) => value === b[i]);
  const faces = new Map();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let count = 0;
  for (let node; (node = walker.nextNode());) {
    const style = getComputedStyle(node.parentElement);
    const face = style.fontStyle + " " + style.fontWeight + " 24px " + style.fontFamily;
    let seen = faces.get(face);
    if (!seen) faces.set(face, seen = new Set());
    for (const char of node.data.normalize("NFC")) {
      if (seen.has(char) || /[\s\p{Cf}\p{Variation_Selector}]/u.test(char)) continue;
      if (++count > 4096) return false;
      seen.add(char);
    }
  }
  for (const [face, chars] of faces) {
    ctx.font = face;
    const missing = [ink("\u0378"), ink("\u{10fffd}")];
    for (const char of chars) {
      const pixels = ink(char);
      if (!pixels.some(Boolean) || missing.some(box => same(box, pixels))) return false;
    }
  }
  return count > 0;
})()`;

// Use the same CDP stream as page.pdf(), stopping before it can buffer an oversized file.
async function print(session: CDPSession) {
  const { stream } = await session.send("Page.printToPDF", {
    transferMode: "ReturnAsStream",
    preferCSSPageSize: true,
    displayHeaderFooter: false,
    printBackground: true,
    generateTaggedPDF: true,
  });
  if (!stream) throw new Error();
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await session.send("IO.read", { handle: stream, size: 256 * 1024 });
      const chunk = Buffer.from(part.data, part.base64Encoded ? "base64" : "utf8");
      size += chunk.length;
      if (size > MAX_PDF_BYTES || (!part.eof && !chunk.length)) throw new Error();
      chunks.push(chunk);
      if (part.eof) break;
    }
  } finally {
    await session.send("IO.close", { handle: stream });
  }
  const pdf = Buffer.concat(chunks, size);
  // The pinned Chromium writes uncompressed Skia page dictionaries. Count actual pages after
  // fragmentation (widows, repeated headers, etc.), without truncating via a page range.
  const raw = pdf.toString("latin1");
  const pages = raw.match(/\/Type\s*\/Page\b/g)?.length ?? 0;
  if (
    !raw.startsWith("%PDF-") ||
    !raw.trimEnd().endsWith("%%EOF") ||
    !raw.includes("/Contents") ||
    !raw.includes("/Font") ||
    /\/(?:BaseFont|FontName)\s*\/[^\s/]*LastResort/i.test(raw) ||
    pages < 1 ||
    pages > maxPages
  )
    throw new Error();
  return pdf;
}

async function render(browser: Browser, html: string) {
  const context = await browser.newContext({
    viewport,
    javaScriptEnabled: false,
    offline: true,
    serviceWorkers: "block",
    acceptDownloads: false,
  });
  await context.route("**/*", (route) => route.abort());
  const page = await context.newPage();
  await page.emulateMedia({ media: "print" });
  await page.setContent(html, { waitUntil: "load" });
  if (!(await page.evaluate<boolean>(printable))) throw new Error();
  return print(await context.newCDPSession(page));
}

export async function renderArtifactPdf(
  executable: string,
  title: string,
  content: string,
  signal: AbortSignal,
): Promise<Uint8Array> {
  if (!(signal instanceof AbortSignal)) throw new Error("PDF export failed.");
  const interrupted = Promise.withResolvers<never>();
  let stopped = false;
  const stop = () => {
    stopped = true;
    interrupted.reject(new Error());
  };
  const timer = setTimeout(stop, 12_000);
  signal.addEventListener("abort", stop, { once: true });
  const run = async () => {
    if (
      signal.aborted ||
      !NodePath.isAbsolute(executable) ||
      executable.includes("\0") ||
      typeof title !== "string" ||
      title.length > 160 ||
      !title.trim() ||
      typeof content !== "string" ||
      exceedsMatterArtifactLimit(content) ||
      !content.trim() ||
      [title, content].some((text) => !text.isWellFormed() || text.includes("\0"))
    ) {
      throw new Error();
    }
    const html = artifactPrintPage(title, content, { pdf: true });
    const { chromium } = requirePlaywright("playwright-core") as typeof import("playwright-core");
    const { PATH, HOME, TMPDIR, TEMP, TMP, SystemRoot, LANG, FONTCONFIG_FILE, FONTCONFIG_PATH } =
      process.env;
    const browser = await chromium.launch({
      executablePath: executable,
      env: { PATH, HOME, TMPDIR, TEMP, TMP, SystemRoot, LANG, FONTCONFIG_FILE, FONTCONFIG_PATH },
      headless: true,
      chromiumSandbox: true,
      timeout: 5_000,
      args: ["--disable-gpu", "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND"],
    });
    try {
      // Launch cannot take an AbortSignal. Even a late browser must enter this cleanup scope.
      if (stopped) throw new Error();
      return await Promise.race([render(browser, html), interrupted.promise]);
    } finally {
      await browser.close();
    }
  };
  try {
    return await Promise.race([run(), interrupted.promise]);
  } catch {
    throw new Error("PDF export failed.");
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
  }
}
