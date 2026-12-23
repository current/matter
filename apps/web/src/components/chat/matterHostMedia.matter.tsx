import { useGT } from "gt-react";
import {
  createContext,
  useEffect,
  useSyncExternalStore,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
} from "react";
import { matterErrorText } from "../../addons/matterErrorText";

import { toastManager } from "../ui/toast";
import { ChatMarkdownImage } from "./ChatMarkdownMedia";
import type { ExpandedImagePreview } from "./ExpandedImagePreview";

/**
 * Matter: files markdown names that only the page's own connection can read (an Aside answer's
 * screenshots and artifacts). The page sets a source; markdown asks it before its own resolution.
 */

export type MatterHostMediaState =
  | { readonly _tag: "loading" }
  | { readonly _tag: "ready"; readonly url: string }
  | { readonly _tag: "failed"; readonly error: string };

export interface MatterHostMediaSource {
  /** Whether this source reads the markdown target. */
  readonly serves: (target: string) => boolean;
  readonly subscribe: (listener: () => void) => () => void;
  /** The same object until the target's state changes. */
  readonly state: (target: string) => MatterHostMediaState;
  /** Reads the target unless it is loaded or loading; a failed read is tried again. */
  readonly load: (target: string) => void;
  readonly download: (target: string) => Promise<void>;
  readonly fileName: (target: string) => string;
}

export const MatterHostMediaContext = createContext<MatterHostMediaSource | null>(null);

export function MatterHostMediaImage(props: {
  readonly source: MatterHostMediaSource;
  readonly target: string;
  readonly alt: string;
  readonly copyMarkdown: string;
  readonly standalone: boolean;
  readonly className?: string | undefined;
  readonly style?: CSSProperties | undefined;
  readonly imageProps?:
    | Omit<ComponentProps<"img">, "src" | "alt" | "className" | "style">
    | undefined;
  readonly onImageExpand?: ((preview: ExpandedImagePreview) => void) | undefined;
}) {
  const { source, target } = props;
  const state = useSyncExternalStore(
    source.subscribe,
    () => source.state(target),
    () => source.state(target),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the file from the server once; the source caches it past this image
  useEffect(() => source.load(target), [source, target]);
  const gt = useGT();
  const src = state._tag === "ready" ? state.url : null;
  const image = (
    <ChatMarkdownImage
      src={src}
      sourceFailed={state._tag === "failed"}
      unavailableDetail={state._tag === "failed" ? state.error : undefined}
      alt={props.alt}
      copyMarkdown={props.copyMarkdown}
      standalone={props.standalone}
      className={props.className}
      style={props.style}
      imageProps={props.imageProps}
      actionsSource={{ kind: "image", name: props.alt || source.fileName(target), src }}
      onImageExpand={props.onImageExpand}
    />
  );
  if (state._tag !== "failed") return image;
  return (
    <>
      {image}{" "}
      <button
        type="button"
        data-matter-host-media-retry=""
        className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        onClick={() => source.load(target)}
      >
        {gt`Try again`}
      </button>
    </>
  );
}

/** A link to a file the page's connection reads: clicking downloads it under its own name. */
export function MatterHostMediaLink(props: {
  readonly source: MatterHostMediaSource;
  readonly target: string;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const name = props.source.fileName(props.target);
  return (
    <a
      href={props.target}
      download={name}
      data-matter-host-file=""
      onClick={(event) => {
        event.preventDefault();
        props.source.download(props.target).catch((cause: unknown) => {
          toastManager.add({
            type: "error",
            title: gt`Couldn't download ${{ name }}`,
            description: matterErrorText(cause),
          });
        });
      }}
    >
      {props.children}
    </a>
  );
}
