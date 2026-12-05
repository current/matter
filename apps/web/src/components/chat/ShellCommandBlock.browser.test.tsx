import { expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import "../../index.css";

import { ShellCommandBlock } from "./ShellCommandBlock";

it("draws a package scope's @ in its package name's colour", async () => {
  await using screen = await render(
    <ShellCommandBlock command="pnpm --filter @t3tools/web build" />,
    { router: false }, // The block reads no route state.
  );
  const block = screen.container.querySelector<HTMLElement>("[data-matter-shell-command]")!;
  const leaf = (text: string) =>
    [...block.querySelectorAll<HTMLElement>("span")].find(
      (span) => span.childElementCount === 0 && span.textContent === text,
    );
  await expect.poll(() => leaf("pnpm")?.style.color).toBeTruthy();

  expect(block.textContent).toBe("pnpm --filter @t3tools/web build");
  expect(leaf("@")!.style.color).toBe(leaf("t3tools/web")!.style.color);
});
