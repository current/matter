import {
  MatterChatArtifact,
  MatterChatArtifactDetail,
  MatterChatArtifactShare,
  MatterChatArtifactShareStatus,
  MatterChatArtifactVersion,
  type MatterChatArtifactUpdateRequest,
  type MatterChatArtifactShareRequest,
} from "@t3tools/contracts/matterChatArtifacts";
import * as Schema from "effect/Schema";
import { matterApiRequest, type MatterApiConfig } from "../../addons/matterApi";

const listSchema = Schema.decodeUnknownSync(
  Schema.Struct({ artifacts: Schema.Array(MatterChatArtifact) }),
);
const detailSchema = Schema.decodeUnknownSync(
  Schema.Struct({ artifact: MatterChatArtifactDetail }),
);
const versionsSchema = Schema.decodeUnknownSync(
  Schema.Struct({ versions: Schema.Array(MatterChatArtifactVersion) }),
);
const statusSchema = Schema.decodeUnknownSync(MatterChatArtifactShareStatus);
const createdSchema = Schema.decodeUnknownSync(MatterChatArtifactShare);

export function chatArtifactsApi(config: MatterApiConfig, threadId: string) {
  const base = "/api/mattr/threads/" + encodeURIComponent(threadId) + "/artifacts";
  const item = (id: string) => base + "/" + encodeURIComponent(id);
  const detail = (id: string, response: unknown) => {
    const { artifact } = detailSchema(response);
    if (artifact.threadId !== threadId || artifact.id !== id)
      throw new Error("Unexpected artifact");
    return artifact;
  };
  return {
    config,
    async list(signal: AbortSignal, trash = false) {
      const { artifacts } = listSchema(
        await matterApiRequest(config, base + (trash ? "?trash=true" : ""), { signal }),
      );
      return artifacts.filter((a) => a.threadId === threadId);
    },
    async read(id: string, signal: AbortSignal, version?: number) {
      return detail(
        id,
        await matterApiRequest(config, item(id) + (version ? "?version=" + version : ""), {
          signal,
        }),
      );
    },
    async save(id: string, body: MatterChatArtifactUpdateRequest) {
      return detail(id, await matterApiRequest(config, item(id), { method: "PATCH", body }));
    },
    async versions(id: string, signal: AbortSignal) {
      return versionsSchema(await matterApiRequest(config, item(id) + "/versions", { signal }))
        .versions;
    },
    pdfPath(id: string, version: number) {
      return item(id) + "/pdf?version=" + version;
    },
    trash(artifact: MatterChatArtifact) {
      return matterApiRequest(config, item(artifact.id) + "?version=" + artifact.version, {
        method: "DELETE",
      });
    },
    restore(id: string) {
      return matterApiRequest(config, item(id) + "/restore", { method: "POST" });
    },
    async status(id: string, signal: AbortSignal) {
      return statusSchema(await matterApiRequest(config, item(id) + "/share", { signal }));
    },
    async share(id: string, body: MatterChatArtifactShareRequest) {
      const share = createdSchema(
        await matterApiRequest(config, item(id) + "/share", { method: "POST", body }),
      );
      if (
        share.version !== body.expectedVersion ||
        share.followLatest !== (body.followLatest ?? true) ||
        share.slug !== (body.slug ?? null) ||
        (body.host === "matter") !== (share.hosted === true)
      )
        throw new Error("Unexpected share");
      return share;
    },
    refreshShare(id: string, expectedVersion: number) {
      return matterApiRequest(config, item(id) + "/share", {
        method: "PATCH",
        body: { expectedVersion },
      });
    },
    revoke(id: string) {
      return matterApiRequest(config, item(id) + "/share", { method: "DELETE" });
    },
  };
}
export type ChatArtifactsApi = ReturnType<typeof chatArtifactsApi>;
