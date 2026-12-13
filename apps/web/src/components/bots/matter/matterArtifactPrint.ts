import { artifactPrintPage } from "@t3tools/shared/matterArtifactDocumentExport";

export { artifactPrintPage };

export async function printArtifact(view: Window, title: string, content: string) {
  // oxlint-disable-next-line react/iframe-missing-sandbox -- Set before insertion, allowing print and parent access only.
  const frame = view.document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-same-origin allow-modals");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;left:-10000px;top:0;width:800px;height:1000px;border:0";
  frame.srcdoc = artifactPrintPage(title, content);
  let timer: number | undefined;
  const cleanup = () => {
    view.clearTimeout(timer);
    frame.remove();
  };
  try {
    await new Promise<void>((resolve, reject) => {
      frame.onload = () => resolve();
      frame.onerror = reject;
      view.document.body.append(frame);
    });
    const target = frame.contentWindow;
    if (!target?.print) throw new Error("Print unavailable");
    // Some browsers return before the print dialog closes, others omit afterprint on cancel.
    timer = view.setTimeout(cleanup, 60000);
    target.addEventListener("afterprint", cleanup, { once: true });
    target.print();
  } catch (error) {
    cleanup();
    throw error;
  }
}
