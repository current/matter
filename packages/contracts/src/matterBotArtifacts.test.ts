import { expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import {
  MatterBotArtifactCreateRequest,
  MatterBotArtifactOperatorUpdateRequest,
} from "./matterBotArtifacts.ts";
import {
  MatterChatArtifactCreateRequest,
  MatterChatArtifactUpdateRequest,
} from "./matterChatArtifacts.ts";

it("limits both chat and bot writes to 256 KiB of UTF-8", () => {
  const exact = "界".repeat(87381) + "a";
  for (const accepts of [
    Schema.is(MatterBotArtifactCreateRequest),
    Schema.is(MatterBotArtifactOperatorUpdateRequest),
    Schema.is(MatterChatArtifactCreateRequest),
    Schema.is(MatterChatArtifactUpdateRequest),
  ]) {
    const request = { title: "Notes", kind: "doc", expectedVersion: 1, content: exact };
    expect(accepts(request)).toBe(true);
    expect(accepts({ ...request, content: exact + "b" })).toBe(false);
  }
});
