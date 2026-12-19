import { expect, it } from "vite-plus/test";
import { artifactLink, artifactSlug } from "./artifactLinks";

it("distinguishes token requests from invalid slugs and previews the owning host’s route", () => {
  expect(artifactSlug("")).toBeUndefined();
  expect(artifactSlug("Settings")).toBeNull();
  expect(artifactSlug("bad/slug")).toBeNull();
  expect(artifactSlug("April-Notes")).toBe("april-notes");
  const host = "https://server.test:8443";
  expect(artifactLink(host, null, "april-notes")).toBe(host + "/a/april-notes");
  expect(artifactLink(host, "https://Docs.test", "april-notes")).toBe(
    "https://docs.test/april-notes",
  );
});
