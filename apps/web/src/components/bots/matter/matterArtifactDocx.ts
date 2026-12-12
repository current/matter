import { artifactDocxBytes, DOCX_MIME } from "@t3tools/shared/matterArtifactDocx";

export function artifactDocx(content: string) {
  return new Blob([artifactDocxBytes(content)], { type: DOCX_MIME });
}
