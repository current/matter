import { render } from "../../../../test/render";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../../index.css";

import { MatterVoiceLibraryDialog } from "./MatterVoiceLibraryDialog";

const voice = (id: string, name: string) => ({
  id,
  name,
  description: null,
  traits: ["american", "male"],
  language: "en",
  previewUrl: null,
  creditMultiplier: null,
});

function useLibraryServer(): Disposable {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input) => {
      const search = new URL(String(input)).searchParams.get("search");
      const voices = search === "grant" ? [voice("g1", "Grant")] : [voice("b1", "Bunty")];
      return new Response(JSON.stringify({ available: true, voices, hasMore: false }), {
        headers: { "content-type": "application/json" },
      });
    }),
  );
  return { [Symbol.dispose]: () => vi.unstubAllGlobals() };
}

const config = { baseUrl: "http://server.test", headers: {} };

describe("MatterVoiceLibraryDialog", () => {
  it("searches on Enter rather than picking from results of an older search", async () => {
    using _server = useLibraryServer();
    const onUse = vi.fn();
    await using _screen = await render(
      <MatterVoiceLibraryDialog
        open
        onOpenChange={() => {}}
        config={config}
        selectedVoiceId={null}
        onUse={onUse}
      />,
    );
    const search = page.getByRole("combobox", { name: "Search voices" });
    await expect.element(page.getByRole("option", { name: /Bunty/ })).toBeVisible();

    await userEvent.fill(search, "grant");
    await userEvent.keyboard("{Enter}");
    expect(onUse).not.toHaveBeenCalled();

    await expect.element(page.getByRole("option", { name: /Grant/ })).toBeVisible();
    await userEvent.keyboard("{Enter}");
    expect(onUse).toHaveBeenCalledWith(expect.objectContaining({ id: "g1" }));
  });

  it("clears the search on Escape before closing", async () => {
    using _server = useLibraryServer();
    const onOpenChange = vi.fn();
    await using _screen = await render(
      <MatterVoiceLibraryDialog
        open
        onOpenChange={onOpenChange}
        config={config}
        selectedVoiceId={null}
        onUse={() => {}}
      />,
    );
    const search = page.getByRole("combobox", { name: "Search voices" });
    await userEvent.fill(search, "grant");
    await userEvent.keyboard("{Escape}");
    await expect.element(search).toHaveValue("");
    expect(onOpenChange).not.toHaveBeenCalled();

    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });
});
