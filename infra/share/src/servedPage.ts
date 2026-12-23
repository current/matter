import { assembleReaderPage } from "@t3tools/shared/matterArtifactReaderPage";
import { concatBytes, type HostedPageUpload } from "@t3tools/shared/matterHostedPage";

// What every page must say, checked here as well so a change to the reader can't drop it.
const REQUIRED_POLICY = [
  "default-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "sandbox allow-scripts allow-downloads;",
];

/** The page as visitors get it, put together once so that opening it is only reading it back. */
export function servedPage(id: string, { page }: HostedPageUpload) {
  const { pieces, csp } = assembleReaderPage(page, {
    madeWithHref: "/",
    reportHref: `/report/${id}`,
  });
  if (REQUIRED_POLICY.some((directive) => !csp.includes(directive)))
    throw new Error("The reader's policy is missing a directive.");
  const encoder = new TextEncoder();
  const body = concatBytes(
    pieces.map((piece) => (typeof piece === "string" ? encoder.encode(piece) : piece)),
  );
  return { csp, body };
}
