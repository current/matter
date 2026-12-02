import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { StoredMatterSidebarLayout } from "./matterSidebarStore";

const decode = Schema.decodeUnknownSync(Schema.fromJsonString(StoredMatterSidebarLayout));
const encode = Schema.encodeSync(Schema.fromJsonString(StoredMatterSidebarLayout));

describe("StoredMatterSidebarLayout", () => {
  it("loads Default for a device that saved the removed Spaces or Classic layout", () => {
    expect(decode('"spaces"')).toBe("inbox");
    expect(decode('"classic"')).toBe("inbox");
  });

  it("keeps the layouts that still exist", () => {
    expect(decode('"inbox"')).toBe("inbox");
    expect(decode('"timeline"')).toBe("timeline");
    expect(encode("timeline")).toBe('"timeline"');
  });

  it("rejects values it never stored", () => {
    expect(() => decode('"tiles"')).toThrow();
  });
});
