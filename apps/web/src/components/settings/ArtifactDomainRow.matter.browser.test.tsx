import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { ArtifactDomainRow } from "./ArtifactDomainRow.matter";

it("rejects path prefixes and saves the normalized artifact origin", async () => {
  const update = vi.fn();
  await using screen = await render(
    <ArtifactDomainRow value="" disabled={false} update={update} />,
  );
  const field = screen.getByRole("textbox", { name: "Artifact custom domain" });
  const save = screen.getByRole("button", { name: "Save" });
  await field.fill("https://docs.example.com/wiki");
  await expect.element(save).toBeDisabled();
  await field.fill("https://Docs.example.com");
  await expect.element(screen.getByText("https://docs.example.com/my-doc")).toBeVisible();
  await save.click();
  expect(update).toHaveBeenCalledWith(
    { customShareDomain: "https://docs.example.com" },
    expect.anything(),
  );
});
