import {
  MatterBotArtifact,
  type MatterBotArtifactDetail,
} from "@t3tools/contracts/matterBotArtifacts";
import { MatterBot } from "@t3tools/contracts/matterNativeBots";
import {
  artifactPdfName,
  PDF_MIME,
  readArtifactPdfResponse,
} from "@t3tools/shared/matterArtifactFile";
import * as Schema from "effect/Schema";

import { matterApiFetch, type MatterApiConfig } from "../../../addons/matterApi";
import { downloadBlob } from "../../matterDesign/lib/downloadBlob";

const isBotId = Schema.is(MatterBot.fields.id);
const isArtifactId = Schema.is(MatterBotArtifact.fields.id);

export function artifactPdfTarget(
  botId: string,
  current: MatterBotArtifact,
  revision: MatterBotArtifactDetail,
) {
  if (
    revision.canExportPdf !== true ||
    revision.kind !== "doc" ||
    current.kind !== "doc" ||
    !isBotId(botId) ||
    current.botId !== botId ||
    revision.botId !== botId ||
    !isArtifactId(current.id) ||
    revision.id !== current.id ||
    !Number.isSafeInteger(current.version) ||
    !Number.isSafeInteger(revision.version) ||
    revision.version < 1 ||
    revision.version > current.version ||
    typeof revision.title !== "string"
  )
    return null;
  return {
    path: `/api/mattr/native-bots/${botId}/artifacts/${current.id}/pdf?version=${revision.version}`,
    filename: artifactPdfName(revision),
  };
}

export async function downloadArtifactPdf(
  config: MatterApiConfig,
  target: NonNullable<ReturnType<typeof artifactPdfTarget>>,
  owner: AbortSignal,
  isCurrent: () => boolean,
) {
  const signal = AbortSignal.any([owner, AbortSignal.timeout(60_000)]);
  if (signal.aborted || !isCurrent()) return;
  const response = await matterApiFetch(config, target.path, {
    method: "GET",
    headers: { accept: PDF_MIME },
    signal,
  });
  if (signal.aborted || !isCurrent()) {
    void response.body?.cancel().catch(() => undefined);
    signal.throwIfAborted();
    return;
  }
  const bytes = await readArtifactPdfResponse(response, signal);
  signal.throwIfAborted();
  if (isCurrent()) downloadBlob(new Blob([bytes], { type: PDF_MIME }), target.filename);
}
