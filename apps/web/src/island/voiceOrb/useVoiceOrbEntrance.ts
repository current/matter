import { useEffect, type RefObject } from "react";

/** Fades a visual in from `fromScale` of its size as it mounts; nothing under Reduce Motion. */
export function useVoiceOrbEntrance(ref: RefObject<HTMLElement | null>, fromScale: number) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- plays a one-off Web Animation on the mounted element
  useEffect(() => {
    const element = ref.current;
    if (!element || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const animation = element.animate(
      [
        { opacity: 0, transform: `scale(${fromScale})` },
        { opacity: 1, transform: "scale(1)" },
      ],
      { duration: 320, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
    );
    return () => animation.cancel();
  }, [ref, fromScale]);
}
