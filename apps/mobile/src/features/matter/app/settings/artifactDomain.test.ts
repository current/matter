import { expect, it } from "vite-plus/test";
import { artifactDomainDraft } from "./artifactDomain";

it("saves only a normalized HTTPS origin and clears the host setting explicitly", () => {
  const origin = "https://docs.example";
  expect(artifactDomainDraft(null, " HTTPS://Docs.Example ", false).save).toEqual({
    customShareDomain: origin,
  });
  for (const draft of ["http://docs.example", origin + "/", origin + "/docs", origin + "?test"]) {
    expect(artifactDomainDraft(origin, draft, false)).toMatchObject({
      invalid: true,
      save: null,
      clear: { customShareDomain: null },
    });
  }
  expect(artifactDomainDraft(origin, "", false)).toEqual({
    invalid: false,
    save: null,
    clear: { customShareDomain: null },
  });
  expect(artifactDomainDraft(origin, "https://other.example", true)).toMatchObject({
    save: null,
    clear: null,
  });
});
