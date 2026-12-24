import { useLayoutEffect, useMemo, useRef } from "react";
import type { MarkdownImageOccurrence, MarkdownImageSource } from "react-native-enriched-markdown";
import { isMarkdownImageFailure, type MarkdownImageFailureReason } from "./markdownImageFailure";
import type { MarkdownImageSourceResolver } from "./SelectableMarkdownText.types";

/**
 * Enriched asks about each image once, so a failed one would keep its placeholder until remount.
 * Our resolver is replaced when the environment's reach changes, so a failed image stays pending
 * and asks the next one. `onFailure` hears why one can't be drawn, and null once it can.
 */
export function useRetryingImageSource(
  resolve: MarkdownImageSourceResolver | undefined,
  onFailure?: (url: string, reason: MarkdownImageFailureReason | null) => void,
) {
  const reportRef = useRef(onFailure);
  const latestRef = useRef(resolve);
  const retriesRef = useRef(new Set<() => void>());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the committed resolver to a ref and retries images that failed under the previous one
  useLayoutEffect(() => {
    latestRef.current = resolve;
    reportRef.current = onFailure;
    const retries = [...retriesRef.current];
    retriesRef.current.clear();
    for (const retry of retries) retry();
  }, [resolve, onFailure]);

  const enabled = resolve !== undefined;
  return useMemo(() => {
    if (!enabled) return undefined;
    return (image: MarkdownImageOccurrence) =>
      new Promise<MarkdownImageSource | undefined>((settle) => {
        const request = { href: image.url, alt: image.altText || null, title: image.title || null };
        const attempt = () => {
          const current = latestRef.current;
          if (!current) return;
          Promise.resolve()
            .then(() => current(request))
            .then(
              (source) => {
                reportRef.current?.(image.url, null);
                settle(source ?? undefined);
              },
              (error: unknown) => {
                if (latestRef.current !== current) return attempt();
                retriesRef.current.add(attempt);
                reportRef.current?.(image.url, isMarkdownImageFailure(error) ? error.reason : null);
              },
            );
        };
        attempt();
      });
  }, [enabled]);
}
