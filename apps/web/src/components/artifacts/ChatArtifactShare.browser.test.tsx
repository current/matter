import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { MatterChatArtifact } from "@t3tools/contracts/matterChatArtifacts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import type { ChatArtifactsApi } from "./chatArtifactsApi";
import { ChatArtifactShare } from "./ChatArtifactShare";

const SAMPLE_ITEM: MatterChatArtifact = {
  id: "artifact-1",
  threadId: ThreadId.make("thread-1"),
  kind: "doc",
  title: "Design Doc",
  version: 2,
  createdAt: "2026-12-20T00:00:00.000Z",
  updatedAt: "2026-12-20T00:00:00.000Z",
  trashedAt: null,
};

function makeApi(overrides: Partial<ChatArtifactsApi> = {}): ChatArtifactsApi {
  return {
    config: { baseUrl: "https://matter.local", headers: {} },
    list: vi.fn(),
    get: vi.fn(),
    status: vi.fn(async () => ({ share: null })),
    share: vi.fn(),
    revoke: vi.fn(),
    ...overrides,
  } as unknown as ChatArtifactsApi;
}

describe("ChatArtifactShare", () => {
  it("hides Revoke link and all share mutations when canShare is false", async () => {
    const api = makeApi();
    await using _screen = await render(
      <ChatArtifactShare
        api={api}
        environmentId={null}
        item={SAMPLE_ITEM}
        domain={null}
        canShare={false}
      />,
    );

    await page.getByRole("button", { name: "Share artifact" }).click();

    await expect
      .element(page.getByText("You don’t have permission to create links on this host."))
      .toBeVisible();
    await expect.element(page.getByRole("button", { name: "Revoke link" })).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Create link" })).not.toBeInTheDocument();
    await expect
      .element(page.getByRole("button", { name: "Replace link" }))
      .not.toBeInTheDocument();
    expect(api.status).not.toHaveBeenCalled();
    expect(api.revoke).not.toHaveBeenCalled();
  });

  it("retries a stale share without replacing its link", async () => {
    let version = 1;
    const api = makeApi({
      status: vi.fn(async () => ({
        share: {
          slug: "design-doc",
          url: "https://matter.local/s/design-doc",
          fallbackUrl: "https://matter.local/s/token-1",
          token: "token-1",
          version,
          followLatest: true,
          expiresAt: null,
        },
      })),
      refreshShare: vi.fn(async () => {
        version = 2;
        return { ok: true };
      }),
    });
    await using _screen = await render(
      <ChatArtifactShare
        api={api}
        environmentId={null}
        item={SAMPLE_ITEM}
        domain={null}
        canShare={true}
      />,
    );

    await page.getByRole("button", { name: "Share artifact" }).click();

    await page.getByRole("button", { name: "Update link" }).click();
    await expect.element(page.getByText(/Current link · Includes future edits/)).toBeVisible();
    expect(api.refreshShare).toHaveBeenCalledWith(SAMPLE_ITEM.id, SAMPLE_ITEM.version);
    expect(api.share).not.toHaveBeenCalled();
    await expect.element(page.getByRole("button", { name: "Replace link" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Revoke link" })).toBeVisible();
  });

  it("stores a page on the page host only when it is picked and the person is signed in", async () => {
    let signedIn = false;
    const share = {
      slug: null,
      token: "",
      version: SAMPLE_ITEM.version,
      followLatest: true,
      expiresAt: null,
      hosted: true as const,
      url: "https://share.example/abc",
      fallbackUrl: "https://share.example/abc",
    };
    const api = makeApi({
      status: vi.fn(async () => ({
        share: null,
        hosting: { origin: "https://share.example", signedIn, preferred: "matter" as const },
      })),
      share: vi.fn(async () => share),
    });
    const dialog = (
      <ChatArtifactShare
        api={api}
        environmentId={null}
        item={SAMPLE_ITEM}
        domain={null}
        canShare={true}
      />
    );
    {
      await using _signedOut = await render(dialog);
      await page.getByRole("button", { name: "Share artifact" }).click();
      await expect.element(page.getByText("Sign in to share")).toBeVisible();
      await expect
        .element(page.getByRole("button", { name: "Create link" }))
        .not.toBeInTheDocument();
      await page.getByRole("radio", { name: "Your machine" }).click();
      await page.getByRole("button", { name: "Create link" }).click();
      await vi.waitFor(() => expect(api.share).toHaveBeenCalledOnce());
      expect(vi.mocked(api.share).mock.lastCall?.[1]).not.toHaveProperty("host");
    }
    signedIn = true;
    await using _signedInScreen = await render(dialog);
    await page.getByRole("button", { name: "Share artifact" }).click();
    await expect.element(page.getByText(/Matter stores a copy/)).toBeVisible();
    await page.getByRole("button", { name: "Create link" }).click();
    await vi.waitFor(() =>
      expect(vi.mocked(api.share).mock.lastCall?.[1]).toMatchObject({ host: "matter" }),
    );
    await expect.element(page.getByRole("button", { name: "Copy link" })).toBeVisible();
  });

  it("offers setup or a copy where a link would only open on this computer", async () => {
    const api = makeApi({ config: { baseUrl: "http://127.0.0.1:3773", headers: {} } });
    await using _screen = await render(
      <ChatArtifactShare
        api={api}
        environmentId={null}
        item={SAMPLE_ITEM}
        content="# Hello"
        domain={null}
        canShare={true}
      />,
    );

    await page.getByRole("button", { name: "Share artifact" }).click();

    await expect.element(page.getByText("Share needs a public address")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Set up" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Download" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Create link" })).not.toBeInTheDocument();
  });
});
