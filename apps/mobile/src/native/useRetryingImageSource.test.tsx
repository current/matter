import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vite-plus/test";
import type { MarkdownImageSourceResolver } from "./SelectableMarkdownText.types";
import { MarkdownImageFailure } from "./markdownImageFailure";
import { useRetryingImageSource } from "./useRetryingImageSource";

let resolveImage: ReturnType<typeof useRetryingImageSource>;

function Probe(props: {
  readonly resolve: MarkdownImageSourceResolver;
  readonly onFailure?: Parameters<typeof useRetryingImageSource>[1];
}) {
  const resolver = useRetryingImageSource(props.resolve, props.onFailure);
  useLayoutEffect(() => {
    resolveImage = resolver;
  });
  return null;
}

it("asks the next resolver for an image the previous one could not resolve", async () => {
  const root = createRoot(document.createElement("div"));
  const offline: MarkdownImageSourceResolver = async () => {
    throw new Error("Markdown image is unavailable");
  };
  await act(async () => root.render(<Probe resolve={offline} />));
  const askedOnce = resolveImage!;

  let source: unknown = "pending";
  const answered = askedOnce({
    id: "img:0:0",
    url: "assets/shot.png",
    altText: "",
    title: "",
    placement: "inline",
  }).then((value) => {
    source = value;
  });
  await act(async () => {});
  expect(source).toBe("pending");

  const online: MarkdownImageSourceResolver = async (image) => ({
    uri: `https://host/${image.href}`,
  });
  await act(async () => root.render(<Probe resolve={online} />));
  await answered;

  expect(source).toEqual({ uri: "https://host/assets/shot.png" });
  expect(resolveImage).toBe(askedOnce);
  act(() => root.unmount());
});

it("says why a picture can't be drawn until a later resolver finds it", async () => {
  const root = createRoot(document.createElement("div"));
  const heard: Array<string | null> = [];
  const onFailure = (_url: string, reason: string | null) => heard.push(reason);
  const gone: MarkdownImageSourceResolver = async () => {
    throw new MarkdownImageFailure({ reason: "gone" });
  };
  await act(async () => root.render(<Probe resolve={gone} onFailure={onFailure} />));
  const answered = resolveImage!({
    id: "img:0:0",
    url: "chart.png",
    altText: "",
    title: "",
    placement: "inline",
  });
  await act(async () => {});
  expect(heard).toEqual(["gone"]);

  const found: MarkdownImageSourceResolver = async () => ({ uri: "https://host/chart.png" });
  await act(async () => root.render(<Probe resolve={found} onFailure={onFailure} />));
  await answered;
  expect(heard).toEqual(["gone", null]);
  act(() => root.unmount());
});
